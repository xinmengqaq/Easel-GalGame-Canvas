import { AppException } from '@common/errors/AppException'
import { ErrorCodes } from '@common/errors/ErrorCodes'
import type {
  SceneGenerationCandidate,
  SceneGenerationExecution,
  SceneGenerationRuntime,
  SceneGenerationWorkflowOutcome
} from '@main/scenes/generation/state'
import {
  SceneGenerationReadInterrupted,
  SceneGenerationVersionConflict,
  SceneGenerationWriteOutcomeUnknown
} from '@main/scenes/generation/errors'
import { throwIfStopped } from '@main/ai/execution/executionErrors'
import { finishCandidateEffect } from '@main/scenes/generation/workflow/execution/candidateSettlement'
import { SceneGenerationProgressPublisher } from '../progress'
import { clearPauseBoundary } from './pauseBoundary'
import { pauseAtSafeCheckpoint } from './pause'
import {
  composeSystemPrompt,
  contextOnly,
  createBudget,
  executionProfile,
  settledBudget
} from './support'
import type { PiSceneCandidateDecisions } from './candidateDecisions'
import type { PiSceneOutcomePublisher } from './outcomePublisher'
import {
  SceneWriteAuthority,
  type CandidateWriteReplay,
  type PassOutcome,
  type PiSceneExecutionRegistry,
  type PiSceneGenerationWorkflowDependencies,
  type RunPlan,
  type RunState
} from './types'
import { generateLoop } from './loopPass'
/**
 * 一次生成/修复运行的循环与写入结算。所有候选必须由宿主读回、保存不可变修订并通过领域校验；
 * 这里不提交正式作品，也不替应用改写等待状态。
 */
export class PiSceneGenerationLoop {
  constructor(
    readonly deps: PiSceneGenerationWorkflowDependencies,
    readonly registry: PiSceneExecutionRegistry,
    readonly decisions: PiSceneCandidateDecisions,
    readonly publisher: PiSceneOutcomePublisher
  ) {}

  /** 运行一次生成、修复重跑或暂停后的续做，返回工作流终态。 */
  async run(
    runtime: SceneGenerationRuntime,
    plan: RunPlan
  ): Promise<SceneGenerationWorkflowOutcome> {
    const initial = runtime.execution
    const operationId = initial.operationId
    // 新运行开始即撤销上一代次的写资格；迟到的工具回调不能覆盖本次候选。
    const writeAuthority = this.registry.beginRun(operationId)
    const [prompt, skill] = await Promise.all([
      this.deps.prompts.load({ agentId: 'webgal-scene' }),
      this.deps.skills.load('webgal-scene')
    ]).catch((error: unknown) => {
      this.registry.endRun(operationId, writeAuthority)
      throw error
    })
    const systemPrompt = composeSystemPrompt(prompt.body, skill)
    const profile = executionProfile(this.deps.executionOverride)
    const budget = createBudget(profile, initial)
    budget.startRun(this.deps.now?.() ?? Date.now())
    // 作者新回复开启新一轮修改时，旧修正次数只留在历史预算里，不继续消耗本轮的自动修正额度。
    const state: RunState = {
      execution: plan.resetCorrections
        ? { ...initial, budget: { ...initial.budget, correctionsUsed: 0 } }
        : initial,
      ...(initial.candidateSnapshotId === undefined
        ? {}
        : { candidateSnapshotId: initial.candidateSnapshotId }),
      wroteThisRun: false,
      correctionCount: plan.resetCorrections ? 0 : initial.budget.correctionsUsed,
      reviewAccepted: plan.reviewAccepted,
      step: (plan.resume?.mode ?? plan.mode) === 'repair' ? 'correcting' : 'generating',
      signal: runtime.signal,
      authority: writeAuthority
    }
    const publisher = new SceneGenerationProgressPublisher({
      publish: async (progress) => {
        state.execution = await runtime.publishProgress(progress)
        return state.execution
      },
      budget,
      previousBudget: () => state.execution.budget,
      attempt: () => state.execution.attempt,
      step: () => state.step,
      signal: runtime.signal,
      ...(this.deps.now === undefined ? {} : { now: this.deps.now })
    })
    publisher.start()
    let body: PassOutcome | undefined
    let failure: unknown
    try {
      body = await generateLoop(
        this,
        runtime,
        state,
        this.deps.createAgent,
        systemPrompt,
        skill,
        profile,
        budget,
        publisher,
        plan.mode,
        plan.answeredWriteReplay,
        plan.resume
      )
    } catch (error) {
      failure = error
      // 终态边界必须在 finally 的发布器排空之前落下；取消可能让排空先抛错，
      // 不能因此丢失历史可见的操作边界。
      await this.publisher
        .publishFailureBoundary(runtime, state, error, state.execution.budget)
        .catch(() => undefined)
    } finally {
      this.registry.endRun(operationId, writeAuthority)
      try {
        budget.finishRun(this.deps.now?.() ?? Date.now())
      } catch (error) {
        if (failure === undefined) failure = error
      }
      publisher.dispose()
      await publisher.drain()
    }
    const settled = settledBudget(state.execution, budget, state.correctionCount)
    if (failure !== undefined) {
      await clearPauseBoundary(this.deps.stateRoot, initial).catch(() => undefined)
      // 本步写入意图已在生成循环按磁盘事实结算：只有证明未落盘才标 failed；
      // 已落盘则补完成记录；无法证明时保留 started，由恢复边界落为待核对。
      // 不能在这里把本操作所有 started 无条件改成 failed，否则会抹掉已完成写入的证据。
      // 失败事实由应用恢复边界记录；这里只把已结算预算写回，避免把运行中用量当成终值。
      // 取消/失败也保留操作边界标识：历史仍能看到这次操作；写后读取中断还要保留 reading 阶段。
      try {
        await this.publisher.publishFailureBoundary(runtime, state, failure, settled)
      } catch {
        // 原失败优先；恢复边界会再次尝试记录失败与预算。
      }
      throw failure
    }
    if (body === undefined)
      throw new AppException({ code: ErrorCodes.internalError, msg: '生成流程没有返回结果' })
    return this.publisher.outcome(body, runtime, settled)
  }

  /**
   * 复用持久写账本已证明完成的候选修订；不创建模型，也不重新保存修订。
   * started 只有在当前候选快照可归属到该步骤时才补一次 completed 结算。
   * @returns 可立即返回的等待终态；undefined 表示仍需进入下一轮修正。
   */
  async restoreReplayedCandidate(
    state: RunState,
    execution: SceneGenerationExecution,
    replay: CandidateWriteReplay
  ): Promise<PassOutcome | undefined> {
    const candidateSnapshotId = replay.candidateSnapshotId
    if (candidateSnapshotId === undefined)
      throw new AppException({
        code: ErrorCodes.internalError,
        msg: '已完成写入缺少候选修订'
      })
    state.candidateSnapshotId = candidateSnapshotId
    state.candidate = await this.deps.artifacts.readCandidate(execution, candidateSnapshotId)
    if (replay.settlement !== undefined) {
      try {
        await finishCandidateEffect(
          this.deps.stateRoot,
          state.execution,
          replay.settlement.stepId,
          replay.settlement.inputDigest,
          { candidateSnapshotId },
          []
        )
      } catch (error) {
        throw new SceneGenerationWriteOutcomeUnknown('候选完成记录未保存，已保留记录待核对', error)
      }
    }
    state.correctionCount = replay.passes - 1
    state.execution = {
      ...state.execution,
      budget: { ...state.execution.budget, correctionsUsed: state.correctionCount }
    }
    const judgment = await this.decisions.judge(state.execution, state.candidate)
    const decision = this.decisions.decideCandidate(state, state.candidate, judgment, false)
    if (decision !== undefined) return decision
    state.correctionCount = replay.passes
    state.execution = {
      ...state.execution,
      budget: { ...state.execution.budget, correctionsUsed: state.correctionCount }
    }
    return undefined
  }
  /**
   * 接受审阅：重读当前不可变候选并按候选内容重新判定。
   * 通过时返回可提交结果，由现有提交网关复验基线与幂等；仍可自动修正时按旧的接受语义继续修正。
   */
  async acceptReviewedCandidate(
    runtime: SceneGenerationRuntime,
    execution: SceneGenerationExecution
  ): Promise<SceneGenerationWorkflowOutcome> {
    const candidateSnapshotId = execution.candidateSnapshotId!
    const candidate = await this.deps.artifacts.readCandidate(execution, candidateSnapshotId)
    const judgment = this.decisions.judgeContent(execution, candidate)
    const report = judgment.report
    if (judgment.status === 'acceptable') {
      throwIfStopped(runtime.signal)
      const state: RunState = {
        execution,
        candidate,
        candidateSnapshotId,
        wroteThisRun: false,
        correctionCount: execution.budget.correctionsUsed,
        reviewAccepted: true,
        step: 'validating',
        signal: runtime.signal,
        authority: new SceneWriteAuthority(execution.operationId)
      }
      // 已受理暂停优先于正式提交：接受结果本身已是安全点，不写候选、不提交作品。
      if (this.registry.pauseRequested(runtime, state))
        return this.publisher.outcome(
          await pauseAtSafeCheckpoint({
            stateRoot: this.deps.stateRoot,
            runtime,
            state,
            workspaceRoot: execution.workspace!.rootDirectory,
            entryPath: `${execution.source.sceneDirectory}/${execution.source.entryFile}`,
            pass: 0,
            mode: 'repair',
            firstMode: 'repair',
            baseCandidateSnapshotId: candidateSnapshotId
          }),
          runtime,
          execution.budget
        )
      return this.publisher.outcome(
        this.decisions.readyOutcome(execution, candidateSnapshotId, report, {
          pass: 0,
          firstMode: 'repair',
          mode: 'repair',
          baseCandidateSnapshotId: candidateSnapshotId,
          reviewAccepted: true
        }),
        runtime,
        execution.budget
      )
    }
    if (
      judgment.status === 'correctable' &&
      !contextOnly(report) &&
      execution.budget.correctionsUsed < execution.policy.maxCorrections
    )
      return this.run(runtime, {
        mode: 'repair',
        reviewAccepted: true,
        resetCorrections: false
      })
    return this.publisher.outcome(
      this.decisions.correctionOutcome(
        execution,
        candidateSnapshotId,
        candidate,
        '接受时复核未通过。',
        report
      ),
      runtime,
      execution.budget
    )
  }

  /**
   * 模型失败时保留已经写入并绑定不可变修订的候选：重新读取当前工作区，
   * 通过领域判断则回到审阅，未通过则停在修正等待。没有候选或无法证明候选仍
   * 与工作区一致时返回 undefined 或进入待核对，不补造通过结论。
   */
  async preservedCandidateOutcome(
    state: RunState,
    reason: string
  ): Promise<PassOutcome | undefined> {
    const candidateSnapshotId = state.candidateSnapshotId
    if (candidateSnapshotId === undefined) return undefined
    if (!state.wroteThisRun)
      // 本轮没有写出任何新候选。是否已经执行本次作者指令由持久写账本证明的
      // authorWrite 决定：重开后自动修正失败不能误称作者修改没有执行。
      return this.decisions.blockedOutcome(
        state.execution,
        unwrittenCandidateMessage(state),
        candidateSnapshotId,
        state.candidate
      )
    let candidate: SceneGenerationCandidate
    try {
      candidate = await this.deps.artifacts.readCandidate(state.execution, candidateSnapshotId)
    } catch (error) {
      throw new SceneGenerationWriteOutcomeUnknown(
        '模型失败后无法证明当前候选仍与工作区一致，已保留记录待核对',
        error
      )
    }
    state.candidate = candidate
    let judgment
    try {
      judgment = await this.decisions.judge(state.execution, candidate)
    } catch (error) {
      if (error instanceof SceneGenerationVersionConflict) throw error
      throw new SceneGenerationWriteOutcomeUnknown('候选复核未完成，已保留记录待核对', error)
    }
    if (judgment.status === 'acceptable') {
      const decision = this.decisions.decideCandidate(state, candidate, judgment, false)
      if (decision !== undefined) return decision
    }
    return this.decisions.correctionOutcome(
      state.execution,
      candidateSnapshotId,
      candidate,
      reason,
      judgment.report
    )
  }

  isCandidateBoundaryFailure(error: unknown): boolean {
    return (
      error instanceof SceneGenerationWriteOutcomeUnknown ||
      error instanceof SceneGenerationReadInterrupted ||
      error instanceof SceneGenerationVersionConflict
    )
  }
}

/**
 * 本轮没有写出新候选时，按已持久证明的作者写入事实说明保留版本与未执行步骤。
 * 只有完全没有作者写入证据时才沿用“本轮修改没有执行”。
 */
function unwrittenCandidateMessage(state: RunState): string {
  const authorWrite = state.authorWrite
  if (authorWrite !== undefined) {
    const label = authorWrite.kind === 'answers' ? '本次整组回答' : '本次修改要求'
    if (authorWrite.passes === 1)
      return `${label}已写入并保留为当前候选；自动修正尚未执行。模型调用失败，已写入的候选没有被替换；请重新说明修改要求，或丢弃本次候选。`
    return `${label}已写入，自动修正已保留 ${authorWrite.passes - 1} 轮结果；本轮模型调用失败，更进一步的修正未执行。请重新说明修改要求，或丢弃本次候选。`
  }
  if (state.reviewAccepted)
    return '已接受并保留当前候选；接受后的自动修正未执行。模型调用失败，当前候选没有被替换；请重新说明修改要求，或丢弃本次候选。'
  return '本轮修改没有执行，仍显示上一版候选。模型调用失败，本次候选没有被替换；请重新说明修改要求，或丢弃本次候选。'
}
