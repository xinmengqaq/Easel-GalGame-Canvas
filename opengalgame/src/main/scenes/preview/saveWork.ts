import type {
  DialogueTextEdit,
  PreviewErrorCode,
  SaveDialogueChangesInput,
  SaveDialogueChangesResult
} from '@shared/scene-preview'

import { previewError, previewFailure, requireRequestId, requireSceneIdentity } from './errors'
import type { DialogueEditPlan } from './savePlan'
import type { PreparedDialogueRevision } from './revision'
import { sameBasis, type ActivePreviewSession } from './session'
import type { ScenePreviewSourceFact } from './source'

export type SaveWork = {
  readonly projectId: string
  readonly sceneId: string
  readonly requestId: string
  readonly baseDigest: string
  readonly editsSnapshot: string
  readonly edits: readonly DialogueTextEdit[]
  readonly currentDialogueId?: string
  readonly draftRevisions?: ReadonlyMap<string, number>
}

export const SAVE_REFUSAL_CODES: readonly PreviewErrorCode[] = [
  'contentLocked',
  'dialogueObjectInvalid',
  'contentBasisChanged',
  'sessionClosed'
]

export function closedSaveWork(
  identity: { projectId: string; sceneId: string },
  request: SaveDialogueChangesInput
): SaveWork {
  requireSceneIdentity(identity.projectId, identity.sceneId)
  requireRequestId(request.requestId)
  if (!Array.isArray(request.edits) || request.edits.length === 0) {
    throw previewFailure('invalidRequest')
  }
  return {
    projectId: identity.projectId,
    sceneId: identity.sceneId,
    requestId: request.requestId,
    baseDigest: request.baseContentBasis.digest,
    editsSnapshot: previewSaveEditsSnapshot(request.edits),
    edits: request.edits.map((edit) => ({ dialogueId: edit.dialogueId, text: edit.text }))
  }
}

export function saveWork(session: ActivePreviewSession, request: SaveDialogueChangesInput): SaveWork {
  requireRequestId(request.requestId)
  if (!Array.isArray(request.edits) || request.edits.length === 0) {
    throw previewFailure('invalidRequest')
  }
  return {
    projectId: session.source.location.projectId,
    sceneId: session.source.location.sceneId,
    requestId: request.requestId,
    baseDigest: request.baseContentBasis.digest,
    editsSnapshot: previewSaveEditsSnapshot(request.edits),
    edits: request.edits.map((edit) => ({ dialogueId: edit.dialogueId, text: edit.text })),
    currentDialogueId: session.currentDialogueId,
    draftRevisions: new Map(
      [...session.unsavedEdits].map(([id, draft]) => [id, draft.editRevision])
    )
  }
}

export function rejected(code: PreviewErrorCode): SaveDialogueChangesResult {
  return { status: 'rejected', failure: previewError(code) }
}

export function saveVerified(
  before: ScenePreviewSourceFact,
  verified: ScenePreviewSourceFact | undefined,
  committed: Extract<SaveDialogueChangesResult, { status: 'saved' }>,
  persisted: SaveDialogueChangesResult | undefined,
  plan: DialogueEditPlan,
  revision: PreparedDialogueRevision
): verified is ScenePreviewSourceFact {
  if (!verified || !persisted || persisted.status !== 'saved') return false
  if (!sameBasis(persisted.contentBasis, committed.contentBasis)) return false
  if (!sameBasis(verified.contentBasis, committed.contentBasis)) return false
  if (verified.contentBasis.digest !== verified.snapshot.digest) return false
  if (before.dialogues.length !== verified.dialogues.length) return false
  const mapped = before.dialogues.every((dialogue, index) => {
    const current = verified.dialogues[index]
    if (!current || current.dialogueId !== dialogue.dialogueId) return false
    const changed = plan.changedEdits.find((edit) => edit.dialogueId === dialogue.dialogueId)
    return current.text === (changed?.text ?? dialogue.text)
  })
  if (!mapped) return false
  const written = verified.snapshot.files.find(
    (file) => file.relativePath === revision.relativePath
  )
  return written?.digest === revision.digest
}

export function pendingResult(work: SaveWork): SaveDialogueChangesResult {
  return {
    status: 'pendingVerification',
    request: {
      projectId: work.projectId,
      sceneId: work.sceneId,
      requestId: work.requestId
    },
    failure: previewError('saveOutcomeUnknown')
  }
}

export function previewSaveEditsSnapshot(edits: readonly DialogueTextEdit[]): string {
  return JSON.stringify(edits.map((edit) => ({ dialogueId: edit.dialogueId, text: edit.text })))
}
