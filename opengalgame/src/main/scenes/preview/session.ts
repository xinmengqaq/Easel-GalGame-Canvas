import type {
  DialogueTextEdit,
  OpenScenePreview,
  PreparePreviewStage,
  PreviewDialoguePlayback,
  PreviewErrorCode,
  PreviewRuntimeEvent,
  PreviewRuntimeListener,
  PreviewSessionRef,
  PreviewStageResult,
  PreviewStage,
  PreviewSubscriptionRequest,
  ReadDialogueSaveSettlement,
  SaveDialogueChangesResult,
  SceneContentBasis,
  ScenePreviewAvailability,
  ScenePreviewSession
} from '@shared/scene-preview'
import { toSceneDialogueSnapshot } from './savePlan'
import { openFailureCode, previewError, previewFailure, requireSceneIdentity } from './errors'
import type { PreviewRuntimeGateway } from './runtime/protocol'
import type {
  ScenePreviewArtifactGateway,
  ScenePreviewSourceFact,
  ScenePreviewSourceGateway
} from './source'

export type ActivePreviewSession = {
  readonly previewSessionId: string
  readonly source: ScenePreviewSourceFact
  readonly runtimeGeneration: number
  readonly lastSequence: number
  readonly prepared: boolean
  readonly closed: boolean
  readonly currentDialogueId?: string
  prepare: 'idle' | 'preparing' | 'failed' | 'ready'
  lastConfirmed?: Pick<PreviewStage, 'phase' | 'position'>
  unsavedEdits: ReadonlyMap<string, DialogueTextEdit & { readonly editRevision: number }>
  saveTail: Promise<void>
  runtimeReleased: boolean
}

export type AcceptedSaveTask = {
  readonly previewSessionId: string
  readonly projectId: string
  readonly sceneId: string
  readonly requestId: string
  readonly editsSnapshot: string
  readonly completion: Promise<SaveDialogueChangesResult>
}

type SaveIdentity = {
  readonly projectId: string
  readonly sceneId: string
  readonly requestId: string
  readonly editsSnapshot: string
}

export class ScenePreviewSessionStore {
  private readonly sessions = new Map<string, ActivePreviewSession>()
  private readonly acceptedSaves = new Map<string, AcceptedSaveTask>()
  private readonly closedScenes = new Map<string, { projectId: string; sceneId: string }>()

  create(previewSessionId: string, source: ScenePreviewSourceFact): ActivePreviewSession {
    const session: ActivePreviewSession = {
      previewSessionId,
      source,
      runtimeGeneration: 0,
      lastSequence: 0,
      prepared: false,
      closed: false,
      prepare: 'idle',
      unsavedEdits: new Map(),
      saveTail: Promise.resolve(),
      runtimeReleased: false
    }
    this.sessions.set(previewSessionId, session)
    return session
  }

  find(previewSessionId: string): ActivePreviewSession | undefined {
    return this.sessions.get(previewSessionId)
  }

  findByScene(projectId: string, sceneId: string): ActivePreviewSession | undefined {
    for (const session of this.sessions.values()) {
      if (
        session.source.location.projectId === projectId &&
        session.source.location.sceneId === sceneId
      ) {
        return session
      }
    }
    return undefined
  }

  replace(session: ActivePreviewSession): void {
    this.sessions.set(session.previewSessionId, session)
  }

  bindSaveTail(previewSessionId: string, saveTail: Promise<void>): boolean {
    const session = this.sessions.get(previewSessionId)
    if (!session || session.closed) return false
    session.saveTail = saveTail
    return true
  }

  remove(previewSessionId: string): void {
    const session = this.sessions.get(previewSessionId)
    if (session) {
      this.closedScenes.set(previewSessionId, {
        projectId: session.source.location.projectId,
        sceneId: session.source.location.sceneId
      })
    }
    this.sessions.delete(previewSessionId)
  }

  closedScene(previewSessionId: string): { projectId: string; sceneId: string } | undefined {
    return this.closedScenes.get(previewSessionId)
  }

  rememberAcceptedSave(
    previewSessionId: string,
    identity: SaveIdentity,
    completion: Promise<SaveDialogueChangesResult>
  ): void {
    this.acceptedSaves.set(saveKey(identity), { previewSessionId, ...identity, completion })
  }

  findAcceptedSave(identity: SaveIdentity): AcceptedSaveTask | 'conflict' | undefined {
    const task = this.acceptedSaves.get(saveKey(identity))
    if (!task) return undefined
    if (task.editsSnapshot !== identity.editsSnapshot) return 'conflict'
    return task
  }

  findAcceptedSaveForSession(previewSessionId: string): AcceptedSaveTask | undefined {
    for (const task of this.acceptedSaves.values()) {
      if (task.previewSessionId === previewSessionId) return task
    }
    return undefined
  }

  findAcceptedSaveForIdentity(
    request: ReadDialogueSaveSettlement
  ): AcceptedSaveTask | undefined {
    for (const task of this.acceptedSaves.values()) {
      if (
        task.projectId === request.projectId &&
        task.sceneId === request.sceneId &&
        task.requestId === request.requestId
      ) {
        return task
      }
    }
    return undefined
  }

  dropAcceptedSave(identity: SaveIdentity): void {
    this.acceptedSaves.delete(saveKey(identity))
  }
}

function saveKey(identity: SaveIdentity): string {
  return `${identity.projectId}\0${identity.sceneId}\0${identity.requestId}`
}

export type SessionDependencies = {
  readonly artifacts: ScenePreviewArtifactGateway
  readonly sources: ScenePreviewSourceGateway
  readonly runtime: PreviewRuntimeGateway
  readonly nextId: () => string
  readonly sessions: ScenePreviewSessionStore
  readonly availability: (request: {
    readonly projectId: string
    readonly sceneId: string
  }) => Promise<ScenePreviewAvailability>
}

export function createSessionActions(deps: SessionDependencies): {
  openScenePreview(request: OpenScenePreview): Promise<ScenePreviewSession>
  preparePreviewStage(request: PreparePreviewStage): Promise<PreviewStageResult>
  subscribePreviewRuntime(
    request: PreviewSubscriptionRequest,
    listener: PreviewRuntimeListener
  ): () => void
  closeScenePreview(request: PreviewSessionRef): Promise<void>
} {
  return {
    openScenePreview: (request) => openScenePreview(deps, request),
    preparePreviewStage: (request) => preparePreviewStage(deps, request),
    subscribePreviewRuntime: (request, listener) =>
      subscribePreviewRuntime(deps, request, listener),
    closeScenePreview: (request) => closeScenePreview(deps, request)
  }
}

async function openScenePreview(
  deps: SessionDependencies,
  request: OpenScenePreview
): Promise<ScenePreviewSession> {
  requireSceneIdentity(request.projectId, request.sceneId)
  const availability = await deps.availability(request)
  if (availability.status === 'blocked' && availability.reason === 'sceneUnavailable') {
    throw previewFailure('sceneUnavailable')
  }
  const report = await deps.artifacts.readSceneArtifact(request)
  if (report.status === 'missing') throw previewFailure('sceneArtifactMissing')
  if (report.status === 'unreadable') throw previewFailure('contentUnreadable')
  let source: ScenePreviewSourceFact
  try {
    source = await deps.sources.readScenePreviewSource(request)
  } catch (error) {
    throw previewFailure(openFailureCode(error))
  }
  if (source.contentBasis.digest !== source.snapshot.digest) {
    throw previewFailure('contentUnreadable')
  }
  return sessionView(deps.sessions.create(deps.nextId(), source))
}

async function preparePreviewStage(
  deps: SessionDependencies,
  request: PreparePreviewStage
): Promise<PreviewStageResult> {
  const session = requireOpenSession(deps.sessions, request.previewSessionId)
  if (session.prepared || session.prepare === 'preparing') {
    return failedStage('prepareAlreadyDone')
  }
  const dialogueId = session.source.dialogues[0]?.dialogueId
  if (!dialogueId) return failedStage('prepareFailed')
  const generation = session.runtimeGeneration + 1
  deps.sessions.replace({
    ...session,
    prepare: 'preparing',
    prepared: false,
    runtimeGeneration: generation,
    lastSequence: 0,
    currentDialogueId: undefined
  })
  const result = await deps.runtime.prepare({
    previewSessionId: session.previewSessionId,
    contentBasis: session.source.contentBasis,
    runtimeGeneration: generation,
    projectRoot: session.source.location.projectRoot,
    entryFile: session.source.location.entryFile,
    scene: session.source.parsed,
    dialogueId
  })
  const current = deps.sessions.find(session.previewSessionId)
  if (!current || current.runtimeGeneration !== generation || current.closed) {
    return failedStage('prepareFailed')
  }
  if (
    result.status === 'failed' ||
    result.stage.runtimeGeneration !== generation ||
    result.stage.phase !== 'unknown' ||
    result.stage.position.kind !== 'unknown' ||
    !sameBasis(result.stage.contentBasis, current.source.contentBasis)
  ) {
    const failed: ActivePreviewSession = { ...current, prepare: 'failed', prepared: false }
    deps.sessions.replace(failed)
    const failure = result.status === 'failed' ? result.failure : previewError('prepareFailed')
    emitFailure(deps, failed, generation)
    return { status: 'failed', failure }
  }
  const stage = observeStage(deps.sessions, current, result.stage)
  deps.sessions.replace({
    ...requireLive(deps.sessions, session.previewSessionId),
    prepare: 'ready',
    prepared: true,
    currentDialogueId: dialogueId
  })
  return { status: 'ready', stage, stageUrl: result.stageUrl }
}

function subscribePreviewRuntime(
  deps: SessionDependencies,
  request: PreviewSubscriptionRequest,
  listener: PreviewRuntimeListener
): () => void {
  requirePreviewSubscription(deps.sessions, request)
  let stopped = false
  const unsubscribe = deps.runtime.subscribe(request, (event) => {
    if (stopped || !visibleEvent(deps.sessions, request.previewSessionId, event)) return
    const session = deps.sessions.find(request.previewSessionId)
    if (!session || session.closed) return
    if (event.sequence > session.lastSequence) {
      deps.sessions.replace({ ...session, lastSequence: event.sequence })
    }
    try {
      listener(event)
    } catch {}
  })
  return () => {
    if (stopped) return
    stopped = true
    unsubscribe()
  }
}

async function closeScenePreview(
  deps: SessionDependencies,
  request: PreviewSessionRef
): Promise<void> {
  const session = deps.sessions.find(request.previewSessionId)
  if (!session || session.closed) return
  deps.sessions.replace({ ...session, closed: true })
  await release(deps, request.previewSessionId)
}

function emitFailure(
  deps: SessionDependencies,
  session: ActivePreviewSession,
  generation: number
): void {
  const sequence = session.lastSequence + 1
  deps.sessions.replace({ ...session, lastSequence: sequence, runtimeGeneration: generation })
}

async function release(deps: SessionDependencies, previewSessionId: string): Promise<void> {
  const session = deps.sessions.find(previewSessionId)
  if (!session || session.runtimeReleased) return
  deps.sessions.replace({ ...session, runtimeReleased: true, closed: true })
  await deps.runtime.release({ previewSessionId })
  const current = deps.sessions.find(previewSessionId)
  if (!current?.closed) return
  deps.sessions.remove(previewSessionId)
}

function requirePreviewSubscription(
  sessions: ScenePreviewSessionStore,
  request: PreviewSubscriptionRequest
): void {
  const session = requireOpenSession(sessions, request.previewSessionId)
  if (
    session.source.location.projectId !== request.projectId ||
    session.source.location.sceneId !== request.sceneId
  ) {
    throw previewFailure('sessionNotFound')
  }
}

export function visibleEvent(
  sessions: ScenePreviewSessionStore,
  previewSessionId: string,
  event: PreviewRuntimeEvent
): boolean {
  const session = sessions.find(previewSessionId)
  if (!session || session.closed || session.runtimeGeneration === 0) return false
  return (
    event.previewSessionId === session.previewSessionId &&
    event.runtimeGeneration === session.runtimeGeneration &&
    sameBasis(event.contentBasis, session.source.contentBasis) &&
    event.sequence > session.lastSequence
  )
}

export function observeStage(
  sessions: ScenePreviewSessionStore,
  session: ActivePreviewSession,
  stage: PreviewStage
): PreviewStage {
  const current = sessions.find(session.previewSessionId) ?? session
  const base = current
  const confirmed = {
    ...base,
    lastConfirmed: { phase: stage.phase, position: stage.position }
  }
  if (
    stage.runtimeGeneration !== current.runtimeGeneration ||
    !sameBasis(stage.contentBasis, base.source.contentBasis) ||
    stage.sequence <= current.lastSequence
  ) {
    sessions.replace(confirmed)
    return stage
  }
  sessions.replace({ ...confirmed, lastSequence: stage.sequence })
  return stage
}

export function requireRunnable(
  sessions: ScenePreviewSessionStore,
  request: PreviewDialoguePlayback
): ActivePreviewSession {
  const session = requireOpenSession(sessions, request.previewSessionId)
  if (!session.prepared) throw previewFailure('runtimeNotPrepared')
  if (session.prepare !== 'ready') throw previewFailure('runtimeNotReady')
  if (request.expectedRuntimeGeneration !== session.runtimeGeneration) {
    throw previewFailure('staleRuntimeGeneration')
  }
  return session
}

export function requireOpenSession(
  sessions: ScenePreviewSessionStore,
  previewSessionId: string
): ActivePreviewSession {
  const session = requireKnownSession(sessions, previewSessionId)
  if (session.closed) throw previewFailure('sessionClosed')
  return session
}

function requireKnownSession(
  sessions: ScenePreviewSessionStore,
  previewSessionId: string
): ActivePreviewSession {
  const session = sessions.find(previewSessionId)
  if (!session) throw previewFailure('sessionNotFound')
  return session
}

function requireLive(
  sessions: ScenePreviewSessionStore,
  previewSessionId: string
): ActivePreviewSession {
  const session = sessions.find(previewSessionId)
  if (!session) throw previewFailure('sessionClosed')
  return session
}

function sessionView(session: ActivePreviewSession): ScenePreviewSession {
  const source = session.source
  const dialogues = toSceneDialogueSnapshot(
    source.location,
    source.lockState,
    source.dialogues
  ).dialogues.map((dialogue) => ({
    dialogueId: dialogue.dialogueId,
    text: dialogue.text,
    editable: dialogue.editable
  }))
  return {
    previewSessionId: session.previewSessionId,
    projectId: source.location.projectId,
    sceneId: source.location.sceneId,
    sceneName: source.sceneName,
    contentBasis: source.contentBasis,
    lockState: source.lockState,
    dialogues,
    issues: source.issues
  }
}

export function sameBasis(left: SceneContentBasis, right: SceneContentBasis): boolean {
  return (
    left.digest === right.digest &&
    left.parserVersion === right.parserVersion &&
    left.engineVersion === right.engineVersion
  )
}

function failedStage(code: PreviewErrorCode): PreviewStageResult {
  return { status: 'failed', failure: previewError(code) }
}
