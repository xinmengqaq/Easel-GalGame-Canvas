import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import path from 'node:path'

import type { VersionOperationRecordReadPort } from '@main/project-versioning/contracts'
import type { ManageProjectVersioning } from '@main/project-versioning/ManageProjectVersioning'
import type { ScenePreviewSourceFact, ScenePreviewSourceGateway } from '@main/scenes/preview/source'
import { readPreviewSaveAuthority } from '@main/scenes/preview/saveAuthority'
import { resolveSceneAssetReference, SCENE_ASSET_RUNTIME_DIRECTORIES } from '@main/webgal/assetPath'
import { resolveProjectWorkRoot } from '@main/projects/projectWorkRoot'
import type {
  ExportSavedScene,
  SceneExportContentBasis,
  SceneExportVersionReference
} from '@shared/scene-export'
import { SceneExportErrorCodes, sceneExportException } from './errors'
import { verifyGenerationCommit } from './generationCommit'

export type SavedSceneReferencedAsset = {
  readonly sourcePath: string
  readonly packagePath: string
}

export type SavedSceneExportSource = {
  readonly scene: { readonly projectId: string; readonly sceneId: string }
  readonly contentBasis: SceneExportContentBasis
  readonly versionReference: SceneExportVersionReference
  readonly entryRelativePath: string
  /** 读取时入口脚本字节的 sha256；打包长时间运行后可据此确认正式场景未变化。 */
  readonly entrySha256: string
  readonly sceneText: string
  readonly referencedAssets: readonly SavedSceneReferencedAsset[]
}

export type SavedSceneReader = (request: ExportSavedScene) => Promise<SavedSceneExportSource>

export type SavedSceneReaderDependencies = {
  readonly userDirectory: string
  readonly versioning: ManageProjectVersioning
  readonly records: VersionOperationRecordReadPort
  readonly sources: ScenePreviewSourceGateway
}

/**
 * 读取当前正式场景，并核对请求携带的版本引用与内容依据。
 * 预览保存的结算与 caller link 由预览模块公开函数判定；生成提交由版本公开记录判定。
 */
export function createSavedSceneReader(deps: SavedSceneReaderDependencies): SavedSceneReader {
  return async (request) => {
    const preview = await deps.sources.readScenePreviewSource(request)
    const root = await resolveProjectWorkRoot(deps.userDirectory, request.projectId)
    const contentBasis = preview.contentBasis
    const entryRelativePath = `${preview.location.sceneDirectory}/${preview.location.entryFile}`
    if (entryRelativePath.split('/').includes('..')) {
      throw sceneExportException(SceneExportErrorCodes.savedContentMismatch)
    }
    const bytes = await readFile(path.join(preview.location.projectRoot, entryRelativePath))
    const currentDigest = createHash('sha256').update(bytes).digest('hex')

    if (request.versionReference.kind === 'preview-save') {
      await requirePreviewSave(deps, request, preview, entryRelativePath, currentDigest)
    } else {
      const verified = await verifyGenerationCommit({
        root,
        versioning: deps.versioning,
        records: deps.records,
        projectId: request.projectId,
        sceneId: request.sceneId,
        entryRelativePath,
        currentEntryDigest: currentDigest,
        operationId: request.versionReference.operationId,
        expectedCommitId: request.versionReference.commitId
      })
      if (verified.state === 'contentMismatch') {
        throw sceneExportException(SceneExportErrorCodes.savedContentMismatch)
      }
      if (verified.state !== 'verified') {
        throw sceneExportException(SceneExportErrorCodes.saveNotCommitted)
      }
    }

    if (
      contentBasis.digest !== request.contentBasis.digest ||
      contentBasis.parserVersion !== request.contentBasis.parserVersion ||
      contentBasis.engineVersion !== request.contentBasis.engineVersion
    ) {
      throw sceneExportException(SceneExportErrorCodes.savedContentMismatch)
    }

    const assets = referencedAssets(preview.references)
    return {
      scene: { projectId: request.projectId, sceneId: request.sceneId },
      contentBasis,
      versionReference: request.versionReference,
      entryRelativePath,
      entrySha256: currentDigest,
      sceneText: bytes.toString('utf8'),
      referencedAssets: assets
    }
  }
}

async function requirePreviewSave(
  deps: SavedSceneReaderDependencies,
  request: ExportSavedScene,
  preview: ScenePreviewSourceFact,
  entryRelativePath: string,
  currentDigest: string
): Promise<void> {
  if (request.versionReference.kind !== 'preview-save') {
    throw sceneExportException(SceneExportErrorCodes.exportInputRejected)
  }
  const authority = await readPreviewSaveAuthority(
    { userDirectory: deps.userDirectory, versioning: deps.versioning },
    {
      projectId: request.projectId,
      sceneId: request.sceneId,
      requestId: request.versionReference.requestId
    }
  )
  if (!authority) throw sceneExportException(SceneExportErrorCodes.saveNotCommitted)
  const record = authority.record
  if (!record.contentDigest) throw sceneExportException(SceneExportErrorCodes.saveNotCommitted)
  if (
    preview.contentBasis.digest !== record.contentDigest ||
    preview.contentBasis.parserVersion !== record.parserVersion ||
    preview.contentBasis.engineVersion !== record.engineVersion ||
    record.relativePath !== entryRelativePath ||
    record.revisionDigest !== currentDigest
  ) {
    throw sceneExportException(SceneExportErrorCodes.savedContentMismatch)
  }
}

function referencedAssets(
  references: ScenePreviewSourceFact['references']
): SavedSceneReferencedAsset[] {
  const assets: SavedSceneReferencedAsset[] = []
  const seen = new Set<string>()
  for (const reference of references) {
    if (reference.status === 'cleared' || reference.status === 'external') continue
    if (
      reference.status !== 'present' ||
      !reference.relativePath ||
      !(SCENE_ASSET_RUNTIME_DIRECTORIES as readonly string[]).includes(reference.kind)
    ) {
      throw sceneExportException(SceneExportErrorCodes.exportFailed)
    }
    const resolved = resolveSceneAssetReference({
      sourcePath: reference.runtimeReference.replace(/^\.\//u, ''),
      runtimeDirectory: reference.kind
    })
    const sourcePath = reference.relativePath.replaceAll('\\', '/')
    if (seen.has(`${sourcePath}\0${resolved.canonicalPath}`)) continue
    seen.add(`${sourcePath}\0${resolved.canonicalPath}`)
    assets.push({ sourcePath, packagePath: resolved.canonicalPath })
  }
  return assets
}
