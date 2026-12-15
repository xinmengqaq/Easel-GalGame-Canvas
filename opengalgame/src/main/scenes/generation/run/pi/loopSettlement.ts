import type {
  SceneGenerationCandidateRevisionRecord,
  SceneGenerationExecution,
  SceneGenerationRuntime
} from '@main/scenes/generation/state'
import {
  SceneGenerationReadInterrupted,
  SceneGenerationWriteOutcomeUnknown
} from '@main/scenes/generation/errors'
import { finishCandidateEffect } from '@main/scenes/generation/workflow/execution/candidateSettlement'
import { failStartedDurableEffect } from '@main/scenes/generation/workflow/execution/durableEffect'
import { saveCandidateRevision } from './candidateRevision'
import { piReviewCheckpointId } from './reviewCheckpoint'
import { readSceneDraft, type SceneDraftFacts, type SceneWriteFact } from './toolbox'
import { settledBudget } from './support'
import type { RunState, PiSceneGenerationWorkflowDependencies } from './types'
import type { ExecutionBudget } from '@main/ai/execution/ExecutionBudget'
/**
 * 把已成功写出的草稿保存为不可变修订并记录完成事实。
 * 写后读回、修订保存或完成回执失败且结果不能证明时保留 started 待核对；
 * 调用方之后仍需按取消或模型状态收尾，不自动重写文件或提交。
 * @throws {SceneGenerationWriteOutcomeUnknown} 写后事实无法证明。
 */
export async function settleWrittenDraft(
  deps: PiSceneGenerationWorkflowDependencies,
  state: RunState,
  write: SceneWriteFact,
  execution: SceneGenerationExecution,
  stepId: string,
  inputDigest: string,
  budget: ExecutionBudget,
  workspaceRoot: string,
  entryPath: string,
  runtime: Pick<SceneGenerationRuntime, 'recordCandidateRevision' | 'publishProgress'>
): Promise<void> {
  // 取消后仍要读回已写出的文件；文件系统读取不传已中止信号，避免丢失写入事实。
  const readback = await readDraftAfterWrite(workspaceRoot, entryPath)
  if (readback.revision !== write.digest)
    throw new SceneGenerationWriteOutcomeUnknown('候选回读摘要与工具回执不一致，已保留记录待核对')
  await finishConfirmedWrite(deps, state, execution, stepId, inputDigest, budget, runtime)
}

/**
 * 写入工具未成功返回时按磁盘事实核对本步：
 * 当前草稿已是某次写入意图的内容则按同一副作用补结算完成记录；
 * 明确未落盘才把该步 started 结算为失败；读回失败保留 started 待核对。
 * @throws {SceneGenerationWriteOutcomeUnknown} 无法证明本次写入结果。
 */
export async function reconcileWriteAttempts(
  deps: PiSceneGenerationWorkflowDependencies,
  state: RunState,
  attempts: readonly SceneWriteFact[],
  execution: SceneGenerationExecution,
  stepId: string,
  inputDigest: string,
  budget: ExecutionBudget,
  workspaceRoot: string,
  entryPath: string,
  runtime: Pick<SceneGenerationRuntime, 'recordCandidateRevision' | 'publishProgress'>
): Promise<SceneWriteFact | undefined> {
  const readback = await readDraftAfterWrite(workspaceRoot, entryPath)
  // 后一次意图优先：同一轮重试时以最终留在磁盘上的内容为准。
  const proven = [...attempts].reverse().find((attempt) => attempt.digest === readback.revision)
  if (proven !== undefined) {
    await finishConfirmedWrite(deps, state, execution, stepId, inputDigest, budget, runtime)
    return proven
  }
  await failStartedDurableEffect(deps.stateRoot, execution, stepId, inputDigest)
  return undefined
}

/**
 * 写后读回；失败不把未证明的写入当成已失败或已完成。
 * @throws {SceneGenerationWriteOutcomeUnknown} 无法读取当前草稿。
 */
export async function readDraftAfterWrite(
  workspaceRoot: string,
  entryPath: string
): Promise<SceneDraftFacts> {
  try {
    return await readSceneDraft(workspaceRoot, entryPath)
  } catch (error) {
    throw new SceneGenerationWriteOutcomeUnknown('候选写入后无法读回，已保留记录待核对', error)
  }
}

/**
 * 已证明草稿落盘后保存不可变修订并补完成回执；失败保留 started 供核对。
 * 完成回执后先持久化 reading 检查点，再读取候选正文；读取中断时该边界仍可证明并继续。
 * @throws {SceneGenerationWriteOutcomeUnknown} 修订或完成回执未保存。
 * @throws {SceneGenerationReadInterrupted} 候选已保存但读取正文中断。
 */
export async function finishConfirmedWrite(
  deps: PiSceneGenerationWorkflowDependencies,
  state: RunState,
  execution: SceneGenerationExecution,
  stepId: string,
  inputDigest: string,
  budget: ExecutionBudget,
  runtime: Pick<SceneGenerationRuntime, 'recordCandidateRevision' | 'publishProgress'>
): Promise<void> {
  let revision: SceneGenerationCandidateRevisionRecord
  try {
    revision = await saveCandidateRevision({
      artifacts: deps.artifacts,
      runtime,
      execution,
      agentError: undefined
    })
  } catch (error) {
    throw new SceneGenerationWriteOutcomeUnknown('候选修订保存失败，已保留记录待核对', error)
  }
  state.candidateSnapshotId = revision.candidateSnapshotId
  state.wroteThisRun = true
  state.execution = { ...state.execution, candidateSnapshotId: revision.candidateSnapshotId }
  try {
    // 旧执行已被暂停或新代次接管时不能补写完成回执；保留 started 供待核对，不冒充本次结果。
    state.authority.assertActive()
    await finishCandidateEffect(deps.stateRoot, execution, stepId, inputDigest, revision, [])
  } catch (error) {
    throw new SceneGenerationWriteOutcomeUnknown('候选完成记录未保存，已保留记录待核对', error)
  }
  // 候选修订与完成回执都已持久化；先写 reading 边界，正文读取失败也不会丢失可继续事实。
  try {
    await runtime.publishProgress({
      step: 'reading',
      attempt: state.execution.attempt,
      budget: settledBudget(state.execution, budget, state.correctionCount),
      checkpointId: piReviewCheckpointId(execution.operationId, revision.candidateSnapshotId),
      candidateSnapshotId: revision.candidateSnapshotId
    })
  } catch (error) {
    throw new SceneGenerationWriteOutcomeUnknown(
      '候选已保存，但 reading 边界未保存，已保留记录待核对',
      error
    )
  }
  try {
    state.candidate = await deps.artifacts.readCandidate(execution, revision.candidateSnapshotId)
  } catch (error) {
    throw new SceneGenerationReadInterrupted(
      '候选修订已保存，但读取候选中断；可核对后继续重读，不需要重新调用模型或写入。',
      error
    )
  }
}
