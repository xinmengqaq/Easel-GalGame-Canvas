import type { SceneIdentity } from '@main/scenes/SceneIdentity'
import type { DialogueTextEdit, ScenePreviewLockState } from '@shared/scene-preview'
import { AppException } from '@common/errors/AppException'

import {
  ScenePreviewErrorCodes,
  scenePreviewErrorMessages,
  type ScenePreviewErrorCode
} from './errors'
import type { ScenePreviewDialogueFact } from './source'

export type DialogueEditPlan = {
  readonly scene: SceneIdentity
  readonly changedEdits: readonly DialogueTextEdit[]
  readonly unchangedEdits: readonly DialogueTextEdit[]
}

export type SceneDialogueSnapshot = {
  readonly scene: SceneIdentity
  readonly dialogues: readonly {
    readonly dialogueId: string
    readonly text: string
    readonly editable: boolean
  }[]
}

export function toSceneDialogueSnapshot(
  scene: SceneIdentity,
  lockState: ScenePreviewLockState,
  dialogues: readonly ScenePreviewDialogueFact[]
): SceneDialogueSnapshot {
  return {
    scene,
    dialogues: dialogues.map((dialogue) => ({
      dialogueId: dialogue.dialogueId,
      text: dialogue.text,
      editable: lockState === 'editable' && dialogue.located
    }))
  }
}

export function planDialogueTextEdits(
  snapshot: SceneDialogueSnapshot,
  edits: readonly DialogueTextEdit[]
): DialogueEditPlan {
  validateSceneDialogueSnapshot(snapshot)
  if (!Array.isArray(edits) || edits.length === 0) fail(ScenePreviewErrorCodes.emptyEditSet)
  const seen = new Set<string>()
  for (const edit of edits) {
    if (typeof edit?.dialogueId !== 'string' || edit.dialogueId.trim() === '') {
      fail(ScenePreviewErrorCodes.blankDialogueId)
    }
    if (seen.has(edit.dialogueId)) fail(ScenePreviewErrorCodes.duplicateEditDialogueId)
    seen.add(edit.dialogueId)
  }
  const byId = new Map(snapshot.dialogues.map((dialogue) => [dialogue.dialogueId, dialogue]))
  const changedEdits: DialogueTextEdit[] = []
  const unchangedEdits: DialogueTextEdit[] = []
  for (const edit of edits) {
    const target = byId.get(edit.dialogueId)
    if (!target) fail(ScenePreviewErrorCodes.dialogueTargetMissing)
    if (!target.editable) fail(ScenePreviewErrorCodes.dialogueNotEditable)
    if (typeof edit.text !== 'string') fail(ScenePreviewErrorCodes.invalidDialogueText)
    if (edit.text.trim() === '') fail(ScenePreviewErrorCodes.blankDialogueText)
    const kept = { dialogueId: edit.dialogueId, text: edit.text }
    if (edit.text === target.text) unchangedEdits.push(kept)
    else changedEdits.push(kept)
  }
  return { scene: snapshot.scene, changedEdits, unchangedEdits }
}

function validateSceneDialogueSnapshot(snapshot: SceneDialogueSnapshot): void {
  const projectId = snapshot?.scene?.projectId
  const sceneId = snapshot?.scene?.sceneId
  if (
    typeof projectId !== 'string' ||
    projectId.trim() === '' ||
    typeof sceneId !== 'string' ||
    sceneId.trim() === ''
  ) {
    fail(ScenePreviewErrorCodes.invalidSceneIdentity)
  }
  if (!Array.isArray(snapshot.dialogues)) fail(ScenePreviewErrorCodes.invalidSnapshotEntry)
  const seen = new Set<string>()
  for (const dialogue of snapshot.dialogues) {
    if (typeof dialogue?.dialogueId !== 'string' || dialogue.dialogueId.trim() === '') {
      fail(ScenePreviewErrorCodes.invalidSnapshotEntry)
    }
    if (seen.has(dialogue.dialogueId)) fail(ScenePreviewErrorCodes.duplicateDialogueId)
    seen.add(dialogue.dialogueId)
    if (typeof dialogue.text !== 'string' || typeof dialogue.editable !== 'boolean') {
      fail(ScenePreviewErrorCodes.invalidSnapshotEntry)
    }
  }
}

function fail(code: ScenePreviewErrorCode): never {
  throw new AppException({ code, msg: scenePreviewErrorMessages[code] })
}
