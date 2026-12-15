import type {
  SceneGenerationScope,
  SceneGenerationThread
} from '@shared/sceneGenerationRequest'
import type {
  SceneGenerationExecution,
  SceneGenerationRuntime,
  SceneGenerationWorkflowOutcome
} from '@main/scenes/generation/state'
import { AppException } from '@common/errors/AppException'
import { ErrorCodes } from '@common/errors/ErrorCodes'
import { FailureReasons } from '@shared/failureReasons'
import {
  forkSourceRecordReason,
  type SceneGenerationForkBoundary,
  operationKey,
  threadKey
} from '@main/scenes/generation/policies'
import { requireAcceptable } from './rules'
import { isTerminal } from '@main/scenes/generation/query/viewMapping'
import type { SceneGenerationRenderProgressEvent } from '@shared/sceneGenerationRender'
import { ExecutionSerialQueue } from './queue'
import { GenerationRun } from './executionRun'
import { subscribeProgress } from './executionRunProgress'
import { GenerationCommit } from '@main/scenes/generation/commit'
import { GenerationRecovery } from '@main/scenes/generation/recovery/failureRecovery'
import type { ActiveSceneGeneration, SceneGenerationDependencies } from './contracts'
export { checkpointCanContinue } from './executionRunProgress'
export type {
  ActiveSceneGeneration,
  SceneGenerationDependencies,
  SceneGenerationDispatchIdentity
} from './contracts'

export class SceneGenerationCoordinator {
  readonly activeExecutions = new Map<string, ActiveSceneGeneration>()
  private readonly queue: ExecutionSerialQueue
  private readonly run: GenerationRun
  private readonly commit: GenerationCommit
  private readonly recovery: GenerationRecovery

  constructor(private readonly deps: SceneGenerationDependencies) {
    this.queue = new ExecutionSerialQueue(deps.executions)
    this.commit = new GenerationCommit({
      domain: deps.domain,
      artifacts: deps.artifacts,
      versions: deps.versions,
      workspace: deps.workspace
    })
    this.recovery = new GenerationRecovery(this.commit, {
      versions: deps.versions,
      workspace: deps.workspace,
      workflow: deps.workflow
    })
    this.run = new GenerationRun(
      {
        deps,
        isActive: (execution) => this.activeExecutions.has(operationKey(execution)),
        owns: (active) => this.activeExecutions.get(operationKey(active.execution)) === active,
        release: (active) => {
          const key = operationKey(active.execution)
          // 只有当前这一份运行能移除自己；旧运行不能删掉新代次的活动记录。
          if (this.activeExecutions.get(key) === active) this.activeExecutions.delete(key)
        },
        requireCurrentBaseline: (execution) => this.requireCurrentBaseline(execution)
      },
      this.queue,
      this.commit,
      this.recovery
    )
  }

  serialize<T>(key: string, operation: () => Promise<T>): Promise<T> {
    return this.queue.serialize(key, operation)
  }

  replay(
    scope: SceneGenerationScope,
    fingerprint: string
  ): Promise<SceneGenerationExecution | null> {
    return this.queue.replay(scope, fingerprint)
  }

  /**
   * 要求操作存在且属于调用方场景。
   * 只有仓储查询确认记录不存在才带 `sceneGenerationOperationMissing`；
   * 检查点缺失、损坏、身份不符和读取失败不使用该原因。
   * @throws {AppException} 操作不存在。
   */
  async requireExecution(scope: SceneGenerationScope): Promise<SceneGenerationExecution> {
    const execution = await this.deps.executions.readExecution(scope)
    if (!execution)
      throw new AppException({
        code: ErrorCodes.invalidRequest,
        msg: '该场景生成操作不存在',
        reason: FailureReasons.sceneGenerationOperationMissing
      })
    return execution
  }

  async requireIdleThread(scope: SceneGenerationThread): Promise<void> {
    const active = [...this.activeExecutions.values()].some(
      (operation) => threadKey(operation.execution) === threadKey(scope)
    )
    if (active || (await this.deps.executions.findActiveExecution(scope)))
      throw new AppException({
        code: ErrorCodes.operationConflict,
        msg: '该创作对话仍有未结束操作，请先回复、恢复或取消'
      })
  }

  /**
   * 分叉允许来源停在等待/安全暂停；来源能否复制由历史检查点资格判断。
   * 当前记录必须仍绑定同一检查点与候选，来源自身不能正在执行，线程也不能另有未结束操作。
   * @throws {AppException} 来源记录不可分叉、线程有运行中或其它未结束操作。
   */
  async requireForkableThread(
    boundary: SceneGenerationForkBoundary,
    source: SceneGenerationExecution | null
  ): Promise<void> {
    const recordReason = forkSourceRecordReason(source, boundary)
    if (recordReason !== undefined)
      throw new AppException({ code: ErrorCodes.operationConflict, msg: recordReason })
    const scope: SceneGenerationThread = {
      projectId: boundary.projectId,
      sceneId: boundary.sceneId,
      threadId: boundary.threadId
    }
    const active = [...this.activeExecutions.values()].some(
      (operation) => threadKey(operation.execution) === threadKey(scope)
    )
    if (active)
      throw new AppException({
        code: ErrorCodes.operationConflict,
        msg: '该创作对话仍有运行中的操作，不能从历史分叉'
      })
    const operations = (
      await this.deps.executions.listSceneExecutions({
        projectId: scope.projectId,
        sceneId: scope.sceneId,
        limit: 100
      })
    ).filter((operation) => operation.threadId === scope.threadId)
    if (
      operations.some(
        (operation) => operation.operationId !== boundary.operationId && !isTerminal(operation)
      )
    )
      throw new AppException({
        code: ErrorCodes.operationConflict,
        msg: '该创作对话仍有其它未结束操作，请先回复、恢复或取消'
      })
  }

  async requireCurrentBaseline(
    execution: SceneGenerationExecution
  ): Promise<SceneGenerationExecution> {
    const source = await this.deps.input.locateScene({
      projectId: execution.projectId,
      sceneId: execution.sceneId
    })
    const inspected = { ...execution, source }
    requireAcceptable(
      inspected,
      await this.deps.versions.inspectBaseline(inspected),
      undefined,
      this.deps.domain
    )
    return inspected
  }

  async requestPause(execution: SceneGenerationExecution): Promise<void> {
    await this.deps.workflowControl?.requestPauseAtSafeCheckpoint(execution)
  }

  subscribeRenderProgress(
    scope: SceneGenerationScope,
    publish: (event: SceneGenerationRenderProgressEvent) => void
  ): () => void {
    return subscribeProgress(scope, publish)
  }

  startExecution(
    execution: SceneGenerationExecution,
    workflowExecution: (runtime: SceneGenerationRuntime) => Promise<SceneGenerationWorkflowOutcome>,
    restore: boolean,
    cancelled = false
  ): void {
    const active: ActiveSceneGeneration = { execution, controller: new AbortController() }
    if (cancelled) active.controller.abort()
    this.activeExecutions.set(operationKey(execution), active)
    this.deps.dispatch(() => this.run.execute(active, workflowExecution, restore), {
      operationId: execution.operationId,
      projectId: execution.projectId
    })
  }

  writeExecution(
    execution: SceneGenerationExecution
  ): Promise<{ execution: SceneGenerationExecution; canContinue: boolean | undefined }> {
    return this.run.writeExecution(execution)
  }

  completeExecution(
    active: ActiveSceneGeneration,
    commitId: string,
    persist: (
      patch: Partial<SceneGenerationExecution>
    ) => Promise<SceneGenerationExecution> = async (patch) => {
      await this.run.updateExecution(active, patch)
      return active.execution
    }
  ): Promise<void> {
    return this.commit.completeExecution(active, commitId, this.run, persist)
  }

  recoverFailure(
    active: ActiveSceneGeneration,
    originalError: unknown,
    cancelled: boolean,
    serialized: boolean
  ): Promise<void> {
    return this.recovery.recoverFailure(active, originalError, cancelled, serialized, this.run)
  }
}
