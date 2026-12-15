import type { AgentTool } from '@earendil-works/pi-agent-core'
import type {
  SceneGenerationExecution,
  SceneGenerationRuntime
} from '@main/scenes/generation/state'
import { AppException } from '@common/errors/AppException'
import { ErrorCodes } from '@common/errors/ErrorCodes'
import { throwIfStopped } from '@main/ai/execution/executionErrors'
import { beginWrittenFileLedger } from '@main/ai/execution/writtenFileLedger'
import type { PiAgentExecutor, PiAgentRunResult } from '@main/ai/pi/PiAgentExecutor'
import type { ExecutionBudget } from '@main/ai/execution/ExecutionBudget'
import type { LoadedSkill } from '@main/ai/skills/FileSkillLoader'
import type { AgentExecutionProfile } from '@infrastructure/ai/agentExecutionConfig'
import { candidateInputDigest, candidateReplyStepTag } from './candidateRevision'
import { SceneGenerationContextAssembler, runStateBlock } from '../context'
import type { WebGalSceneAgentInput } from '../agentTypes'
import { SceneGenerationProgressPublisher } from '../progress'
import { writeDurableEffect } from '@main/scenes/generation/workflow/execution/durableEffect'
import { pauseAtSafeCheckpoint } from './pause'
import {
  SceneCandidateToolbox,
  createSceneReadAuthority,
  readSceneDraft,
  type SceneWriteFact
} from './toolbox'
import {
  assertContextBudget,
  assertRequestWithinWindow,
  issueSignature,
  modelFailure,
  settledBudget,
  validationReportOf
} from './support'
import { replayReplyEffects } from './effects'
import type { PiSceneCandidateDecisions } from './candidateDecisions'
import type { PiSceneOutcomePublisher } from './outcomePublisher'
import type {
  CandidateWriteReplay,
  PassOutcome,
  PiSceneExecutionRegistry,
  PiSceneGenerationWorkflowDependencies,
  ReadyBoundaryFacts,
  RunPlan,
  RunState
} from './types'
import { reconcileWriteAttempts, settleWrittenDraft } from './loopSettlement'
export interface GenerationLoopOwner {
  readonly deps: PiSceneGenerationWorkflowDependencies
  readonly registry: PiSceneExecutionRegistry
  readonly decisions: PiSceneCandidateDecisions
  readonly publisher: PiSceneOutcomePublisher
  restoreReplayedCandidate(
    state: RunState,
    execution: SceneGenerationExecution,
    replay: NonNullable<RunPlan['answeredWriteReplay']>
  ): Promise<PassOutcome | undefined>
  preservedCandidateOutcome(state: RunState, reason: string): Promise<PassOutcome | undefined>
  isCandidateBoundaryFailure(error: unknown): boolean
}

/**
 * 一次生成或修复重跑的有限循环。每轮只允许一个候选写工具；
 * 写成后由宿主读回、保存修订、解析并交给领域判断。
 */
export async function generateLoop(
  owner: GenerationLoopOwner,
  runtime: SceneGenerationRuntime,
  state: RunState,
  createAgent: () => Promise<PiAgentExecutor>,
  systemPrompt: string,
  skill: LoadedSkill,
  profile: AgentExecutionProfile,
  budget: ExecutionBudget,
  publisher: SceneGenerationProgressPublisher,
  initialMode: 'generate' | 'repair',
  answeredWriteReplay?: CandidateWriteReplay,
  resume?: RunPlan['resume']
): Promise<PassOutcome> {
  const execution = state.execution
  const workspaceRoot = execution.workspace!.rootDirectory
  const entryPath = `${execution.source.sceneDirectory}/${execution.source.entryFile}`
  const authority = await createSceneReadAuthority({
    workspaceRoot,
    entryPath,
    inputSnapshot: execution.inputSnapshot
  })
  // 暂停边界从这里起算：本轮开始时已有的候选不是本轮写出的修订。
  const baseCandidateSnapshotId = execution.candidateSnapshotId
  let passMode: 'generate' | 'repair' = resume?.mode ?? initialMode
  let pass = resume?.pass ?? 0
  let previousPass: { digest: string; signature: string } | undefined = resume?.previousPass
  if (state.candidateSnapshotId) {
    state.candidate = await owner.deps.artifacts.readCandidate(execution, state.candidateSnapshotId)
  }
  const pending = execution.pendingReply
  // 本操作已回答过整组问题后，任何轮次都不能再出新题；回答本身会进入候选输入摘要。
  const answeredAlready = execution.replies.some((reply) => reply.reply.kind === 'answers')
  if (pending?.reply.kind === 'revise') {
    const replay = await replayReplyEffects(owner.deps.stateRoot, execution, 'revise')
    if (replay.passes > 0) {
      // 持久账本已证明这次修改写出了候选；后续自动修正失败时按该事实说明版本与未执行步骤。
      state.authorWrite = { kind: 'revise', passes: replay.passes }
      // 已完成副作用直接复用不可变修订；不再调用模型猜这次写入写出了什么。
      const decision = await owner.restoreReplayedCandidate(state, execution, replay)
      if (decision !== undefined) return decision
      // 已有写入仍可自动修正：从未完成的下一轮继续，不重放已完成的轮次。
      pass = replay.passes
      passMode = 'repair'
    } else if (pending.candidateSnapshotId !== execution.candidateSnapshotId) {
      throw new AppException({
        code: ErrorCodes.operationConflict,
        msg: '候选内容已变化，请重新审阅'
      })
    }
  } else if (
    pending?.reply.kind === 'answers' &&
    answeredWriteReplay !== undefined &&
    answeredWriteReplay.passes > 0
  ) {
    // 整组回答已写出候选：复用同一不变的修订，并只在 started 可归属时补一次完成记录。
    state.authorWrite = { kind: 'answers', passes: answeredWriteReplay.passes }
    const decision = await owner.restoreReplayedCandidate(state, execution, answeredWriteReplay)
    if (decision !== undefined) return decision
    pass = answeredWriteReplay.passes
    passMode = 'repair'
  }
  for (;;) {
    throwIfStopped(runtime.signal)
    if (owner.registry.pauseRequested(runtime, state)) {
      return pauseAtSafeCheckpoint({
        stateRoot: owner.deps.stateRoot,
        runtime,
        state,
        workspaceRoot,
        entryPath,
        pass,
        mode: passMode,
        firstMode: initialMode,
        ...(baseCandidateSnapshotId === undefined ? {} : { baseCandidateSnapshotId }),
        ...(pending?.reply.kind === 'revise' || pending?.reply.kind === 'answers'
          ? { pendingReplyId: pending.replyId }
          : {})
      })
    }
    state.step = passMode === 'generate' ? 'generating' : 'correcting'
    // 每轮模型往返从空的写入账本开始；上一轮已写入的候选只通过权威候选事实表达，
    // 不能继续冒充本轮新写入，否则修复轮会误报“已提交”。
    beginWrittenFileLedger(budget)
    const draft = await readSceneDraft(workspaceRoot, entryPath, runtime.signal)
    const factsExecution: SceneGenerationExecution = {
      ...state.execution,
      ...(state.candidateSnapshotId === undefined
        ? {}
        : { candidateSnapshotId: state.candidateSnapshotId })
    }
    // 修改/整组回答续跑必须在副作用标识里保留本轮身份；用回复标识摘要避免把请求原文带进存储路径。
    // 接受由 reviewAccepted 承接，写入轮次保持 repair-<n>，不并入回复标记。
    const replyTag =
      execution.pendingReply?.reply.kind === 'revise' ||
      execution.pendingReply?.reply.kind === 'answers'
        ? candidateReplyStepTag(execution.pendingReply.replyId)
        : undefined
    const stepId = `${passMode}-${pass}${replyTag === undefined ? '' : `-${replyTag}`}`
    const inputDigest = candidateInputDigest(passMode, factsExecution)
    // 只在尚无候选的首次生成前允许追问；修复轮、已有候选或已回答过题组时不再提供。
    const clarificationAllowed =
      passMode === 'generate' &&
      pass === 0 &&
      state.candidateSnapshotId === undefined &&
      execution.candidateSnapshotId === undefined &&
      execution.repairSource === undefined &&
      execution.mode !== 'repair' &&
      !answeredAlready
    const toolbox = new SceneCandidateToolbox({
      workspaceRoot,
      entryPath,
      authority,
      budget,
      signal: runtime.signal,
      ...(profile.toolTimeoutMs === undefined ? {} : { toolTimeoutMs: profile.toolTimeoutMs }),
      toolResultCharLimit: profile.toolResultCharLimit,
      allowClarification: clarificationAllowed,
      writeAuthority: state.authority,
      // 只在真实写盘前记录意图；没有写出的轮次不会留下 started 记录。
      beforeWrite: () =>
        writeDurableEffect(owner.deps.stateRoot, factsExecution, {
          operationId: factsExecution.operationId,
          stepId,
          inputDigest,
          status: 'started',
          kind: 'fileWrite'
        })
    })
    const factsInput: WebGalSceneAgentInput = {
      mode: passMode === 'generate' ? 'generate' : 'repair',
      execution: factsExecution,
      ...(state.candidate === undefined ? {} : { candidate: state.candidate }),
      draft,
      skill: { id: skill.id, digest: skill.digest },
      ...(pass === 0 && execution.pendingReply?.reply.kind === 'revise'
        ? { authorRevisionActive: true }
        : {})
    }
    const facts = new SceneGenerationContextAssembler().assemble(factsInput)
    // 每轮重注入阶段、权威候选与本轮写入事实；模型据此决定继续写作、提交或报告阻塞。
    const authoritativePaths =
      state.candidateSnapshotId === undefined && state.execution.candidateSnapshotId === undefined
        ? []
        : [entryPath]
    const passSystemPrompt = `${systemPrompt}${runStateBlock({
      budget,
      writtenFiles: authoritativePaths,
      executionMode: passMode
    })}`
    // 只有真正需要模型时才解析连接；已完成的副作用重放直接复用修订，不创建模型运行时。
    const agent = await createAgent()
    assertContextBudget(profile, agent, passSystemPrompt, facts, toolbox.tools)
    await runtime.publishProgress({
      step: state.step,
      attempt: state.execution.attempt + pass,
      budget: settledBudget(state.execution, budget, state.correctionCount),
      ...(state.candidateSnapshotId === undefined
        ? {}
        : { candidateSnapshotId: state.candidateSnapshotId })
    })
    let result: PiAgentRunResult | undefined
    let agentError: unknown
    try {
      result = await agent.run({
        systemPrompt: passSystemPrompt,
        prompt: facts,
        tools: toolbox.tools as readonly AgentTool[],
        signal: runtime.signal,
        identity: {
          executionId: execution.operationId,
          agentId: 'webgal-scene',
          runId: `${execution.operationId}:${pass}:${owner.deps.nextId()}`
        },
        budget,
        progress: (event) => publisher.observe(event),
        toolExecution: 'sequential',
        thinkingLevel: 'off',
        hooks: {
          // 写入、提问或报告阻塞后本轮立即结束；三者由工具互斥，不会同时成立。
          finishTurn: async () =>
            toolbox.hasWritten || toolbox.hasAsked || toolbox.blocked !== undefined
              ? ({ action: 'end' } as const)
              : undefined,
          prepareRequest: async (context, signal) => {
            throwIfStopped(signal)
            assertRequestWithinWindow(profile, agent, context.context.messages)
            return undefined
          }
        }
      })
    } catch (error) {
      agentError = error
    }
    // 已成功写出的草稿先落地为不可变修订；取消、模型失败或迟到回执都不能让写入事实消失。
    let write: SceneWriteFact | undefined
    if (toolbox.hasWritten) {
      await settleWrittenDraft(
        owner.deps,
        state,
        toolbox.lastWrite!,
        factsExecution,
        stepId,
        inputDigest,
        budget,
        workspaceRoot,
        entryPath,
        runtime
      )
      write = toolbox.lastWrite
    } else if (toolbox.writeAttempts.length > 0) {
      // 写入工具没有成功返回：按当前草稿核对是否其实已落盘。
      write = await reconcileWriteAttempts(
        owner.deps,
        state,
        toolbox.writeAttempts,
        factsExecution,
        stepId,
        inputDigest,
        budget,
        workspaceRoot,
        entryPath,
        runtime
      )
    }
    if (agentError !== undefined) {
      throwIfStopped(runtime.signal)
      // 写后读取/修订归属/版本冲突属于待核对或冲突边界，不能被当成模型失败改写。
      if (owner.isCandidateBoundaryFailure(agentError)) throw agentError
      const preserved = await owner.preservedCandidateOutcome(
        state,
        '本轮模型执行失败。已保留最近一次写入并校验的候选，请说明要如何修改，或丢弃本次候选。'
      )
      if (preserved !== undefined) return preserved
      throw agentError
    }
    throwIfStopped(runtime.signal)
    if (result === undefined)
      throw new AppException({ code: ErrorCodes.internalError, msg: '生成流程没有返回结果' })
    if (result.status === 'cancelled')
      throw new AppException({ code: ErrorCodes.invalidRequest, msg: '模型执行已取消' })
    if (result.status === 'failed') {
      const preserved = await owner.preservedCandidateOutcome(
        state,
        '本轮模型执行失败。已保留最近一次写入并校验的候选，请说明要如何修改，或丢弃本次候选。'
      )
      if (preserved !== undefined) return preserved
      throw modelFailure(result)
    }
    const blockedReason = toolbox.blocked
    if (blockedReason !== undefined) {
      const candidateSnapshotId = state.candidateSnapshotId ?? state.execution.candidateSnapshotId
      return owner.decisions.blockedOutcome(
        state.execution,
        blockedReason,
        candidateSnapshotId,
        state.candidate
      )
    }
    if (toolbox.hasAsked) {
      const questions = toolbox.clarificationQuestions
      if (!questions)
        throw new AppException({ code: ErrorCodes.internalError, msg: '创作提问事实缺失' })
      return owner.decisions.clarificationOutcome(state.execution, questions)
    }
    if (write === undefined) {
      if (pass > 0)
        return owner.decisions.correctionOutcome(
          state.execution,
          state.candidateSnapshotId ?? state.execution.candidateSnapshotId,
          state.candidate,
          '本轮没有写入新的候选。',
          validationReportOf(state.candidate?.preview.validationReport)
        )
      throw new AppException({
        code: ErrorCodes.operationConflict,
        msg: '模型没有通过工具写入候选脚本',
        diagnosticCategory: 'completion'
      })
    }
    const candidate = state.candidate!
    const judgment = await owner.decisions.judge(state.execution, candidate)
    const signature = issueSignature(judgment.report)
    const stalled = previousPass?.digest === write.digest && previousPass.signature === signature
    const decision = owner.decisions.decideCandidate(state, candidate, judgment, stalled)
    if (decision?.kind === 'ready') {
      const completedPass = pass + 1
      const readyFacts: ReadyBoundaryFacts = {
        pass: completedPass,
        firstMode: initialMode,
        mode: 'repair',
        ...(baseCandidateSnapshotId === undefined ? {} : { baseCandidateSnapshotId }),
        reviewAccepted: state.reviewAccepted,
        ...(pending?.reply.kind === 'revise' || pending?.reply.kind === 'answers'
          ? { pendingReplyId: pending.replyId }
          : {})
      }
      // 最后一轮修正已可提交时，暂停仍先停在安全检查点，不把 ready 直接交给提交门。
      if (owner.registry.pauseRequested(runtime, state))
        return pauseAtSafeCheckpoint({
          stateRoot: owner.deps.stateRoot,
          runtime,
          state,
          workspaceRoot,
          entryPath,
          pass: completedPass,
          mode: 'repair',
          firstMode: initialMode,
          ...(baseCandidateSnapshotId === undefined ? {} : { baseCandidateSnapshotId }),
          ...(pending?.reply.kind === 'revise' || pending?.reply.kind === 'answers'
            ? { pendingReplyId: pending.replyId }
            : {})
        })
      return owner.decisions.readyOutcome(
        state.execution,
        decision.candidateSnapshotId,
        decision.artifactValidation,
        readyFacts
      )
    }
    if (decision !== undefined) return decision
    previousPass = { digest: write.digest, signature }
    state.correctionCount += 1
    pass += 1
    passMode = 'repair'
    // 本轮已结算并重新判断，只有确实还要再调用模型时才停在这里。
    if (owner.registry.pauseRequested(runtime, state)) {
      return pauseAtSafeCheckpoint({
        stateRoot: owner.deps.stateRoot,
        runtime,
        state,
        workspaceRoot,
        entryPath,
        pass,
        mode: passMode,
        firstMode: initialMode,
        ...(baseCandidateSnapshotId === undefined ? {} : { baseCandidateSnapshotId }),
        ...(pending?.reply.kind === 'revise' || pending?.reply.kind === 'answers'
          ? { pendingReplyId: pending.replyId }
          : {})
      })
    }
  }
}
