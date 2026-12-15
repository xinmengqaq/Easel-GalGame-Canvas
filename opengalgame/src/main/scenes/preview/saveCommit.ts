import { createHash } from 'node:crypto'

import type { ManageProjectVersioning } from '@main/project-versioning/ManageProjectVersioning'
import type {
  DialogueSaveSettlement,
  DialogueTextEdit,
  PreviewError,
  SceneContentBasis
} from '@shared/scene-preview'
import { AppException } from '@common/errors/AppException'
import { ErrorCodes } from '@common/errors/ErrorCodes'
import { ProjectVersioningErrorCodes } from '@common/errors/ProjectVersioningErrorCodes'
import { assertRelativePath } from '@infrastructure/git/containedPath'
import { resolveProjectWorkRoot } from '@main/projects/projectWorkRoot'
import { readSceneLock } from '@main/scenes/sceneLockReader'

import type { PreparedDialogueRevision } from './revision'
import type { ScenePreviewSourceGateway } from './source'
import { readPreviewSaveSettlement } from './saveSettlement'
import {
  PREVIEW_SAVE_SOURCE_MODULE,
  PREVIEW_SAVE_TARGET_KIND,
  readPreviewSaveRecord,
  samePreviewPayload,
  writePreviewSaveRecord,
  type PreviewSaveRecord
} from './saveRecord'
import {
  commitRefusal,
  isPayloadConflict,
  isPreviewRefusal,
  previewRefusal,
  previewSaveIdentity
} from './saveOutcomes'

const LOCK_PATH = '.opengalgame/scene-locks.json'

export type PreviewSaveCommitRequest = {
  readonly projectId: string
  readonly sceneId: string
  readonly requestId: string
  readonly baseContentBasis: SceneContentBasis
  readonly editsSnapshot: string
  readonly committedEdits: readonly DialogueTextEdit[]
  readonly revision: PreparedDialogueRevision
}

export type PreviewSaveCommitResult =
  | { readonly status: 'committed'; readonly contentBasis: SceneContentBasis }
  | { readonly status: 'unchanged'; readonly contentBasis: SceneContentBasis }
  | { readonly status: 'pendingVerification' }
  | { readonly status: 'rejected'; readonly failure: PreviewError }

export type PreviewSaveCommitDependencies = {
  readonly userDirectory: string
  readonly versioning: Pick<
    ManageProjectVersioning,
    | 'prepareOperation'
    | 'bindCallerOperation'
    | 'commitOperation'
    | 'findCallerOperation'
    | 'readOperationSettlement'
  >
  readonly sources: ScenePreviewSourceGateway
}

export async function commitPreviewSave(
  deps: PreviewSaveCommitDependencies,
  request: PreviewSaveCommitRequest
): Promise<PreviewSaveCommitResult> {
  const identity = previewSaveIdentity(request)
  const existing = await readPreviewSaveSettlement(deps, {
    ...identity.request,
    editsSnapshot: request.editsSnapshot
  })
  if (existing.status === 'conflict') return { status: 'rejected', failure: existing.failure }
  if (existing.status === 'saved')
    return { status: 'committed', contentBasis: existing.contentBasis }
  if (existing.status === 'unchanged') return existing
  if (existing.status === 'pendingVerification') return { status: 'pendingVerification' }
  if (existing.status === 'notCommitted') return { status: 'rejected', failure: existing.failure }
  const relativePath = assertRelativePath(request.revision.relativePath)
  const targets = [{ kind: PREVIEW_SAVE_TARGET_KIND, id: request.sceneId }]
  const watchedPaths = [LOCK_PATH]
  try {
    const prepared = await deps.versioning.prepareOperation({
      projectId: request.projectId,
      sourceModule: PREVIEW_SAVE_SOURCE_MODULE,
      targets,
      changePaths: [relativePath],
      watchedPaths
    })
    await deps.versioning.bindCallerOperation({
      projectId: request.projectId,
      sourceModule: PREVIEW_SAVE_SOURCE_MODULE,
      callerOperationId: identity.callerOperationId,
      operationId: prepared.operationId,
      targets,
      changePaths: [relativePath],
      watchedPaths
    })
    await persistRecord(
      deps,
      request,
      identity.callerOperationId,
      prepared.operationId,
      relativePath
    )
    const committed = await deps.versioning.commitOperation(
      {
        projectId: request.projectId,
        operationId: prepared.operationId,
        baselineRef: prepared.baselineRef,
        input: {
          kind: 'files',
          changes: [
            {
              relativePath,
              action: 'modify',
              content: { kind: 'bytes', bytes: request.revision.bytes }
            }
          ]
        },
        saveMode: 'manual',
        contentSource: 'operation',
        title: '保存预览台词',
        summary: '已保存当前场景台词正文'
      },
      async () => {
        await requireEditable(deps, request)
        await requireRecord(
          deps,
          request,
          identity.callerOperationId,
          prepared.operationId,
          relativePath
        )
      }
    )
    const contentBasis = await confirmSavedBasis(deps, request, identity.callerOperationId)
    if (!contentBasis) return { status: 'pendingVerification' }
    return committed.state === '无变更'
      ? { status: 'unchanged', contentBasis }
      : { status: 'committed', contentBasis }
  } catch (error) {
    return fromCommitError(deps, request, error)
  }
}

export async function recordPreviewSaveRefusal(
  deps: PreviewSaveCommitDependencies,
  request: {
    projectId: string
    sceneId: string
    requestId: string
    baseContentBasis: SceneContentBasis
    editsSnapshot: string
    committedEdits: readonly DialogueTextEdit[]
    failure: PreviewError
  }
): Promise<void> {
  if (
    request.failure.code !== 'dialogueObjectInvalid' &&
    request.failure.code !== 'contentLocked' &&
    request.failure.code !== 'sessionClosed'
  ) {
    throw new AppException({
      code: ProjectVersioningErrorCodes.insufficientEvidence,
      msg: '保存结果尚未核对'
    })
  }
  const identity = previewSaveIdentity(request)
  const root = await resolveProjectWorkRoot(deps.userDirectory, request.projectId)
  const existing = await readPreviewSaveRecord(root, identity.callerOperationId)
  const record: PreviewSaveRecord = {
    formatVersion: 1,
    projectId: request.projectId,
    sceneId: request.sceneId,
    requestId: request.requestId,
    callerOperationId: identity.callerOperationId,
    operationId: 'preview-refusal',
    baseDigest: request.baseContentBasis.digest,
    parserVersion: request.baseContentBasis.parserVersion,
    engineVersion: request.baseContentBasis.engineVersion,
    editsSnapshot: request.editsSnapshot,
    committedEdits: request.committedEdits.map((edit) => ({
      dialogueId: edit.dialogueId,
      text: edit.text
    })),
    relativePath: '',
    revisionDigest: '0'.repeat(64),
    refusal: request.failure.code
  }
  if (existing && !samePreviewPayload(existing, record)) {
    throw new AppException({
      code: ErrorCodes.operationConflict,
      msg: '同一次保存不能改用不同内容'
    })
  }
  if (!existing) await writePreviewSaveRecord(root, record)
}

async function persistRecord(
  deps: PreviewSaveCommitDependencies,
  request: PreviewSaveCommitRequest,
  callerOperationId: string,
  operationId: string,
  relativePath: string
): Promise<void> {
  const root = await resolveProjectWorkRoot(deps.userDirectory, request.projectId)
  const record: PreviewSaveRecord = {
    formatVersion: 1,
    projectId: request.projectId,
    sceneId: request.sceneId,
    requestId: request.requestId,
    callerOperationId,
    operationId,
    baseDigest: request.baseContentBasis.digest,
    parserVersion: request.baseContentBasis.parserVersion,
    engineVersion: request.baseContentBasis.engineVersion,
    editsSnapshot: request.editsSnapshot,
    committedEdits: request.committedEdits.map((edit) => ({
      dialogueId: edit.dialogueId,
      text: edit.text
    })),
    relativePath,
    revisionDigest: request.revision.digest
  }
  const existing = await readPreviewSaveRecord(root, callerOperationId)
  if (existing && !samePreviewPayload(existing, record)) {
    throw new AppException({
      code: ErrorCodes.operationConflict,
      msg: '同一次保存不能改用不同内容'
    })
  }
  if (!existing) await writePreviewSaveRecord(root, record)
}

async function requireRecord(
  deps: PreviewSaveCommitDependencies,
  request: PreviewSaveCommitRequest,
  callerOperationId: string,
  operationId: string,
  relativePath: string
): Promise<void> {
  const root = await resolveProjectWorkRoot(deps.userDirectory, request.projectId)
  const record = await readPreviewSaveRecord(root, callerOperationId)
  if (
    !record ||
    record.operationId !== operationId ||
    !samePreviewPayload(record, {
      projectId: request.projectId,
      sceneId: request.sceneId,
      requestId: request.requestId,
      baseDigest: request.baseContentBasis.digest,
      parserVersion: request.baseContentBasis.parserVersion,
      engineVersion: request.baseContentBasis.engineVersion,
      editsSnapshot: request.editsSnapshot,
      committedEdits: request.committedEdits,
      relativePath,
      revisionDigest: request.revision.digest
    })
  ) {
    throw new AppException({
      code: ErrorCodes.operationConflict,
      msg: '同一次保存不能改用不同内容'
    })
  }
  if (
    createHash('sha256').update(request.revision.bytes).digest('hex') !== request.revision.digest
  ) {
    throw new AppException({ code: ErrorCodes.invalidRequest, msg: '预览保存内容无法核对' })
  }
}

async function requireEditable(
  deps: PreviewSaveCommitDependencies,
  request: PreviewSaveCommitRequest
): Promise<void> {
  const root = await resolveProjectWorkRoot(deps.userDirectory, request.projectId)
  const relativePath = assertRelativePath(request.revision.relativePath)
  const separator = relativePath.lastIndexOf('/')
  const lock = await readSceneLock({
    projectId: request.projectId,
    sceneId: request.sceneId,
    projectRoot: root,
    sceneDirectory: relativePath.slice(0, separator),
    entryFile: relativePath.slice(separator + 1)
  })
  if (lock === 'locked') throw commitRefusal('contentLocked')
  if (lock !== 'unlocked') throw commitRefusal('contentBasisChanged')
}

async function confirmSavedBasis(
  deps: PreviewSaveCommitDependencies,
  request: PreviewSaveCommitRequest,
  callerOperationId: string
): Promise<SceneContentBasis | undefined> {
  try {
    const source = await deps.sources.readScenePreviewSource({
      projectId: request.projectId,
      sceneId: request.sceneId
    })
    if (source.contentBasis.digest !== source.snapshot.digest) return undefined
    const root = await resolveProjectWorkRoot(deps.userDirectory, request.projectId)
    const record = await readPreviewSaveRecord(root, callerOperationId)
    if (!record) return undefined
    if (
      source.contentBasis.parserVersion !== record.parserVersion ||
      source.contentBasis.engineVersion !== record.engineVersion
    ) {
      return undefined
    }
    const written = source.snapshot.files.find((file) => file.relativePath === record.relativePath)
    if (!written || written.digest !== record.revisionDigest) return undefined
    if (record.contentDigest === undefined) {
      await writePreviewSaveRecord(root, { ...record, contentDigest: source.contentBasis.digest })
    } else if (record.contentDigest !== source.contentBasis.digest) {
      return undefined
    }
    return source.contentBasis
  } catch {
    return undefined
  }
}

async function fromCommitError(
  deps: PreviewSaveCommitDependencies,
  request: PreviewSaveCommitRequest,
  error: unknown
): Promise<PreviewSaveCommitResult> {
  if (isPreviewRefusal(error)) {
    await recordInternalRefusal(deps, request, error.cause)
    return { status: 'rejected', failure: previewRefusal(error.cause) }
  }
  if (isPayloadConflict(error)) {
    return { status: 'rejected', failure: previewRefusal('saveRequestReused') }
  }
  if (
    error instanceof AppException &&
    (error.code === ProjectVersioningErrorCodes.insufficientEvidence ||
      error.code === ErrorCodes.internalError)
  ) {
    return { status: 'pendingVerification' }
  }
  let settlement: DialogueSaveSettlement
  try {
    settlement = await readPreviewSaveSettlement(deps, {
      projectId: request.projectId,
      sceneId: request.sceneId,
      requestId: request.requestId,
      editsSnapshot: request.editsSnapshot
    })
  } catch {
    return { status: 'pendingVerification' }
  }
  if (settlement.status === 'saved')
    return { status: 'committed', contentBasis: settlement.contentBasis }
  if (settlement.status === 'unchanged' || settlement.status === 'pendingVerification')
    return settlement
  if (settlement.status === 'conflict' || settlement.status === 'notCommitted') {
    return { status: 'rejected', failure: settlement.failure }
  }
  if (settlement.status !== 'notFound') return { status: 'pendingVerification' }
  if (error instanceof AppException && error.code === ErrorCodes.operationConflict) {
    await recordInternalRefusal(deps, request, 'contentBasisChanged')
    return { status: 'rejected', failure: previewRefusal('contentBasisChanged') }
  }
  if (error instanceof AppException && error.code === ProjectVersioningErrorCodes.gitQueryFailed) {
    return { status: 'pendingVerification' }
  }
  return { status: 'pendingVerification' }
}

async function recordInternalRefusal(
  deps: PreviewSaveCommitDependencies,
  request: PreviewSaveCommitRequest,
  refusal: 'contentLocked' | 'contentBasisChanged'
): Promise<void> {
  const identity = previewSaveIdentity(request)
  const root = await resolveProjectWorkRoot(deps.userDirectory, request.projectId)
  const record = await readPreviewSaveRecord(root, identity.callerOperationId)
  if (!record || record.refusal === refusal) {
    if (record) return
    throw new AppException({
      code: ProjectVersioningErrorCodes.insufficientEvidence,
      msg: '保存结果尚未核对'
    })
  }
  if (record.refusal || record.contentDigest) {
    throw new AppException({
      code: ErrorCodes.operationConflict,
      msg: '同一次保存不能改用不同内容'
    })
  }
  await writePreviewSaveRecord(root, { ...record, refusal })
}
