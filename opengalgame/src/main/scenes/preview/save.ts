import type { ManageProjectVersioning } from '@main/project-versioning/ManageProjectVersioning'
import { AppException } from '@common/errors/AppException'
import { ErrorCodes } from '@common/errors/ErrorCodes'
import type {
  DialogueSaveSettlement,
  DialogueTextEdit,
  PreviewError,
  PreviewUpdate,
  ReadDialogueSaveSettlement,
  SaveDialogueChangesInput,
  SaveDialogueChangesResult,
  SceneContentBasis
} from '@shared/scene-preview'

import type { DialogueActions } from './dialogue'
import {
  previewError,
  previewFailure,
  rejectionFromDomain,
  requireRequestId,
  requireSceneIdentity
} from './errors'
import type { PreparedDialogueRevision, SceneDialogueRevisionGateway } from './revision'
import type { PreviewRuntimeGateway } from './runtime/protocol'
import {
  commitPreviewSave,
  recordPreviewSaveRefusal,
  type PreviewSaveCommitResult
} from './saveCommit'
import { readPreviewSaveSettlement } from './saveSettlement'
import { planDialogueTextEdits, toSceneDialogueSnapshot, type DialogueEditPlan } from './savePlan'
import { nextRuntimeGeneration, updateSessionAfterSave } from './saveSessionUpdate'
import {
  SAVE_REFUSAL_CODES,
  closedSaveWork,
  pendingResult,
  rejected,
  saveVerified,
  saveWork,
  type SaveWork
} from './saveWork'
import type { ActivePreviewSession, ScenePreviewSessionStore } from './session'
import type { ScenePreviewSourceGateway, ScenePreviewSourceFact } from './source'

export type SaveOperations = {
  readonly commitPreviewSave: typeof commitPreviewSave
  readonly readPreviewSaveSettlement: typeof readPreviewSaveSettlement
  readonly recordPreviewSaveRefusal: typeof recordPreviewSaveRefusal
}

export type SaveDependencies = {
  readonly userDirectory: string
  readonly versioning: ManageProjectVersioning
  readonly sources: ScenePreviewSourceGateway
  readonly revisions: SceneDialogueRevisionGateway
  readonly runtime: PreviewRuntimeGateway
  readonly sessions: ScenePreviewSessionStore
  readonly dialogue: DialogueActions
  /** 仅测试替换预览保存的落盘/版本行为；生产使用下方实际函数。 */
  readonly operations?: SaveOperations
}

type ResolvedSaveDependencies = Omit<SaveDependencies, 'operations'> & {
  readonly operations: SaveOperations
}

export function createSaveActions(deps: SaveDependencies): {
  saveDialogueChanges(request: SaveDialogueChangesInput): Promise<SaveDialogueChangesResult>
  readDialogueSaveSettlement(
    request: ReadDialogueSaveSettlement
  ): Promise<DialogueSaveSettlement>
} {
  const resolved: ResolvedSaveDependencies = {
    ...deps,
    operations: deps.operations ?? {
      commitPreviewSave,
      readPreviewSaveSettlement,
      recordPreviewSaveRefusal
    }
  }
  return {
    saveDialogueChanges: (request) => saveDialogueChanges(resolved, request),
    readDialogueSaveSettlement: (request) => readDialogueSaveSettlement(resolved, request)
  }
}

async function saveDialogueChanges(
  deps: ResolvedSaveDependencies,
  request: SaveDialogueChangesInput
): Promise<SaveDialogueChangesResult> {
  const opened = deps.sessions.find(request.previewSessionId)
  if (!opened || opened.closed) {
    const closed = opened
      ? { projectId: opened.source.location.projectId, sceneId: opened.source.location.sceneId }
      : deps.sessions.closedScene(request.previewSessionId)
    const persisted = closed
      ? await persistedSave(deps, closedSaveWork(closed, request))
      : undefined
    if (persisted) return persisted
    throw previewFailure(closed ? 'sessionClosed' : 'sessionNotFound')
  }
  const work = saveWork(opened, request)
  const persisted = await persistedSave(deps, work)
  if (persisted?.status === 'rejected' && persisted.failure.code === 'saveRequestReused') {
    throw previewFailure('saveRequestReused')
  }
  const session = deps.sessions.find(request.previewSessionId)
  if (!session || session.closed) {
    if (persisted) return persisted
    throw previewFailure('sessionClosed')
  }
  const running = deps.sessions.findAcceptedSave(work)
  if (running === 'conflict') throw previewFailure('saveRequestReused')
  if (running) return running.completion
  deps.sessions.rememberAcceptedSave(
    session.previewSessionId,
    work,
    Promise.resolve().then(() => completion)
  )
  const completion = session.saveTail.then(() => executeSave(deps, session.previewSessionId, work))
  const queued = deps.sessions.bindSaveTail(
    session.previewSessionId,
    completion.then(
      () => undefined,
      () => undefined
    )
  )
  if (!queued) {
    deps.sessions.dropAcceptedSave(work)
    throw previewFailure('sessionClosed')
  }
  return completion
}

async function readDialogueSaveSettlement(
  deps: ResolvedSaveDependencies,
  request: ReadDialogueSaveSettlement
): Promise<DialogueSaveSettlement> {
  requireSceneIdentity(request.projectId, request.sceneId)
  requireRequestId(request.requestId)
  const running = deps.sessions.findAcceptedSaveForIdentity(request)
  if (running) {
    return {
      status: 'pendingVerification',
      request,
      failure: previewError('saveOutcomeUnknown')
    }
  }
  return deps.operations.readPreviewSaveSettlement(deps, request)
}

async function executeSave(
  deps: ResolvedSaveDependencies,
  previewSessionId: string,
  work: SaveWork
): Promise<SaveDialogueChangesResult> {
  try {
    return await finishSave(deps, previewSessionId, work)
  } finally {
    deps.sessions.dropAcceptedSave(work)
  }
}

async function finishSave(
  deps: ResolvedSaveDependencies,
  previewSessionId: string,
  work: SaveWork
): Promise<SaveDialogueChangesResult> {
  const started = deps.sessions.find(previewSessionId)
  const startedDialogueId = work.currentDialogueId ?? started?.source.dialogues[0]?.dialogueId
  if (!started) return closedBeforeCommit(deps, work)
  const repeated = await persistedSave(deps, work)
  if (repeated) return repeated
  const fresh = await readCurrent(deps, started)
  if (!fresh) return rejected('contentUnreadable')
  if (fresh.contentBasis.digest !== work.baseDigest) return rejected('contentBasisChanged')
  if (fresh.lockState !== 'editable') return rejected('contentLocked')
  const plan = planEdits(fresh, work.edits)
  if ('failure' in plan) return { status: 'rejected', failure: plan.failure }
  if (plan.changedEdits.length === 0) {
    return {
      status: 'unchanged',
      contentBasis: fresh.contentBasis,
      confirmedEdits: plan.unchangedEdits
    }
  }
  const prepared = await revision(deps, fresh, plan)
  if (!prepared) return pendingResult(work)
  if ('failure' in prepared) {
    await deps.operations.recordPreviewSaveRefusal(deps, {
      ...work,
      baseContentBasis: fresh.contentBasis,
      committedEdits: plan.changedEdits,
      failure: prepared.failure
    })
    return { status: 'rejected', failure: prepared.failure }
  }
  const committed = await commit(
    deps,
    work,
    fresh.contentBasis,
    plan.changedEdits,
    prepared,
    nextRuntimeGeneration(deps.sessions, previewSessionId)
  )
  if (committed.status !== 'saved') return committed
  const verified = await readCurrent(deps, started)
  let persisted: SaveDialogueChangesResult | undefined
  try {
    persisted = await persistedSave(deps, work)
  } catch {
    persisted = undefined
  }
  if (!saveVerified(fresh, verified, committed, persisted, plan, prepared)) {
    return pendingResult(work)
  }
  const update = await updateSessionAfterSave(deps, {
    previewSessionId,
    startedDialogueId,
    work,
    plan,
    verified,
    committed
  })
  return { ...committed, ...update }
}

async function closedBeforeCommit(
  deps: ResolvedSaveDependencies,
  work: SaveWork
): Promise<SaveDialogueChangesResult> {
  const failure = previewError('sessionClosed')
  try {
    const source = await deps.sources.readScenePreviewSource({
      projectId: work.projectId,
      sceneId: work.sceneId
    })
    await deps.operations.recordPreviewSaveRefusal(deps, {
      ...work,
      baseContentBasis: source.contentBasis,
      committedEdits: work.edits,
      failure
    })
  } catch {
    return pendingResult(work)
  }
  return { status: 'rejected', failure }
}

async function revision(
  deps: ResolvedSaveDependencies,
  source: ScenePreviewSourceFact,
  plan: DialogueEditPlan
): Promise<PreparedDialogueRevision | { failure: PreviewError } | undefined> {
  try {
    return await deps.revisions.prepareDialogueRevision(source, plan)
  } catch (error) {
    if (error instanceof AppException && error.code === ErrorCodes.invalidRequest) {
      return { failure: previewError('dialogueObjectInvalid') }
    }
    return undefined
  }
}

async function commit(
  deps: ResolvedSaveDependencies,
  work: SaveWork,
  baseContentBasis: SceneContentBasis,
  committedEdits: readonly DialogueTextEdit[],
  revision: PreparedDialogueRevision,
  runtimeGeneration: number
): Promise<SaveDialogueChangesResult> {
  let result: PreviewSaveCommitResult
  try {
    result = await deps.operations.commitPreviewSave(deps, {
      ...work,
      baseContentBasis,
      committedEdits,
      revision
    })
  } catch {
    return pendingResult(work)
  }
  if (result.status === 'pendingVerification') return pendingResult(work)
  if (result.status === 'rejected') return { status: 'rejected', failure: result.failure }
  if (result.status === 'unchanged') {
    return {
      status: 'unchanged',
      contentBasis: result.contentBasis,
      confirmedEdits: committedEdits
    }
  }
  return {
    status: 'saved',
    contentBasis: result.contentBasis,
    runtimeGeneration,
    committedEdits,
    previewUpdate: { status: 'unavailable', reason: 'runtimeNotReady' }
  }
}

async function persistedSave(
  deps: ResolvedSaveDependencies,
  work: SaveWork
): Promise<SaveDialogueChangesResult | undefined> {
  const settlement = await deps.operations.readPreviewSaveSettlement(deps, work)
  if (settlement.status === 'notFound') return undefined
  if (settlement.status === 'conflict') {
    if (SAVE_REFUSAL_CODES.includes(settlement.failure.code)) {
      return { status: 'rejected', failure: settlement.failure }
    }
    return { status: 'rejected', failure: previewError('saveRequestReused') }
  }
  if (settlement.status === 'saved') {
    const current = deps.sessions.findByScene(work.projectId, work.sceneId)
    return {
      ...settlement,
      runtimeGeneration: current && !current.closed ? current.runtimeGeneration : 0,
      previewUpdate: currentSavedUpdate(deps, work)
    }
  }
  if (settlement.status === 'unchanged' || settlement.status === 'pendingVerification') {
    return settlement
  }
  return { status: 'rejected', failure: settlement.failure }
}

function currentSavedUpdate(deps: ResolvedSaveDependencies, work: SaveWork): PreviewUpdate {
  const session = deps.sessions.findByScene(work.projectId, work.sceneId)
  if (!session || session.closed) return { status: 'unavailable', reason: 'sessionClosed' }
  if (!session.prepared || session.prepare === 'failed') {
    return { status: 'unavailable', reason: 'stageNeverPrepared' }
  }
  const confirmed = session.lastConfirmed
  if (
    session.prepare !== 'ready' ||
    !session.currentDialogueId ||
    !confirmed ||
    confirmed.position.kind !== 'dialogue' ||
    confirmed.position.dialogueId !== session.currentDialogueId
  ) {
    return { status: 'unavailable', reason: 'runtimeNotReady' }
  }
  return {
    status: 'kept',
    stage: {
      previewSessionId: session.previewSessionId,
      contentBasis: session.source.contentBasis,
      runtimeGeneration: session.runtimeGeneration,
      sequence: session.lastSequence,
      phase: confirmed.phase,
      position: confirmed.position
    }
  }
}

async function readCurrent(
  deps: ResolvedSaveDependencies,
  session: ActivePreviewSession
): Promise<ScenePreviewSourceFact | undefined> {
  try {
    return await deps.sources.readScenePreviewSource(session.source.location)
  } catch {
    return undefined
  }
}

function planEdits(
  source: ScenePreviewSourceFact,
  edits: readonly DialogueTextEdit[]
): DialogueEditPlan | { failure: PreviewError } {
  try {
    return planDialogueTextEdits(
      toSceneDialogueSnapshot(source.location, source.lockState, source.dialogues),
      edits
    )
  } catch (error) {
    return { failure: rejectionFromDomain(error) ?? previewError('dialogueObjectInvalid') }
  }
}
