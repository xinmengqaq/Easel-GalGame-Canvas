import type {
  SceneGenerationCandidate,
  SceneGenerationExecution,
  SceneGenerationVersionFacts,
  SceneGenerationCheckpoint,
  SceneGenerationRepairContext
} from './state'
import type { SceneGenerationRequest } from '@main/scenes/generation/request'
import {
  isVersionConflictIssueCode,
  type SceneValidationReport
} from '@main/scenes/generation/state'
import type { SceneGenerationDomain } from '@main/scenes/generation/run/domain'
import { AppException } from '@common/errors/AppException'
import { ErrorCodes } from '@common/errors/ErrorCodes'
import { SceneGenerationVersionConflict } from './errors'
import type {
  ForkSceneGeneration,
  GenerateScene,
  RetrySceneGenerationRepair,
  SceneGenerationReplyInput,
  SceneGenerationScope,
  SceneGenerationThread
} from '@shared/sceneGenerationRequest'
import { isTerminalState } from './query/stateProjection'
/* src/modules/scene-generation/policies/SceneGenerationCandidatePolicy.ts */

export function toDomainRequest(
  execution: SceneGenerationExecution,
  facts: SceneGenerationVersionFacts
): SceneGenerationRequest {
  return {
    scene: { projectId: execution.projectId, sceneId: execution.sceneId },
    assets: execution.inputSnapshot.assets.map((asset) => ({
      assetId: asset.assetId,
      category: asset.category,
      sourceId: asset.sourceId
    })),
    documents: execution.inputSnapshot.documents,
    prompts: execution.inputSnapshot.prompts,
    fieldBindings: execution.inputSnapshot.fieldBindings,
    relations: execution.inputSnapshot.relations,
    confirmedControls: execution.inputSnapshot.confirmedControls,
    maxCorrections: execution.policy.maxCorrections,
    correctionsUsed: execution.budget.correctionsUsed,
    ...facts
  }
}

export function requireAcceptableCandidate(
  execution: SceneGenerationExecution,
  facts: SceneGenerationVersionFacts,
  candidate: SceneGenerationCandidate | undefined,
  domainService: SceneGenerationDomain
): SceneValidationReport {
  const request = toDomainRequest(execution, facts)
  const report = candidate
    ? domainService.validateArtifact(candidate.artifact, request)
    : { issues: [] }
  const judgment = domainService.evaluateResult(report, request)
  if (judgment.status !== 'acceptable') {
    if (judgment.report.issues.some((issue) => isVersionConflictIssueCode(issue.code)))
      throw new SceneGenerationVersionConflict(
        judgment.report.issues[0]?.message ?? '作品版本不允许覆盖'
      )
    throw new AppException({
      code: ErrorCodes.operationConflict,
      msg: judgment.report.issues[0]?.message ?? '候选不符合场景生成规则'
    })
  }
  return judgment.report
}

/* src/modules/scene-generation/policies/SceneGenerationForkBoundary.ts */

/**
 * 分叉来源的当前身份与持久边界。检查点里的执行快照只说明历史，
 * 不能替代当前执行记录、活动操作和线程约束。
 */
export interface SceneGenerationForkBoundary {
  readonly projectId: string
  readonly sceneId: string
  readonly operationId: string
  readonly threadId: string
  readonly branchId: string
  readonly checkpointId: string
  readonly candidateSnapshotId?: string
}

/**
 * 当前执行记录是否仍停在该可复制边界。
 * @returns 不可分叉的安全原因；仍可分叉时为 undefined。
 */
export function forkSourceRecordReason(
  record: SceneGenerationExecution | null | undefined,
  boundary: SceneGenerationForkBoundary
): string | undefined {
  if (!record) return '来源执行记录缺失，不能分叉'
  if (
    record.projectId !== boundary.projectId ||
    record.sceneId !== boundary.sceneId ||
    record.operationId !== boundary.operationId ||
    record.threadId !== boundary.threadId ||
    record.branchId !== boundary.branchId
  )
    return '来源执行记录与历史边界不一致，不能分叉'
  if (boundary.candidateSnapshotId === undefined) return '来源没有可复制的候选修订，不能分叉'
  if (record.checkpointId !== boundary.checkpointId) return '执行记录已不在该历史边界，不能分叉'
  if (record.candidateSnapshotId !== boundary.candidateSnapshotId)
    return '执行记录候选与历史候选不一致，不能分叉'
  if (record.pendingReply !== undefined) return '仍有待执行回复，不能分叉'
  const paused = record.state === 'interrupted' && record.interruptReason === 'paused'
  if (record.state !== 'waiting' && !paused) return '来源当前不在等待审阅或安全暂停，不能分叉'
  return undefined
}

/* src/modules/scene-generation/policies/SceneGenerationIdempotency.ts */

export function operationKey(scope: SceneGenerationScope): string {
  return JSON.stringify([scope.projectId, scope.sceneId, scope.operationId])
}

export function threadKey(scope: SceneGenerationThread): string {
  return JSON.stringify([scope.projectId, scope.sceneId, scope.threadId])
}

export function replyFingerprint(reply: SceneGenerationReplyInput): string {
  return JSON.stringify({
    kind: reply.kind,
    body: 'body' in reply ? reply.body : undefined,
    optionId: 'optionId' in reply ? reply.optionId : undefined,
    answers:
      reply.kind === 'answers'
        ? [...reply.answers]
            .map((answer) => ({
              questionId: answer.questionId,
              optionId: answer.optionId,
              body: answer.body
            }))
            .sort((left, right) =>
              left.questionId < right.questionId ? -1 : left.questionId > right.questionId ? 1 : 0
            )
        : undefined
  })
}

/**
 * 生成、分叉与修复请求的操作指纹。相同语义的请求必须得到相同字符串：
 * 对象字段顺序与省略的默认审阅值不参与差异判定；回答按题目标识排序。
 */
export function generationFingerprint(
  request: GenerateScene | ForkSceneGeneration | RetrySceneGenerationRepair
): string {
  const fork = isForkRequest(request) ? request : undefined
  const generation = isGenerateRequest(request) ? request : undefined
  const selection = generation?.inputs ?? fork?.inputChanges
  return JSON.stringify({
    projectId: request.projectId,
    sceneId: request.sceneId,
    inputs: selection
      ? {
          canvasId: selection.canvasId,
          confirmedControls: selection.confirmedControls
        }
      : undefined,
    threadId: generation?.branch?.threadId ?? fork?.threadId,
    branchId: generation?.branch?.branchId ?? fork?.branchId,
    checkpointId: fork?.checkpointId,
    decisionChanges: fork?.decisionChanges?.map((decision) => ({
      interactionId: decision.interactionId,
      reply: replyFingerprint(decision.reply)
    })),
    repair: 'repair' in request ? request.repair : undefined,
    policy: {
      maxCorrections: request.policy.maxCorrections
    },
    reviewCandidate: 'reviewCandidate' in request ? (request.reviewCandidate ?? false) : false
  })
}

function isForkRequest(
  request: GenerateScene | ForkSceneGeneration | RetrySceneGenerationRepair
): request is ForkSceneGeneration {
  return 'checkpointId' in request && !('repair' in request)
}

function isGenerateRequest(
  request: GenerateScene | ForkSceneGeneration | RetrySceneGenerationRepair
): request is GenerateScene {
  return 'inputs' in request
}

/* src/modules/scene-generation/policies/SceneGenerationRecoveryBoundary.ts */

/**
 * 无检查点恢复与提交后清理的公共准入事实。
 * 应用入口、状态查询和页面动作共用同一判据，避免“投影显示可恢复、后端却拒绝”的分叉。
 */

export function hasRecoverableUnfinishedFacts(execution: SceneGenerationExecution): boolean {
  return (
    typeof execution.fingerprint === 'string' &&
    execution.fingerprint !== '' &&
    typeof execution.source?.projectRoot === 'string' &&
    execution.source.projectRoot !== '' &&
    typeof execution.source.sceneDirectory === 'string' &&
    execution.source.sceneDirectory !== '' &&
    typeof execution.source.entryFile === 'string' &&
    execution.source.entryFile !== '' &&
    typeof execution.inputSnapshot === 'object' &&
    execution.inputSnapshot !== null &&
    typeof execution.baseline === 'object' &&
    execution.baseline !== null
  )
}

/**
 * 无检查点恢复的唯一准入判据。返回用户可读原因，null 表示可以继续。
 * 应用入口直接抛这个原因，状态投影只判断 null，避免两侧逐条复制后分叉。
 */
export function unfinishedRecoveryIssue(execution: SceneGenerationExecution): string | null {
  if (execution.checkpointId !== undefined) return '当前操作已有检查点，请按检查点恢复'
  if (execution.state !== 'pending' && execution.state !== 'running')
    return '只有尚未产生检查点的待运行或运行中操作可以继续'
  if (execution.cancellationRequested === true) return '操作已受理取消，不能继续执行'
  if (execution.requiresCleanup === true) return '当前操作有待清理事实，不能继续执行'
  if (execution.pendingReply !== undefined) return '当前操作有已接受的回复，需按检查点恢复'
  if (execution.interruptReason !== undefined) return '当前中断需要先核对，不能继续生成'
  if (!hasRecoverableUnfinishedFacts(execution)) return '操作记录不完整，不能继续生成'
  return null
}

/** 未产生检查点、无活动代次，且没有暂停/待核对/取消/清理/回复事实的崩溃现场。 */
export function canResumeUnfinishedRecovery(
  execution: SceneGenerationExecution,
  activeGeneration: boolean
): boolean {
  return !activeGeneration && unfinishedRecoveryIssue(execution) === null
}

/**
 * 写入/提交回执不明的显式核对入口。只决定“能否展示/接受核对请求”，
 * 不表示可以继续、取消、删除或归档；核对后是否结算由真实回执另行决定。
 */
export function canVerifyUnknownResult(
  execution: SceneGenerationExecution,
  activeGeneration: boolean
): boolean {
  return (
    !activeGeneration &&
    execution.state === 'interrupted' &&
    (execution.interruptReason === 'writeUnknown' || execution.interruptReason === 'commitUnknown')
  )
}

/** 正式提交成功且登记了任一类清理待处理事实。 */
export function hasCommittedCleanupPending(execution: SceneGenerationExecution): boolean {
  return (
    execution.state === 'succeeded' &&
    (execution.workspaceCleanupPending === true || execution.pauseBoundaryCleanupPending === true)
  )
}

/** 无活动代次且已有可复用的提交结果时才显示/接受清理重试。 */
export function canRetryCommittedCleanup(
  execution: SceneGenerationExecution,
  activeGeneration: boolean
): boolean {
  return (
    !activeGeneration &&
    hasCommittedCleanupPending(execution) &&
    execution.result?.commitId !== undefined
  )
}

/* src/modules/scene-generation/policies/SceneGenerationRepairContextPolicy.ts */

const CONFIRMED_REPLY_LIMIT = 64
const UNRESOLVED_ISSUE_LIMIT = 100
const UNRESOLVED_ISSUE_LENGTH_LIMIT = 500
const MISSING_SOURCE = '修复上下文缺少来源身份，不能继续本次修复'
const SOURCE_MISMATCH = '修复来源身份与上下文不一致，不能继续本次修复'
const INCOMPLETE_CONTEXT = '修复来源上下文不完整，不能继续本次修复'
const CONTEXT_TOO_LARGE = '来源修复上下文过大，已保留原失败记录'

export function buildSceneGenerationRepairContext(
  source: SceneGenerationExecution,
  checkpoint: SceneGenerationCheckpoint,
  instruction: string
): SceneGenerationRepairContext | undefined {
  if (!source.checkpointId || !source.candidateSnapshotId) return undefined
  if (checkpoint.execution.operationId !== source.operationId) return undefined
  if (checkpoint.candidateSnapshotId !== source.candidateSnapshotId) return undefined
  const trimmed = instruction.trim()
  if (trimmed === '') return undefined
  const previous = source.repairContext
  const confirmedReplies = [
    ...(previous?.confirmedReplies ?? []),
    ...source.replies.flatMap((reply) => {
      const body = confirmedBody(reply.reply)
      return body ? [{ kind: reply.reply.kind as 'revise' | 'clarify', body }] : []
    }),
    { kind: 'revise' as const, body: trimmed }
  ]
  const seen = new Set<string>()
  const deduplicated = confirmedReplies.filter((reply) => {
    const key = `${reply.kind}\u0000${reply.body}`
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
  const summary =
    checkpoint.summary !== undefined ? checkpoint.summary.trim() : (previous?.summary ?? '')
  const unresolvedIssues =
    checkpoint.unresolvedIssues !== undefined
      ? [...checkpoint.unresolvedIssues]
      : [...(previous?.unresolvedIssues ?? [])]
  if (
    unresolvedIssues.length > UNRESOLVED_ISSUE_LIMIT ||
    unresolvedIssues.some((issue) => issue.length > UNRESOLVED_ISSUE_LENGTH_LIMIT)
  )
    throw new AppException({ code: ErrorCodes.operationConflict, msg: CONTEXT_TOO_LARGE })
  return {
    sourceOperationId: source.operationId,
    sourceThreadId: source.threadId,
    sourceBranchId: source.branchId,
    sourceCheckpointId: source.checkpointId,
    sourceCandidateSnapshotId: source.candidateSnapshotId,
    candidatePath: `${source.source.sceneDirectory}/${source.source.entryFile}`,
    instruction: trimmed,
    summary,
    unresolvedIssues,
    validationReport: source.artifactValidation ?? previous?.validationReport,
    failureClass: source.failure?.failureClass ?? previous?.failureClass,
    failureReason: source.failure?.reason ?? previous?.failureReason,
    failureMessage: source.failure?.message ?? previous?.failureMessage,
    confirmedReplies: deduplicated.slice(-CONFIRMED_REPLY_LIMIT)
  }
}

export function repairContextIssue(execution: SceneGenerationExecution): string | undefined {
  const context = execution.repairContext
  if (!context) return undefined
  const source = execution.repairSource
  if (!source) return MISSING_SOURCE
  if (
    source.operationId !== context.sourceOperationId ||
    source.threadId !== context.sourceThreadId ||
    source.branchId !== context.sourceBranchId ||
    source.checkpointId !== context.sourceCheckpointId ||
    source.candidateSnapshotId !== context.sourceCandidateSnapshotId
  )
    return SOURCE_MISMATCH
  if (context.instruction.trim() === '' || context.candidatePath.trim() === '') {
    return INCOMPLETE_CONTEXT
  }
  if (
    context.candidatePath !== `${execution.source.sceneDirectory}/${execution.source.entryFile}`
  ) {
    return INCOMPLETE_CONTEXT
  }
  return undefined
}

function confirmedBody(reply: SceneGenerationReplyInput): string | undefined {
  if (reply.kind !== 'revise' && reply.kind !== 'clarify') return undefined
  const body = reply.body.trim()
  return body === '' ? undefined : body
}

/* src/modules/scene-generation/policies/SceneGenerationStartConflict.ts */

export const SCENE_GENERATION_START_CONFLICT_MESSAGE = '当前场景已有进行中的生成，先完成或结束它'

export function isActiveGenerationExecution(
  execution: Pick<SceneGenerationExecution, 'mode' | 'state'>
): boolean {
  return execution.mode === 'generate' && !isTerminalState(execution.state)
}

export function requireNoActiveGeneration(executions: readonly SceneGenerationExecution[]): void {
  if (executions.some(isActiveGenerationExecution))
    throw new AppException({
      code: ErrorCodes.operationConflict,
      msg: SCENE_GENERATION_START_CONFLICT_MESSAGE
    })
}
