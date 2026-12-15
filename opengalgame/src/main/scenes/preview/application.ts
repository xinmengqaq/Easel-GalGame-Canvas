import type { ManageProjectVersioning } from '@main/project-versioning/ManageProjectVersioning'
import type {
  DialogueSaveSettlement,
  OpenScenePreview,
  PreparePreviewStage,
  PreviewCommandResult,
  PreviewDialogueDraft,
  PreviewDialoguePlayback,
  PreviewDraftResult,
  PreviewRuntimeListener,
  PreviewSessionRef,
  PreviewStageResult,
  PreviewSubscriptionRequest,
  ReadDialogueSaveSettlement,
  ReadScenePreviewAvailability,
  SaveDialogueChangesInput,
  SaveDialogueChangesResult,
  ScenePreviewAvailability,
  ScenePreviewSession
} from '@shared/scene-preview'

import { readScenePreviewAvailability } from './availability'
import { createDialogueActions } from './dialogue'
import { createSaveActions, type SaveOperations } from './save'
import type { PreviewRuntimeGateway } from './runtime/protocol'
import type { SceneDialogueRevisionGateway } from './revision'
import type { ScenePreviewArtifactGateway, ScenePreviewSourceGateway } from './source'
import { createSessionActions, ScenePreviewSessionStore } from './session'

export type ScenePreviewApplicationDependencies = {
  readonly userDirectory: string
  readonly versioning: ManageProjectVersioning
  readonly artifacts: ScenePreviewArtifactGateway
  readonly sources: ScenePreviewSourceGateway
  readonly revisions: SceneDialogueRevisionGateway
  readonly runtime: PreviewRuntimeGateway
  readonly nextId: () => string
  readonly sessions?: ScenePreviewSessionStore
  /** 仅测试替换预览保存的落盘/版本行为。 */
  readonly saveOperations?: SaveOperations
}

export type ScenePreviewApplication = {
  readScenePreviewAvailability(
    request: ReadScenePreviewAvailability
  ): Promise<ScenePreviewAvailability>
  openScenePreview(request: OpenScenePreview): Promise<ScenePreviewSession>
  preparePreviewStage(request: PreparePreviewStage): Promise<PreviewStageResult>
  previewDialogueDraft(request: PreviewDialogueDraft): Promise<PreviewDraftResult>
  saveDialogueChanges(request: SaveDialogueChangesInput): Promise<SaveDialogueChangesResult>
  readDialogueSaveSettlement(
    request: ReadDialogueSaveSettlement
  ): Promise<DialogueSaveSettlement>
  selectPreviewDialogue(request: PreviewDialoguePlayback): Promise<PreviewCommandResult>
  playPreviousDialogue(request: PreviewDialoguePlayback): Promise<PreviewCommandResult>
  playNextDialogue(request: PreviewDialoguePlayback): Promise<PreviewCommandResult>
  subscribePreviewRuntime(
    request: PreviewSubscriptionRequest,
    listener: PreviewRuntimeListener
  ): () => void
  closeScenePreview(request: PreviewSessionRef): Promise<void>
}

export function createScenePreviewApplication(
  deps: ScenePreviewApplicationDependencies
): ScenePreviewApplication {
  const sessions = deps.sessions ?? new ScenePreviewSessionStore()
  const availability = createAvailability(deps)
  const session = createSessionActions({
    artifacts: deps.artifacts,
    sources: deps.sources,
    runtime: deps.runtime,
    nextId: deps.nextId,
    sessions,
    availability
  })
  const dialogue = createDialogueActions({ runtime: deps.runtime, sessions })
  const saveSettlement = createSaveActions({
    userDirectory: deps.userDirectory,
    versioning: deps.versioning,
    sources: deps.sources,
    revisions: deps.revisions,
    runtime: deps.runtime,
    sessions,
    dialogue,
    ...(deps.saveOperations === undefined ? {} : { operations: deps.saveOperations })
  })
  return {
    readScenePreviewAvailability: availability,
    openScenePreview: session.openScenePreview,
    preparePreviewStage: session.preparePreviewStage,
    previewDialogueDraft: dialogue.previewDialogueDraft,
    saveDialogueChanges: saveSettlement.saveDialogueChanges,
    readDialogueSaveSettlement: saveSettlement.readDialogueSaveSettlement,
    selectPreviewDialogue: dialogue.selectPreviewDialogue,
    playPreviousDialogue: dialogue.playPreviousDialogue,
    playNextDialogue: dialogue.playNextDialogue,
    subscribePreviewRuntime: session.subscribePreviewRuntime,
    closeScenePreview: session.closeScenePreview
  }
}

function createAvailability(
  deps: ScenePreviewApplicationDependencies
): (request: ReadScenePreviewAvailability) => Promise<ScenePreviewAvailability> {
  return (request) => readScenePreviewAvailability({ artifacts: deps.artifacts }, request)
}
