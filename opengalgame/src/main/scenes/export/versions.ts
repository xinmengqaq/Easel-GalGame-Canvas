import { createHash } from 'node:crypto'

import type { VersionOperationRecordReadPort } from '@main/project-versioning/contracts'
import type { ManageProjectVersioning } from '@main/project-versioning/ManageProjectVersioning'
import { listExportablePreviewSaves } from '@main/scenes/preview/saveAuthority'
import type { ScenePreviewSourceGateway } from '@main/scenes/preview/source'
import { resolveProjectWorkRoot } from '@main/projects/projectWorkRoot'
import { WEBGAL_AUDITED_VERSION } from '@main/config/WebgalVersion'
import type {
  ReadLatestSavedSceneVersion,
  SavedSceneVersion,
  SceneExportContentBasis,
  SceneExportVersionReference
} from '@shared/scene-export'

import { verifyGenerationCommit } from './generationCommit'
import { sceneExportVersionKey } from './version'

const GENERATION_SOURCE_MODULE = 'scene-generation'

/** 一条当前仍可导出的正式保存版本；带记录时间用于比较先后。 */
export type SavedSceneVersionCandidate = {
  readonly projectId: string
  readonly sceneId: string
  readonly versionReference: SceneExportVersionReference
  readonly revisionDigest: string
  readonly contentBasis: SceneExportContentBasis
  /** 保存或正式提交的时间（毫秒）。 */
  readonly savedAtMs: number
}

export type SavedSceneVersionReader = (
  request: ReadLatestSavedSceneVersion
) => Promise<SavedSceneVersion | null>

export type SavedSceneVersionReaderDependencies = {
  readonly userDirectory: string
  readonly versioning: ManageProjectVersioning
  readonly records: VersionOperationRecordReadPort
  readonly sources: ScenePreviewSourceGateway
}

/**
 * 在预览保存和生成提交的统一候选里取最新一条。
 * 预览保存的结算与当前内容匹配由预览模块判定，这里只消费公开事实；
 * 候选已核对当前正式内容，不补造版本，也不放宽来源。
 */
export function createLatestSavedSceneVersionReader(
  deps: SavedSceneVersionReaderDependencies
): SavedSceneVersionReader {
  return async (request) => {
    const candidates = await listExportableSavedSceneVersions(deps, request)
    let latest: SavedSceneVersionCandidate | null = null
    for (const candidate of candidates) {
      if (candidate.projectId !== request.projectId || candidate.sceneId !== request.sceneId) {
        continue
      }
      if (!latest || isNewer(candidate, latest)) latest = candidate
    }
    if (!latest) return null
    return {
      versionReference: latest.versionReference,
      revisionDigest: latest.revisionDigest,
      contentBasis: latest.contentBasis
    }
  }
}

/**
 * 汇总该工程场景当前内容仍与正式保存一致、且结算可核对的预览保存和生成提交。
 * 预览保存的结算与当前内容匹配由预览模块判定，这里只消费公开事实。
 */
export async function listExportableSavedSceneVersions(
  deps: SavedSceneVersionReaderDependencies,
  request: ReadLatestSavedSceneVersion
): Promise<readonly SavedSceneVersionCandidate[]> {
  const preview = await deps.sources
    .readScenePreviewSource({ projectId: request.projectId, sceneId: request.sceneId })
    .catch(() => null)
  if (!preview) return []
  const contentBasis = preview.contentBasis
  if (
    contentBasis.digest.trim() === '' ||
    contentBasis.parserVersion !== WEBGAL_AUDITED_VERSION ||
    contentBasis.engineVersion !== WEBGAL_AUDITED_VERSION
  ) {
    return []
  }
  const entryRelativePath = `${preview.location.sceneDirectory}/${preview.location.entryFile}`
  if (entryRelativePath.split('/').includes('..')) return []
  const entry = preview.snapshot.files.find((file) => file.relativePath === entryRelativePath)
  if (!entry || entry.relativePath !== entryRelativePath) return []
  const currentDigest = createHash('sha256').update(entry.bytes).digest('hex')
  const root = await resolveProjectWorkRoot(deps.userDirectory, request.projectId)
  const candidates: SavedSceneVersionCandidate[] = []

  await collectPreviewSaves(
    deps,
    request,
    entryRelativePath,
    currentDigest,
    contentBasis,
    candidates
  )
  await collectGenerationCommits(
    deps,
    request,
    root,
    entryRelativePath,
    currentDigest,
    contentBasis,
    candidates
  )
  return candidates
}

async function collectPreviewSaves(
  deps: SavedSceneVersionReaderDependencies,
  request: ReadLatestSavedSceneVersion,
  entryRelativePath: string,
  currentDigest: string,
  contentBasis: SceneExportContentBasis,
  candidates: SavedSceneVersionCandidate[]
): Promise<void> {
  const facts = await listExportablePreviewSaves(
    { userDirectory: deps.userDirectory, versioning: deps.versioning },
    {
      projectId: request.projectId,
      sceneId: request.sceneId,
      entryRelativePath,
      entryDigest: currentDigest,
      contentBasis
    }
  ).catch(() => [])
  for (const fact of facts) {
    candidates.push({
      projectId: request.projectId,
      sceneId: request.sceneId,
      versionReference: { kind: 'preview-save', requestId: fact.requestId },
      revisionDigest: fact.revisionDigest,
      contentBasis,
      savedAtMs: fact.savedAtMs
    })
  }
}

async function collectGenerationCommits(
  deps: SavedSceneVersionReaderDependencies,
  request: ReadLatestSavedSceneVersion,
  root: string,
  entryRelativePath: string,
  currentDigest: string,
  contentBasis: SceneExportContentBasis,
  candidates: SavedSceneVersionCandidate[]
): Promise<void> {
  const links = await deps.records
    .listCallerOperations(request.projectId, GENERATION_SOURCE_MODULE)
    .catch(() => [])
  for (const link of links) {
    const verified = await verifyGenerationCommit({
      root,
      versioning: deps.versioning,
      records: deps.records,
      projectId: request.projectId,
      sceneId: request.sceneId,
      entryRelativePath,
      currentEntryDigest: currentDigest,
      operationId: link.callerOperationId
    }).catch(() => null)
    if (!verified || verified.state !== 'verified') continue
    candidates.push({
      projectId: request.projectId,
      sceneId: request.sceneId,
      versionReference: {
        kind: 'generation-commit',
        operationId: verified.operationId,
        commitId: verified.commitId
      },
      revisionDigest: currentDigest,
      contentBasis,
      savedAtMs: verified.savedAtMs
    })
  }
}

function isNewer(
  candidate: SavedSceneVersionCandidate,
  current: SavedSceneVersionCandidate
): boolean {
  if (candidate.savedAtMs !== current.savedAtMs) return candidate.savedAtMs > current.savedAtMs
  return (
    sceneExportVersionKey(candidate.versionReference) >
    sceneExportVersionKey(current.versionReference)
  )
}
