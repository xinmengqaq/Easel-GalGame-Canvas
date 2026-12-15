import type { ManageProjectVersioning } from '@main/project-versioning/ManageProjectVersioning'
import type { VersionSettlementResult } from '@main/project-versioning/types'
import type {
  DialogueSaveSettlement,
  ReadDialogueSaveSettlement,
  SceneContentBasis
} from '@shared/scene-preview'
import { resolveProjectWorkRoot } from '@main/projects/projectWorkRoot'

import type { ScenePreviewSourceGateway } from './source'
import {
  PREVIEW_SAVE_SOURCE_MODULE,
  readPreviewSaveRecord,
  writePreviewSaveRecord,
  type PreviewSaveRecord
} from './saveRecord'
import { conflict, pending, refused, settlementConflict, previewSaveIdentity } from './saveOutcomes'

export type PreviewSaveSettlementDependencies = {
  readonly userDirectory: string
  readonly versioning: Pick<
    ManageProjectVersioning,
    'findCallerOperation' | 'readOperationSettlement'
  >
  readonly sources: ScenePreviewSourceGateway
}

export async function readPreviewSaveSettlement(
  deps: PreviewSaveSettlementDependencies,
  request: ReadDialogueSaveSettlement & { readonly editsSnapshot?: string }
): Promise<DialogueSaveSettlement> {
  const identity = previewSaveIdentity(request)
  let root: string
  let early: PreviewSaveRecord | null
  try {
    root = await resolveProjectWorkRoot(deps.userDirectory, request.projectId)
    early = await readPreviewSaveRecord(root, identity.callerOperationId)
  } catch {
    return pending(identity)
  }
  if (early?.refusal && early.operationId === 'preview-refusal') {
    if (early.projectId !== request.projectId || early.sceneId !== request.sceneId)
      return conflict(identity)
    if (request.editsSnapshot !== undefined && early.editsSnapshot !== request.editsSnapshot)
      return conflict(identity)
    return refused(identity, early.refusal)
  }
  let link
  try {
    link = await deps.versioning.findCallerOperation({
      sourceModule: PREVIEW_SAVE_SOURCE_MODULE,
      callerOperationId: identity.callerOperationId
    })
  } catch {
    return pending(identity)
  }
  if (!link) return { status: 'notFound', request: identity.request }
  if (link.projectId !== request.projectId || link.sourceModule !== PREVIEW_SAVE_SOURCE_MODULE)
    return conflict(identity)
  let record: PreviewSaveRecord | null
  try {
    record = await readPreviewSaveRecord(root, identity.callerOperationId)
  } catch {
    return pending(identity)
  }
  if (
    !record ||
    record.operationId !== link.operationId ||
    record.projectId !== request.projectId ||
    record.sceneId !== request.sceneId
  ) {
    return pending(identity)
  }
  if (request.editsSnapshot !== undefined && record.editsSnapshot !== request.editsSnapshot)
    return conflict(identity)
  let settlement: VersionSettlementResult
  try {
    settlement = await deps.versioning.readOperationSettlement({
      projectId: request.projectId,
      operationId: link.operationId
    })
  } catch {
    return pending(identity)
  }
  return settlementResult(deps, root, identity, record, settlement)
}

async function settlementResult(
  deps: PreviewSaveSettlementDependencies,
  root: string,
  identity: ReturnType<typeof previewSaveIdentity>,
  record: PreviewSaveRecord,
  settlement: VersionSettlementResult
): Promise<DialogueSaveSettlement> {
  if (record.refusal) return refused(identity, record.refusal)
  if (settlement.state === '待核对' || settlement.state === '待回退') return pending(identity)
  if (settlement.state === '未提交') {
    return {
      status: 'notCommitted',
      request: identity.request,
      failure: {
        code: 'saveNotConfirmed',
        message: '这次保存尚未确认',
        recovery: 'querySettlement'
      }
    }
  }
  if (settlement.state === '已回退') {
    return {
      status: 'conflict',
      request: identity.request,
      failure: { code: 'saveNotConfirmed', message: '这次保存已经回退', recovery: 'reopen' }
    }
  }
  if (settlement.state !== '无变更' && settlement.state !== '已提交') return pending(identity)
  const confirmed = await settledContentBasis(deps, root, identity.request, record)
  if (!confirmed.ok) {
    return confirmed.reason === 'conflict' ? settlementConflict(identity) : pending(identity)
  }
  if (settlement.state === '无变更') {
    return {
      status: 'unchanged',
      contentBasis: confirmed.contentBasis,
      confirmedEdits: record.committedEdits
    }
  }
  return {
    status: 'saved',
    contentBasis: confirmed.contentBasis,
    committedEdits: record.committedEdits
  }
}

async function settledContentBasis(
  deps: PreviewSaveSettlementDependencies,
  root: string,
  request: ReadDialogueSaveSettlement,
  record: PreviewSaveRecord
): Promise<
  | { readonly ok: true; readonly contentBasis: SceneContentBasis }
  | { readonly ok: false; readonly reason: 'conflict' | 'pending' }
> {
  if (record.contentDigest) {
    return {
      ok: true,
      contentBasis: {
        digest: record.contentDigest,
        parserVersion: record.parserVersion,
        engineVersion: record.engineVersion
      }
    }
  }
  try {
    const source = await deps.sources.readScenePreviewSource({
      projectId: request.projectId,
      sceneId: request.sceneId
    })
    if (source.contentBasis.digest !== source.snapshot.digest) {
      return { ok: false, reason: 'pending' }
    }
    if (
      source.contentBasis.parserVersion !== record.parserVersion ||
      source.contentBasis.engineVersion !== record.engineVersion
    ) {
      return { ok: false, reason: 'pending' }
    }
    const written = source.snapshot.files.find((file) => file.relativePath === record.relativePath)
    if (!written) return { ok: false, reason: 'pending' }
    if (written.digest !== record.revisionDigest) return { ok: false, reason: 'conflict' }
    const contentBasis: SceneContentBasis = {
      digest: source.contentBasis.digest,
      parserVersion: record.parserVersion,
      engineVersion: record.engineVersion
    }

    await writePreviewSaveRecord(root, { ...record, contentDigest: contentBasis.digest })
    return { ok: true, contentBasis }
  } catch (error) {
    console.warn('预览保存结算无法补读内容依据，保持待核对', {
      projectId: request.projectId,
      sceneId: request.sceneId,
      causeName: error instanceof Error ? error.name : undefined
    })
    return { ok: false, reason: 'pending' }
  }
}
