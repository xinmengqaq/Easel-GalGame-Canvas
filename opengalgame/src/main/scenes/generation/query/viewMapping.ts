import type { SceneGenerationExecution } from '@main/scenes/generation/state'
import type { ReplySceneGenerationInteraction } from '@shared/sceneGenerationRequest'
import type {
  SceneGenerationCheckpointView,
  SceneGenerationOperation,
  SceneGenerationReplyReceipt,
  SceneGenerationStatus
} from '@shared/sceneGenerationView'
import { publicFailureOf } from '@main/scenes/generation/failure'
import { isTerminalState, phaseOf } from './stateProjection'
export function toOperation(execution: SceneGenerationOperation): SceneGenerationOperation {
  return {
    projectId: execution.projectId,
    sceneId: execution.sceneId,
    operationId: execution.operationId,
    threadId: execution.threadId,
    branchId: execution.branchId
  }
}

export function toStatus(
  execution: SceneGenerationExecution,
  running: boolean
): SceneGenerationStatus {
  return structuredClone({
    ...toOperation(execution),
    state: execution.state,
    phase: phaseOf(execution.state, execution.step),
    attempt: execution.attempt,
    sequence: execution.sequence,
    canResume:
      !running &&
      !isTerminal(execution) &&
      execution.state !== 'waiting' &&
      execution.state !== 'cancelling' &&
      execution.cancellationRequested !== true &&
      execution.requiresCleanup !== true &&
      execution.interruptReason !== 'writeUnknown' &&
      execution.interruptReason !== 'commitUnknown' &&
      execution.interruptReason !== 'candidateConflict',
    interaction: execution.state === 'running' ? undefined : execution.interaction,
    result: execution.result,
    failure: execution.failure
      ? publicFailureOf(
          {
            ...execution.failure,
            ...(execution.candidateSnapshotId
              ? { candidateSnapshotId: execution.candidateSnapshotId }
              : {}),
            ...((execution.state === 'failed' || execution.state === 'cancelled') &&
            execution.candidateSnapshotId
              ? {
                  previewAuthorization:
                    execution.artifactValidation?.issues.length === 0 ? 'readOnly' : 'unavailable'
                }
              : {})
          },
          execution.interruptReason === 'commitUnknown' ||
            execution.interruptReason === 'writeUnknown'
        )
      : undefined,
    rollbackCommitId: execution.rollbackCommitId,
    checkpointId: execution.checkpointId,
    candidateSnapshotId: execution.candidateSnapshotId
  })
}

export function toReplyReceipt(
  execution: SceneGenerationExecution,
  reply: ReplySceneGenerationInteraction
): SceneGenerationReplyReceipt {
  return {
    ...toOperation(execution),
    interactionId: reply.interactionId,
    replyId: reply.replyId,
    accepted: true
  }
}

export function toCheckpoint(view: SceneGenerationCheckpointView): SceneGenerationCheckpointView {
  return structuredClone({
    ...toOperation(view),
    checkpointId: view.checkpointId,
    phase: view.phase,
    summary: view.summary,
    decisions: view.decisions,
    differences: view.differences,
    preview: view.preview,
    canView: view.canView,
    canContinue: view.canContinue,
    canFork: view.canFork,
    ...(view.canReply === undefined ? {} : { canReply: view.canReply }),
    reason: view.reason
  })
}

export function isTerminal(execution: SceneGenerationExecution): boolean {
  return isTerminalState(execution.state)
}
