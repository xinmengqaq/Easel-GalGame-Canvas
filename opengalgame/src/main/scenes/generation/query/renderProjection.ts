import { INTERRUPT_MESSAGE, STAGE_MESSAGE, renderStage, statusStageMessage } from './renderStage'
import {
  canRequestSceneGenerationPause,
  canResumeInterruptedSceneGeneration,
  canResumePausedSceneGeneration
} from '../interaction/replyRules'
import type { SceneGenerationExecution } from '@main/scenes/generation/state'
import type { SceneGenerationInteraction } from '@shared/sceneGenerationView'
import type { SceneGenerationWorkflowCapabilities } from '@main/scenes/generation/contracts'
import {
  canResumeUnfinishedRecovery,
  canRetryCommittedCleanup,
  canVerifyUnknownResult,
  hasCommittedCleanupPending,
  isActiveGenerationExecution
} from '@main/scenes/generation/policies'
import { toOperation } from './viewMapping'
import { inputSummary, safeDisplayText } from './renderSummary'
import { safeRenderFailure } from './renderFailure'
import type {
  SceneGenerationRecentProgress,
  SceneGenerationRenderInteraction,
  SceneGenerationRenderProgressEvent,
  SceneGenerationRenderStatus,
  SceneGenerationTimelineEntry,
  SceneGenerationTokenUsage
} from '@shared/sceneGenerationRender'
export function renderUsage(execution: SceneGenerationExecution): SceneGenerationTokenUsage {
  return {
    inputTokens: execution.budget.inputTokens ?? 0,
    outputTokens: execution.budget.outputTokens ?? 0,
    totalTokens: execution.budget.totalTokens ?? 0,
    tokenLimit: execution.budget.tokenLimit ?? null,
    modelCalls: execution.budget.modelCallsUsed,
    toolCalls: execution.budget.toolCallsUsed
  }
}

const LIVE_TOOLS: Record<string, true> = {
  listDirectory: true,
  readTextRange: true,
  writeText: true,
  replaceText: true
}

export function renderActivity(
  execution: SceneGenerationExecution
): SceneGenerationRenderStatus['activity'] {
  if (
    execution.state === 'succeeded' ||
    execution.state === 'failed' ||
    execution.state === 'cancelled' ||
    !execution.live
  ) {
    return undefined
  }
  const lastToolName =
    execution.live.lastToolName && LIVE_TOOLS[execution.live.lastToolName]
      ? execution.live.lastToolName
      : undefined
  return {
    kind: execution.live.activity,
    lastActivityAt: execution.live.lastActivityAt,
    ...(lastToolName ? { lastToolName } : {}),
    ...(execution.live.noNewInformationStreak === undefined
      ? {}
      : { noNewInformationStreak: execution.live.noNewInformationStreak })
  }
}

export function renderInteraction(
  interaction: SceneGenerationInteraction
): SceneGenerationRenderInteraction {
  const questions =
    interaction.kind === 'decision'
      ? interaction.questions?.map((question) => ({
          questionId: question.questionId,
          prompt: safeDisplayText(question.prompt, 500),
          ...(question.detail ? { detail: safeDisplayText(question.detail) } : {}),
          options: question.options.map((option) => ({
            id: option.id,
            label: safeDisplayText(option.label, 200),
            description: safeDisplayText(option.description)
          }))
        }))
      : undefined
  return {
    interactionId: interaction.interactionId,
    checkpointId: interaction.checkpointId,
    kind: interaction.kind,
    question: interaction.question ? safeDisplayText(interaction.question, 500) : undefined,
    detail: interaction.detail ? safeDisplayText(interaction.detail) : undefined,
    message: safeDisplayText(interaction.message, 500),
    options:
      interaction.kind === 'decision' && !questions
        ? interaction.options.map((option) => ({
            id: option.id,
            label: safeDisplayText(option.label, 200),
            description: safeDisplayText(option.description)
          }))
        : [],
    ...(questions?.length ? { questions } : {}),
    allowedReplies: [...interaction.allowedReplies],
    candidateSnapshotId: interaction.candidateSnapshotId
  }
}

export function renderUserMessages(
  execution: SceneGenerationExecution
): SceneGenerationRenderStatus['userMessages'] {
  const instruction =
    execution.repairContext === undefined
      ? undefined
      : safeDisplayText(execution.repairContext.instruction)
  if (!instruction) {
    const messages = execution.replies.flatMap((reply, index) => {
      if (reply.reply.kind !== 'revise' && reply.reply.kind !== 'clarify') return []
      const body = safeDisplayText(reply.reply.body)
      if (!body) return []
      return [{ kind: reply.reply.kind, body, round: index + 1 }]
    })
    return messages.length > 0 ? messages : undefined
  }
  const later = execution.replies.flatMap((reply) => {
    if (reply.reply.kind !== 'revise' && reply.reply.kind !== 'clarify') return []
    const body = safeDisplayText(reply.reply.body)
    if (!body || (reply.reply.kind === 'revise' && body === instruction)) return []
    return [{ kind: reply.reply.kind, body }]
  })
  const messages = [{ kind: 'revise' as const, body: instruction }, ...later.slice(-63)].map(
    (message, index) => ({ ...message, round: index + 1 })
  )
  return messages
}

export function renderAnsweredQuestions(
  execution: SceneGenerationExecution
): SceneGenerationRenderStatus['answeredQuestions'] {
  const answered = execution.replies.flatMap((reply) => reply.selections ?? [])
  if (answered.length === 0) return undefined
  return answered.map((answer) => ({
    questionId: answer.questionId,
    prompt: safeDisplayText(answer.prompt, 500),
    optionId: answer.optionId,
    label: safeDisplayText(answer.label, 200),
    description: safeDisplayText(answer.description),
    ...(answer.body ? { body: safeDisplayText(answer.body) } : {})
  }))
}

const KNOWN_ISSUE_MESSAGE: Record<string, string> = {
  'missing-entry': '场景入口不存在，不能作为单场景成品',
  'unknown-command': '候选含有当前解析器不能识别的命令',
  'unsupported-dialogue': '生成对白必须使用显式 say，旁白必须使用 -clear',
  'invalid-argument': '候选含有当前解析器不能识别的参数',
  'scene-jump': '候选含有不允许的场景跳转',
  'option-edge': '候选含有不允许的选项',
  condition: '候选含有不允许的条件',
  'unauthorized-asset': '候选引用了本次未提供的素材',
  'missing-asset': '候选引用的素材不存在',
  'external-asset': '候选引用了工程外素材',
  'invalid-path': '候选素材引用越出工程根',
  'purpose-mismatch': '素材类别与引用方式不一致',
  'identity-mismatch': '候选场景与生成目标不是同一个场景',
  'implicit-speaker': '对白姓名不明确，不能进入候选预览',
  'automatic-effect-before-end': '音效会在玩家听到前被清除',
  'missing-background': '连续对白缺少已建立的背景，不能进入候选预览',
  'missing-character': '连续对白缺少已建立的角色，不能进入候选预览',
  'scene-locked': '目标场景已锁定，不能覆盖',
  'lock-unknown': '目标场景锁定状态不明，不能覆盖',
  'baseline-changed': '目标场景基线已变化，不能覆盖',
  'baseline-unknown': '目标场景基线不明，不能覆盖'
}

export function safeSceneValidationIssueMessage(code: string): string | undefined {
  return KNOWN_ISSUE_MESSAGE[code]
}
function renderKnownIssues(
  execution: SceneGenerationExecution
): NonNullable<SceneGenerationRenderStatus['knownIssues']> {
  return (execution.artifactValidation?.issues ?? []).flatMap((issue) => {
    const message = KNOWN_ISSUE_MESSAGE[issue.code]
    if (!message) return []
    return [
      {
        code: issue.code,
        message,
        ...(issue.sequence === undefined ? {} : { sequence: issue.sequence }),
        correctable: issue.correctable,
        requiresHumanDecision: issue.requiresHumanDecision,
        ...(issue.reference === undefined ? {} : { reference: issue.reference }),
        ...(issue.line === undefined ? {} : { line: issue.line }),
        ...(issue.nearestReference === undefined
          ? {}
          : { nearestReference: issue.nearestReference }),
        ...(issue.nearestAssetName === undefined
          ? {}
          : { nearestAssetName: issue.nearestAssetName })
      }
    ]
  })
}

const RECENT_PROGRESS_LIMIT = 6

const WAITING_MODEL_MESSAGE = '等待模型响应（连接较慢时可继续等待或取消）'

const SAFE_PROGRESS_MESSAGE: Record<string, true> = {
  ...Object.fromEntries(Object.values(STAGE_MESSAGE).map((message) => [message, true])),
  ...Object.fromEntries(Object.values(INTERRUPT_MESSAGE).map((message) => [message, true])),
  [WAITING_MODEL_MESSAGE]: true
}

function safeProgressTime(value: string): string | undefined {
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString()
}

export function recentProgress(
  execution: SceneGenerationExecution
): readonly SceneGenerationRecentProgress[] | undefined {
  const timeline = (execution.timeline ?? []).flatMap((entry) => {
    const createdAt = safeProgressTime(entry.createdAt)
    if (!createdAt || !Object.hasOwn(SAFE_PROGRESS_MESSAGE, entry.message)) return []
    return [{ sequence: entry.sequence, createdAt, stage: entry.stage, message: entry.message }]
  })
  return timeline.length === 0 ? undefined : timeline.slice(-RECENT_PROGRESS_LIMIT)
}

function previewAuthorizationOf(
  execution: SceneGenerationExecution,
  previewAvailable: boolean
): NonNullable<SceneGenerationRenderStatus['previewAuthorization']> | undefined {
  const readOnlyTerminal =
    execution.state === 'failed' ||
    execution.state === 'cancelled' ||
    (execution.state === 'interrupted' && renderStage(execution) !== 'paused')
  if (!readOnlyTerminal) return undefined
  return previewAvailable ? 'readOnly' : 'unavailable'
}

/**
 * 渲染状态只保留稳定身份、数量摘要、累计 Token、固定文案和安全校验问题。
 * `previewAvailable` 表示候选已发布且生成校验没有阻断问题；只有真实问题列表为空
 * 才算通过，不用展示过滤后的子集冒充通过。
 */
export function toRenderStatus(
  execution: SceneGenerationExecution,
  checkpointCanContinue = false,
  capabilities: Pick<SceneGenerationWorkflowCapabilities, 'resume' | 'pause'> = {
    resume: true,
    pause: true
  },
  activeGeneration = false
): SceneGenerationRenderStatus {
  const stage = renderStage(execution)
  const terminal =
    execution.state === 'succeeded' ||
    execution.state === 'failed' ||
    execution.state === 'cancelled'
  const checkpoint = execution.checkpointId
    ? {
        checkpointId: execution.checkpointId,
        operationId: execution.operationId,
        threadId: execution.threadId,
        branchId: execution.branchId,
        canContinue: checkpointCanContinue,
        candidateSnapshotId: execution.candidateSnapshotId
      }
    : undefined
  const answeredQuestions = renderAnsweredQuestions(execution)
  const userMessages = renderUserMessages(execution)
  const knownIssues = renderKnownIssues(execution)
  const activity = renderActivity(execution)
  const recent = recentProgress(execution)
  const previewAvailable =
    execution.candidateSnapshotId !== undefined &&
    execution.artifactValidation !== undefined &&
    execution.artifactValidation.issues.length === 0
  const previewAuthorization = previewAuthorizationOf(execution, previewAvailable)
  // 终态取消已经完成清理，不能继续把历史取消标志当成待处理原因。
  const cancellationPending = execution.cancellationRequested === true && !terminal
  const cleanupPending = hasCommittedCleanupPending(execution)
  const canResumeUnfinished = canResumeUnfinishedRecovery(execution, activeGeneration)
  const canVerifyResult = canVerifyUnknownResult(execution, activeGeneration)
  // 与 StartSceneGeneration 的场景级预检共用同一判定，界面不再自行猜测列表含义。
  const blocksNewGeneration = isActiveGenerationExecution(execution)
  return {
    ...toOperation(execution),
    ...(execution.checkpointId ? { checkpointId: execution.checkpointId } : {}),
    state: execution.state,
    stage,
    stageMessage: statusStageMessage(execution, stage),
    attempt: execution.attempt,
    sequence: execution.sequence,
    ...(execution.updatedAt ? { updatedAt: execution.updatedAt } : {}),
    canPause: capabilities.pause && canRequestSceneGenerationPause(execution),
    // 取消已受理后的记录不能再充当可续跑暂停；提交中也不能再声称可以取消。
    canResume:
      capabilities.resume &&
      !cancellationPending &&
      execution.state !== 'cancelling' &&
      (canResumePausedSceneGeneration(execution, checkpoint) ||
        canResumeInterruptedSceneGeneration(execution, checkpoint)),
    // 写入/提交回执不明的现场禁止普通取消；保持待核对，由证据核对路径结算。
    canCancel:
      !terminal &&
      execution.state !== 'committing' &&
      execution.interruptReason !== 'writeUnknown' &&
      execution.interruptReason !== 'commitUnknown',
    ...(canResumeUnfinished ? { canResumeUnfinished } : {}),
    ...(canVerifyResult ? { canVerifyResult } : {}),
    ...(blocksNewGeneration ? { blocksNewGeneration } : {}),
    ...(cleanupPending
      ? {
          cleanupPending,
          canRetryCleanup: canRetryCommittedCleanup(execution, activeGeneration)
        }
      : {}),
    resumeReason: cancellationPending
      ? '取消尚未完成清理，请重新结束本次生成；不能继续原任务。'
      : capabilities.resume
        ? execution.resumeReason
        : (execution.resumeReason ?? '当前构建尚未启用继续执行'),
    inputSummary: inputSummary(execution),
    usage: renderUsage(execution),
    ...(activity ? { activity } : {}),
    ...(recent ? { recentProgress: recent } : {}),
    interaction:
      execution.state === 'running'
        ? undefined
        : execution.interaction
          ? renderInteraction(execution.interaction)
          : undefined,
    ...(answeredQuestions ? { answeredQuestions } : {}),
    ...(userMessages ? { userMessages } : {}),
    ...(execution.mode ? { mode: execution.mode } : {}),
    ...(execution.repairSource ? { repairSource: { ...execution.repairSource } } : {}),
    candidateSnapshotId: execution.candidateSnapshotId,
    ...(previewAuthorization ? { previewAuthorization } : {}),
    ...(knownIssues.length > 0 ? { knownIssues } : {}),
    previewAvailable,
    result: execution.result ? { commitId: execution.result.commitId } : undefined,
    failure: safeRenderFailure(execution)
  }
}

export function toRenderProgressEvent(
  execution: SceneGenerationExecution,
  checkpointCanContinue = false,
  capabilities: Pick<SceneGenerationWorkflowCapabilities, 'resume' | 'pause'> = {
    resume: true,
    pause: true
  }
): SceneGenerationRenderProgressEvent {
  // 进度事件只属于正在执行代次；不能把本次运行暴露成可再次恢复的崩溃现场。
  const status = toRenderStatus(execution, checkpointCanContinue, capabilities, true)
  return { ...status, message: status.stageMessage }
}

export function toTimeline(
  execution: SceneGenerationExecution
): readonly SceneGenerationTimelineEntry[] {
  return (execution.timeline ?? []).map((entry) => ({ ...entry }))
}
