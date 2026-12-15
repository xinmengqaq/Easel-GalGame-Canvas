import type { SceneGenerationExecution } from '@main/scenes/generation/state'
import type {
  SceneGenerationHistoryBoundary,
  SceneGenerationHistorySummary
} from '@shared/sceneGenerationRender'
import { renderStage, renderStageMessage } from './renderStage'
import { toOperation } from './viewMapping'
export function historyBoundary(
  execution: SceneGenerationExecution
): SceneGenerationHistoryBoundary | undefined {
  if (execution.state === 'succeeded') return 'committed'
  if (
    execution.state === 'failed' ||
    execution.interruptReason === 'commitUnknown' ||
    execution.interruptReason === 'writeUnknown'
  )
    return 'failed'
  if (execution.state === 'cancelled') return 'cancelled'
  if (execution.interruptReason === 'paused') return 'paused'
  if (execution.interruptReason === 'candidateConflict') return 'failed'
  if (execution.state === 'waiting' && execution.interaction?.kind === 'decision') {
    return 'waitingDecision'
  }
  if (execution.state === 'waiting') return 'waitingReview'
  if (execution.candidateSnapshotId) return 'candidateCreated'
  if (execution.state === 'pending' || execution.state === 'running') return 'started'
  return undefined
}

export function toHistorySummary(
  execution: SceneGenerationExecution,
  createdAt: string,
  checkpointId = execution.checkpointId
): SceneGenerationHistorySummary | undefined {
  const boundary = historyBoundary(execution)
  if (!boundary || !checkpointId) return undefined
  const stage = renderStage(execution)
  return {
    ...toOperation(execution),
    checkpointId,
    boundary,
    stage,
    // 题组等待没有候选，不能沿用等待审阅的“候选已就绪”文案。
    message:
      boundary === 'waitingDecision'
        ? '等待你确认创作问题'
        : renderStageMessage(stage, execution.interruptReason),
    createdAt,
    candidateSnapshotId: execution.candidateSnapshotId,
    commitId: execution.result?.commitId,
    // 只在真实失败终态补原因；待核对中断保留固定核对文案，不把底层原因当失败原因。
    ...(boundary === 'failed' && execution.state === 'failed' && execution.failure?.reason
      ? { failureReason: execution.failure.reason }
      : {})
  }
}
