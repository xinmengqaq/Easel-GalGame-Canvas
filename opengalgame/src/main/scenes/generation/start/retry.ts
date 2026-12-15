import type { RetrySceneGenerationRepair } from '@shared/sceneGenerationRequest'
import type {
  SceneGenerationCheckpoint,
  SceneGenerationExecution
} from '@main/scenes/generation/state'
import type { SceneGenerationOperation } from '@shared/sceneGenerationView'
import { AppException } from '@common/errors/AppException'
import { ErrorCodes } from '@common/errors/ErrorCodes'
import { canRetryFailedSceneGenerationRepair } from '@main/scenes/generation/interaction/replyRules'
import { requireAcceptable } from '@main/scenes/generation/run/rules'
import {
  generationFingerprint,
  operationKey,
  buildSceneGenerationRepairContext
} from '@main/scenes/generation/policies'
import { toOperation } from '@main/scenes/generation/query/viewMapping'
import { requireRepairInstruction, requireLaunchIdentity } from './requestGuards'
import type {
  RunSceneGeneration,
  SceneGenerationContext
} from '@main/scenes/generation/run/application'
import type { SceneGenerationRenderStatus } from '@shared/sceneGenerationRender'
import { toRenderStatus } from '@main/scenes/generation/query/renderProjection'
import { saveLaunchArrangement } from './launch'
import type { SceneGenerationRenderDependencies } from '../query/render'
export class RetryFailedRepair {
  constructor(private readonly context: SceneGenerationContext) {}

  retryFailedRepair(
    request: RetrySceneGenerationRepair & { operationId: string }
  ): Promise<SceneGenerationOperation> {
    const snapshot = structuredClone(request)
    requireRepairInstruction(snapshot.repair.instruction)
    return this.context.coordinator.serialize(operationKey(snapshot), async () => {
      const fingerprint = generationFingerprint(snapshot)
      const previous = await this.context.coordinator.replay(snapshot, fingerprint)
      if (previous) return toOperation(previous)
      const source = await this.context.coordinator.requireExecution({
        projectId: snapshot.projectId,
        sceneId: snapshot.sceneId,
        operationId: snapshot.repair.sourceOperationId
      })
      if (
        !canRetryFailedSceneGenerationRepair(source, {
          projectId: snapshot.projectId,
          sceneId: snapshot.sceneId,
          ...snapshot.repair
        })
      ) {
        throw new AppException({
          code: ErrorCodes.operationConflict,
          msg: '来源修复不能重跑，已保留原失败记录'
        })
      }
      let checkpoint: SceneGenerationCheckpoint | undefined, repairContextError: unknown
      try {
        checkpoint = await this.context.deps.history.readCheckpoint({
          projectId: source.projectId,
          sceneId: source.sceneId,
          threadId: source.threadId,
          branchId: source.branchId,
          checkpointId: source.checkpointId!
        })
      } catch (error) {
        repairContextError = error
      }
      const repairContext = checkpoint
        ? buildSceneGenerationRepairContext(source, checkpoint, snapshot.repair.instruction)
        : undefined
      if (!repairContext)
        throw new AppException({
          code: ErrorCodes.operationConflict,
          msg: '来源修复上下文不完整，已保留原失败记录',
          cause: repairContextError
        })
      const threadId = this.context.deps.nextId()
      const branchId = this.context.deps.nextId()
      await this.context.coordinator.requireIdleThread({ ...snapshot, threadId })
      const located = await this.context.deps.input.locateScene(snapshot)
      const inputSnapshot = structuredClone(
        await this.context.deps.input.readInputs(located, {
          canvasId: snapshot.canvasId,
          confirmedControls: snapshot.confirmedControls
        })
      )
      const baseline = await this.context.deps.versions.readBaseline(located)
      const execution: SceneGenerationExecution = {
        projectId: snapshot.projectId,
        sceneId: snapshot.sceneId,
        operationId: snapshot.operationId,
        threadId,
        branchId,
        fingerprint,
        source: located,
        inputSnapshot,
        policy: snapshot.policy,
        reviewCandidate: true,
        baseline,
        state: 'pending',
        step: 'preparing',
        attempt: 0,
        sequence: 0,
        budget: { correctionsUsed: 0, modelCallsUsed: 0, toolCallsUsed: 0, activeElapsedMs: 0 },
        mode: 'repair',
        repairSource: {
          operationId: source.operationId,
          threadId: source.threadId,
          branchId: source.branchId,
          checkpointId: source.checkpointId!,
          candidateSnapshotId: source.candidateSnapshotId!
        },
        repairContext,
        replies: []
      }
      requireAcceptable(
        execution,
        { baselineState: 'unchanged', lockState: baseline.lockState },
        undefined,
        this.context.deps.domain
      )
      const recorded = await this.context.deps.executions.createExecution(execution)
      this.context.coordinator.startExecution(
        recorded,
        (runtime) => this.context.deps.workflow.executeGeneration(runtime),
        false
      )
      return toOperation(recorded)
    })
  }
}


export class RunSceneGenerationRepair {
  constructor(
    private readonly context: SceneGenerationContext,
    private readonly renderDeps: SceneGenerationRenderDependencies,
    private readonly generation: RunSceneGeneration
  ) {}

  async retrySceneGenerationRepair(
    request: RetrySceneGenerationRepair
  ): Promise<SceneGenerationRenderStatus> {
    const snapshot = structuredClone(request)
    requireLaunchIdentity(snapshot)
    requireRepairInstruction(snapshot.repair.instruction)
    const source = await this.context.deps.executions.readExecution({
      projectId: snapshot.projectId,
      sceneId: snapshot.sceneId,
      operationId: snapshot.repair.sourceOperationId
    })
    if (
      !source ||
      !canRetryFailedSceneGenerationRepair(source, {
        projectId: snapshot.projectId,
        sceneId: snapshot.sceneId,
        ...snapshot.repair
      })
    ) {
      throw new AppException({
        code: ErrorCodes.operationConflict,
        msg: '来源修复不能重跑，已保留原失败记录'
      })
    }
    if (
      [...this.context.coordinator.activeExecutions.values()].some(
        (operation) =>
          operation.execution.projectId === snapshot.projectId &&
          operation.execution.sceneId === snapshot.sceneId
      ) ||
      (await this.context.deps.executions.findActiveExecution(source))
    ) {
      throw new AppException({
        code: ErrorCodes.operationConflict,
        msg: '来源对话仍有未结束操作，不能开始修复重跑'
      })
    }
    const saved = await saveLaunchArrangement(this.context.deps, this.renderDeps, snapshot)
    const operationId = this.context.deps.nextId()
    await this.generation.retryFailedRepair({ ...snapshot, operationId })
    const execution = await this.context.deps.executions.readExecution({ ...snapshot, operationId })
    if (execution?.mode !== 'repair' || !execution.repairSource || !execution.repairContext) {
      throw new AppException({
        code: ErrorCodes.operationConflict,
        msg: '修复重跑没有绑定来源上下文'
      })
    }
    if (execution.inputSnapshot.arrangementVersion !== saved.arrangementVersion) {
      throw new AppException({
        code: ErrorCodes.operationConflict,
        msg: '修复重跑没有绑定已保存编排版本'
      })
    }
    return toRenderStatus(execution, false, this.context.deps.workflow.capabilities(), true)
  }
}
