import { ErrorCodes } from '@common/errors/ErrorCodes'
import type { SceneGenerationExecution } from '@main/scenes/generation/state'
import type { SceneGenerationRenderStatus } from '@shared/sceneGenerationRender'
import { safeDisplayText } from './renderSummary'
import { INTERRUPT_MESSAGE, STAGE_MESSAGE, renderStage, renderStageMessage } from './renderStage'
type SceneGenerationFailureReason = NonNullable<
  NonNullable<SceneGenerationExecution['failure']>['reason']
>

const FAILURE_REASON_MESSAGE: Record<SceneGenerationFailureReason, string> = {
  noInformationGain: '重复读取没有获得新内容，本次生成已停止',
  missingCandidateWrite: '收到完成提示后仍未写出候选，本次生成已停止',
  outputTruncated: '模型输出达到长度上限，本次生成未完成',
  missingStructuredResult: '模型没有提交结构化结果，本次生成未完成',
  structuredOutput: '模型输出不符合约定，本次生成未完成',
  modelFailure: '模型调用失败，本次生成未完成',
  modelRejected: '模型拒绝了本次请求，请核对连接设置',
  modelAccess: '模型鉴权失败，请检查连接设置',
  contextOverflow: '输入超出模型可处理范围，本次生成未完成',
  correctionsExhausted: '自动修正次数已用尽，请审阅候选后手动修改'
}

const SAFE_FAILURE_MESSAGE: Record<string, true> = {
  ...Object.fromEntries(Object.values(FAILURE_REASON_MESSAGE).map((message) => [message, true])),
  ...Object.fromEntries(Object.values(STAGE_MESSAGE).map((message) => [message, true])),
  ...Object.fromEntries(Object.values(INTERRUPT_MESSAGE).map((message) => [message, true])),
  '模型连接中断，本次生成未完成。': true,
  提交结果待核对: true
}

function safeFailureMessage(execution: SceneGenerationExecution): string | undefined {
  const failure = execution.failure
  if (!failure) return undefined
  const fixed = failure.reason ? FAILURE_REASON_MESSAGE[failure.reason] : undefined
  if (fixed) return fixed
  const persisted = safeDisplayText(failure.message)
  if (Object.hasOwn(SAFE_FAILURE_MESSAGE, persisted)) return persisted
  return renderStageMessage(renderStage(execution))
}

export function safeRenderFailure(
  execution: SceneGenerationExecution
): NonNullable<SceneGenerationRenderStatus['failure']> | undefined {
  const failure = execution.failure
  const reference = failure?.diagnosticRef
  const failureClass = failure?.failureClass
  const nextActions = failure?.nextActions
  const safeFacts = {
    ...(failureClass ? { failureClass } : {}),
    ...(nextActions && nextActions.length > 0 ? { nextActions: [...nextActions] } : {})
  }
  if (execution.interruptReason === 'commitUnknown') {
    return {
      code: ErrorCodes.operationConflict,
      message: INTERRUPT_MESSAGE.commitUnknown,
      ...(failure?.reason ? { reason: failure.reason } : {}),
      ...(reference ? { reference } : {}),
      unverified: true,
      ...safeFacts
    }
  }
  if (execution.interruptReason === 'writeUnknown') {
    return {
      code: ErrorCodes.operationConflict,
      message: INTERRUPT_MESSAGE.writeUnknown,
      ...(failure?.reason ? { reason: failure.reason } : {}),
      ...(reference ? { reference } : {}),
      unverified: true,
      ...safeFacts
    }
  }
  if (execution.interruptReason === 'candidateConflict') {
    return {
      code: ErrorCodes.operationConflict,
      message: INTERRUPT_MESSAGE.candidateConflict,
      ...(failure?.reason ? { reason: failure.reason } : {}),
      ...(reference ? { reference } : {}),
      unverified: false,
      ...safeFacts
    }
  }
  if (execution.interruptReason === 'readInterrupted') {
    return {
      code: ErrorCodes.operationConflict,
      message: INTERRUPT_MESSAGE.readInterrupted,
      ...(reference ? { reference } : {}),
      unverified: false,
      ...safeFacts
    }
  }
  if (!failure) return undefined
  return {
    code: failure.code,
    message: safeFailureMessage(execution) ?? renderStageMessage(renderStage(execution)),
    ...(failure.reason ? { reason: failure.reason } : {}),
    ...(reference ? { reference } : {}),
    unverified: false,
    ...(failure.candidateSnapshotId ? { candidateSnapshotId: failure.candidateSnapshotId } : {}),
    ...(failure.previewAuthorization ? { previewAuthorization: failure.previewAuthorization } : {}),
    ...safeFacts
  }
}
