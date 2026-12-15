import type { SceneGenerationScope } from '@shared/sceneGenerationRequest'
import type {
  SceneGenerationExecution,
  SceneGenerationPublishedCandidate,
  SceneGenerationWorkflowProgress
} from '@main/scenes/generation/state'
import type { SceneGenerationDependencies } from './contracts'
import { AppException } from '@common/errors/AppException'
import { ErrorCodes } from '@common/errors/ErrorCodes'
import { operationKey } from '@main/scenes/generation/policies'
import { renderStage, renderStageMessage } from '@main/scenes/generation/query/renderStage'
import type {
  SceneGenerationRenderProgressEvent,
  SceneGenerationTimelineEntry
} from '@shared/sceneGenerationRender'
/**
 * 已受理取消只能向终态或待核对结算，不能被旧运行的迟到进度改回活动/等待，
 * 也不能重新写入交互或待执行回复。取消清理本身仍可写 cancelled/interrupted。
 */
export function revokesAcceptedCancellation(
  execution: SceneGenerationExecution,
  patch: Partial<SceneGenerationExecution>
): boolean {
  if (execution.state !== 'cancelling' && execution.cancellationRequested !== true) return false
  const resumes =
    patch.state === 'pending' ||
    patch.state === 'running' ||
    patch.state === 'waiting' ||
    patch.state === 'committing' ||
    (patch.state === 'interrupted' && patch.interruptReason === 'paused')
  return resumes || patch.interaction !== undefined || patch.pendingReply !== undefined
}

/**
 * 只有同时带检查点、候选修订和“无问题”校验结论的进度才登记为已发布候选。
 * 旧修订保留在列表中，供按原检查点只读预览；不根据任意 Git 对象补造。
 */
export function publishCandidateRecord(
  previous: readonly SceneGenerationPublishedCandidate[] | undefined,
  progress: SceneGenerationWorkflowProgress
): readonly SceneGenerationPublishedCandidate[] | undefined {
  const report = progress.artifactValidation
  if (
    !report ||
    report.issues.length > 0 ||
    progress.candidateSnapshotId === undefined ||
    progress.checkpointId === undefined
  )
    return undefined
  const entry: SceneGenerationPublishedCandidate = {
    candidateSnapshotId: progress.candidateSnapshotId,
    checkpointId: progress.checkpointId,
    artifactValidation: report
  }
  const records = previous ?? []
  const index = records.findIndex(
    (record) => record.candidateSnapshotId === entry.candidateSnapshotId
  )
  if (index < 0) return [...records, entry]
  const current = records[index]
  if (
    current.checkpointId === entry.checkpointId &&
    JSON.stringify(current.artifactValidation) === JSON.stringify(entry.artifactValidation)
  )
    return undefined
  return records.map((record, position) => (position === index ? entry : record))
}

export async function renderCanContinue(
  deps: SceneGenerationDependencies,
  execution: SceneGenerationExecution
): Promise<boolean | undefined> {
  if (
    execution.state !== 'interrupted' ||
    execution.interruptReason === 'commitUnknown' ||
    execution.interruptReason === 'candidateConflict' ||
    execution.interruptReason === 'writeUnknown' ||
    !execution.checkpointId
  ) {
    return false
  }
  try {
    return await checkpointCanContinue(deps, execution)
  } catch (error) {
    console.warn('暂停进度的检查点继续资格未能读取', {
      errorCode: error instanceof AppException ? error.code : ErrorCodes.internalError
    })
    return undefined
  }
}

export async function checkpointCanContinue(
  deps: SceneGenerationDependencies,
  execution: SceneGenerationExecution
): Promise<boolean> {
  if (!execution.checkpointId) return false
  const checkpoint = await deps.history.readCheckpoint({
    projectId: execution.projectId,
    sceneId: execution.sceneId,
    threadId: execution.threadId,
    branchId: execution.branchId,
    checkpointId: execution.checkpointId
  })
  return checkpoint.view.canContinue
}

export const progressListeners = new Map<
  string,
  Set<(event: SceneGenerationRenderProgressEvent) => void>
>()

export function subscribeProgress(
  scope: SceneGenerationScope,
  publish: (event: SceneGenerationRenderProgressEvent) => void
): () => void {
  const key = operationKey(scope)
  const listeners = progressListeners.get(key) ?? new Set()
  listeners.add(publish)
  progressListeners.set(key, listeners)
  return () => {
    listeners.delete(publish)
    if (listeners.size === 0) progressListeners.delete(key)
  }
}

export function retainedBudget(
  previous: SceneGenerationExecution['budget'],
  incoming: SceneGenerationExecution['budget']
): SceneGenerationExecution['budget'] {
  const inputTokens = incoming.inputTokens ?? previous.inputTokens
  const outputTokens = incoming.outputTokens ?? previous.outputTokens
  const totalTokens =
    incoming.totalTokens ??
    (inputTokens !== undefined && outputTokens !== undefined
      ? inputTokens + outputTokens
      : previous.totalTokens)
  return {
    ...previous,
    ...incoming,
    ...(inputTokens === undefined ? {} : { inputTokens }),
    ...(outputTokens === undefined ? {} : { outputTokens }),
    ...(totalTokens === undefined ? {} : { totalTokens }),
    tokenLimit:
      incoming.tokenLimit === undefined ? (previous.tokenLimit ?? null) : incoming.tokenLimit
  }
}

export function appendTimeline(
  execution: SceneGenerationExecution,
  now: number
): SceneGenerationExecution {
  const stage = renderStage(execution)
  const kind: SceneGenerationTimelineEntry['kind'] =
    execution.failure ||
    execution.interruptReason === 'commitUnknown' ||
    execution.interruptReason === 'candidateConflict' ||
    execution.interruptReason === 'writeUnknown'
      ? 'failure'
      : execution.interaction
        ? execution.interaction.kind === 'decision'
          ? 'decision'
          : 'interaction'
        : 'stage'
  const message = renderStageMessage(stage, execution.interruptReason)
  const previous = execution.timeline ?? []
  const last = previous.at(-1)
  if (
    last &&
    last.kind === kind &&
    last.stage === stage &&
    last.message === message &&
    last.interactionId === execution.interaction?.interactionId &&
    last.candidateSnapshotId === execution.candidateSnapshotId
  ) {
    return execution
  }
  const entry: SceneGenerationTimelineEntry = {
    entryId: `${execution.operationId}:${execution.sequence}`,
    sequence: execution.sequence,
    createdAt: new Date(now).toISOString(),
    kind,
    stage,
    message,
    ...(execution.interaction ? { interactionId: execution.interaction.interactionId } : {}),
    ...(execution.candidateSnapshotId ? { candidateSnapshotId: execution.candidateSnapshotId } : {})
  }
  const important = previous.filter((item) => item.kind !== 'stage')
  const stages = previous.filter((item) => item.kind === 'stage')
  return { ...execution, timeline: [...important, ...stages.slice(-16), entry].slice(-64) }
}
