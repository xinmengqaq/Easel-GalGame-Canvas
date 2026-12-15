import type { SceneGenerationExecution } from '@main/scenes/generation/state'
import { toOperation } from '@main/scenes/generation/query/viewMapping'
import { AppException } from '@common/errors/AppException'
import { ErrorCodes } from '@common/errors/ErrorCodes'
export { safeFailureWithDiagnosticRef as safeFailure } from '@main/scenes/generation/failureFacts'
export { requireAcceptableCandidate as requireAcceptable } from '@main/scenes/generation/policies'

export function completedExecution(
  execution: SceneGenerationExecution,
  commitId: string
): SceneGenerationExecution {
  if (!execution.preview)
    throw new AppException({
      code: ErrorCodes.internalError,
      msg: '作品已经提交，但结果定位记录不完整'
    })
  return {
    ...execution,
    state: 'succeeded',
    step: undefined,
    live: undefined,
    interaction: undefined,
    pendingReply: undefined,
    failure: undefined,
    // 成功提交后不再保留任何暂停意图或中断原因。
    pauseRequested: false,
    interruptReason: undefined,
    result: { ...toOperation(execution), commitId, preview: execution.preview }
  }
}
