import type {
  SceneGenerationExecution,
  SceneGenerationInterruptReason
} from '@main/scenes/generation/state'
import type { SceneGenerationRenderStage } from '@shared/sceneGenerationRender'
import { renderStageOf } from './stateProjection'
export const STAGE_MESSAGE: Record<SceneGenerationRenderStage, string> = {
  readingInput: '正在读取已保存编排与输入',
  generating: 'AI 正在生成候选脚本',
  validating: '正在校验候选脚本或按校验结果修正',
  waitingReview: '候选已就绪，等待你的决定',
  committing: '正在提交作品',
  completed: '作品已提交',
  failed: '本次生成未完成',
  cancelled: '本次生成已取消',
  paused: '已暂停，可继续'
}

export const INTERRUPT_MESSAGE: Record<SceneGenerationInterruptReason, string> = {
  paused: '已暂停，可继续',
  candidateConflict: '候选或基线冲突，需要重新核对',
  commitUnknown: '提交结果待核对',
  writeUnknown: '候选写入结果待核对',
  readInterrupted: '候选已保存，正在重新读取；继续不会重新调用模型'
}

export function renderStage(execution: SceneGenerationExecution): SceneGenerationRenderStage {
  return renderStageOf(execution.state, execution.step, execution.interruptReason)
}

export function renderStageMessage(
  stage: SceneGenerationRenderStage,
  interruptReason?: SceneGenerationInterruptReason,
  activity?: SceneGenerationExecution['live']
): string {
  if (
    interruptReason === 'candidateConflict' ||
    interruptReason === 'commitUnknown' ||
    interruptReason === 'writeUnknown' ||
    interruptReason === 'readInterrupted'
  ) {
    return INTERRUPT_MESSAGE[interruptReason]
  }
  if (activity?.activity === 'waitingModel' && stage === 'generating') {
    return '等待模型响应（连接较慢时可继续等待或取消）'
  }
  return STAGE_MESSAGE[stage]
}

/** 状态阶段文案：写前题组没有候选，不能显示“候选已就绪”。 */
export function statusStageMessage(
  execution: SceneGenerationExecution,
  stage: SceneGenerationRenderStage
): string {
  if (
    execution.state === 'succeeded' &&
    (execution.workspaceCleanupPending === true || execution.pauseBoundaryCleanupPending === true)
  )
    return '作品已提交，清理待重试'
  if (execution.cancellationRequested === true && execution.state === 'interrupted')
    return '取消尚未完成清理，请重新结束本次生成'
  if (execution.state === 'waiting' && execution.interaction?.kind === 'decision')
    return '等待你确认创作问题'
  return renderStageMessage(stage, execution.interruptReason, execution.live)
}
