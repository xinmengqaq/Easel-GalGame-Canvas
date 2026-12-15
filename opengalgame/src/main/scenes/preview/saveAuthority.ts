import { stat } from 'node:fs/promises'
import { join } from 'node:path'

import type { ManageProjectVersioning } from '@main/project-versioning/ManageProjectVersioning'
import type { VersionSettlementResult } from '@main/project-versioning/types'
import type { DialogueSaveRequestIdentity, SceneContentBasis } from '@shared/scene-preview'
import { resolveRepositoryMetadata } from '@infrastructure/git/containedPath'
import { resolveProjectWorkRoot } from '@main/projects/projectWorkRoot'
import { listVersionDocuments } from '@main/project-versioning/store'

import { previewSaveIdentity, type PreviewSaveRefusalCode } from './saveOutcomes'
import {
  PREVIEW_SAVE_DIRECTORY,
  PREVIEW_SAVE_SOURCE_MODULE,
  readPreviewSaveRecord
} from './saveRecord'

export type PreviewSaveAuthorityRecord = {
  readonly requestId: string
  readonly relativePath: string
  readonly revisionDigest: string
  readonly contentDigest?: string
  readonly parserVersion: string
  readonly engineVersion: string
  readonly refusal?: PreviewSaveRefusalCode
}

export type PreviewSaveAuthority = {
  readonly callerOperationId: string
  readonly record: PreviewSaveAuthorityRecord
  readonly settlement: VersionSettlementResult
}

export type ExportablePreviewSaveRequest = {
  readonly projectId: string
  readonly sceneId: string
  readonly entryRelativePath: string
  readonly entryDigest: string
  readonly contentBasis: SceneContentBasis
}

export type ExportablePreviewSaveFact = {
  readonly requestId: string
  readonly revisionDigest: string
  readonly savedAtMs: number
}

export type PreviewSaveFactsDependencies = {
  readonly userDirectory: string
  readonly versioning: Pick<
    ManageProjectVersioning,
    'findCallerOperation' | 'readOperationSettlement'
  >
}

/**
 * 预览保存的唯一权威读取：按 requestId 派生 caller 身份，核对保存记录、
 * scene-preview caller link 和已提交/无变更结算。
 * 查询与导出点击必须共用这份核对，避免查询点亮一个点击时会被拒绝的来源。
 */
export async function readPreviewSaveAuthority(
  deps: PreviewSaveFactsDependencies,
  request: DialogueSaveRequestIdentity
): Promise<PreviewSaveAuthority | null> {
  const root = await resolveProjectWorkRoot(deps.userDirectory, request.projectId)
  const identity = previewSaveIdentity(request)
  const record = await readPreviewSaveRecord(root, identity.callerOperationId)
  if (
    !record ||
    record.projectId !== request.projectId ||
    record.sceneId !== request.sceneId ||
    record.callerOperationId !== identity.callerOperationId
  ) {
    return null
  }
  const link = await deps.versioning.findCallerOperation({
    sourceModule: PREVIEW_SAVE_SOURCE_MODULE,
    callerOperationId: identity.callerOperationId
  })
  if (
    !link ||
    link.projectId !== request.projectId ||
    link.sourceModule !== PREVIEW_SAVE_SOURCE_MODULE ||
    link.callerOperationId !== identity.callerOperationId ||
    link.operationId !== record.operationId
  ) {
    return null
  }
  const settlement = await deps.versioning.readOperationSettlement({
    projectId: request.projectId,
    operationId: record.operationId
  })
  if (settlement.state !== '已提交' && settlement.state !== '无变更') return null
  return {
    callerOperationId: identity.callerOperationId,
    record: {
      requestId: record.requestId,
      relativePath: record.relativePath,
      revisionDigest: record.revisionDigest,
      contentDigest: record.contentDigest,
      parserVersion: record.parserVersion,
      engineVersion: record.engineVersion,
      refusal: record.refusal
    },
    settlement
  }
}

/**
 * 预览独占导出保存判定：只返回仍指向当前正式场景内容的已核对保存。
 * 导出方只消费这里的公开事实，不读取预览保存目录或记录格式。
 */
export async function listExportablePreviewSaves(
  deps: PreviewSaveFactsDependencies,
  request: ExportablePreviewSaveRequest
): Promise<readonly ExportablePreviewSaveFact[]> {
  const root = await resolveProjectWorkRoot(deps.userDirectory, request.projectId)
  const directory = await resolveRepositoryMetadata(root, PREVIEW_SAVE_DIRECTORY).catch(() => null)
  if (!directory) return []
  const names = await listVersionDocuments(directory).catch(() => [])
  const facts: ExportablePreviewSaveFact[] = []
  for (const name of names) {
    if (!name.endsWith('.json')) continue
    const callerOperationId = name.slice(0, -'.json'.length)
    const stored = await readPreviewSaveRecord(root, callerOperationId).catch(() => null)
    if (!stored) continue
    const authority = await readPreviewSaveAuthority(deps, {
      projectId: request.projectId,
      sceneId: request.sceneId,
      requestId: stored.requestId
    }).catch(() => null)
    if (!authority || authority.callerOperationId !== callerOperationId) continue
    const record = authority.record
    if (
      record.refusal !== undefined ||
      record.contentDigest === undefined ||
      record.contentDigest !== request.contentBasis.digest ||
      record.parserVersion !== request.contentBasis.parserVersion ||
      record.engineVersion !== request.contentBasis.engineVersion ||
      record.relativePath !== request.entryRelativePath ||
      record.revisionDigest !== request.entryDigest
    ) {
      continue
    }
    const metadata = await stat(join(directory, name)).catch(() => null)
    if (!metadata) continue
    facts.push({
      requestId: record.requestId,
      revisionDigest: record.revisionDigest,
      savedAtMs: metadata.mtimeMs
    })
  }
  return facts
}
