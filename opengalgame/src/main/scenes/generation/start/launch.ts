import type {
  ForkSceneGenerationFromHistory,
  RetrySceneGenerationRepair,
  StartSceneGeneration
} from '@shared/sceneGenerationRequest'
import type {
  SceneGenerationFork,
  SceneGenerationRenderStatus
} from '@shared/sceneGenerationRender'
import type { SceneGenerationExecution } from '@main/scenes/generation/state'
import { AppException } from '@common/errors/AppException'
import { ErrorCodes } from '@common/errors/ErrorCodes'
import { toRenderStatus } from '@main/scenes/generation/query/renderProjection'
import type {
  SceneGenerationContext,
  RunSceneGeneration
} from '@main/scenes/generation/run/application'
import { RunSceneGenerationRepair } from './retry'
import type {
  SceneGenerationCoordinator,
  SceneGenerationDependencies
} from '@main/scenes/generation/run/coordinator'
import type { SceneGenerationRenderDependencies } from '../query/render'
import { SceneCanvasErrorCodes } from '@shared/sceneCanvasErrorCodes'
import { ProjectErrorCodes } from '@shared/projects'
import { SceneGenerationErrorCodes } from '@common/errors/SceneGenerationErrorCodes'
import { requireNoActiveGeneration } from '@main/scenes/generation/policies'
import { requireLaunchIdentity } from './requestGuards'
export class LaunchSceneGeneration {
  private readonly context: SceneGenerationContext
  private readonly start: BeginSceneGeneration
  private readonly retryRepair: RunSceneGenerationRepair

  constructor(
    deps: SceneGenerationDependencies,
    renderDeps: SceneGenerationRenderDependencies,
    private readonly generation: RunSceneGeneration,
    coordinator: SceneGenerationCoordinator
  ) {
    this.context = { deps, coordinator }
    this.start = new BeginSceneGeneration(this.context, renderDeps, generation)
    this.retryRepair = new RunSceneGenerationRepair(this.context, renderDeps, generation)
  }

  async startSceneGeneration(
    request: StartSceneGeneration
  ): Promise<SceneGenerationRenderStatus> {
    return this.start.startSceneGeneration(request)
  }

  async retrySceneGenerationRepair(
    request: RetrySceneGenerationRepair
  ): Promise<SceneGenerationRenderStatus> {
    return this.retryRepair.retrySceneGenerationRepair(request)
  }

  /**
   * 应用服务负责重新证明来源；这里只生成新操作身份，并在返回界面前再次核对
   * 新执行记录确实绑定到请求的来源分支与检查点。来源摘要来自同一次应用读取。
   */
  async forkSceneGeneration(
    request: ForkSceneGenerationFromHistory
  ): Promise<SceneGenerationFork> {
    const operationId = this.context.deps.nextId()
    const fork = await this.generation.forkSceneGeneration({
      projectId: request.projectId,
      sceneId: request.sceneId,
      threadId: request.threadId,
      branchId: request.branchId,
      checkpointId: request.checkpointId,
      operationId,
      policy: request.policy
    })
    const execution = await this.context.deps.executions.readExecution({
      projectId: request.projectId,
      sceneId: request.sceneId,
      operationId
    })
    if (!execution || !forkBindsSource(execution, request)) {
      throw new AppException({
        code: ErrorCodes.operationConflict,
        msg: '分叉没有绑定来源历史，已保留原分支'
      })
    }
    return {
      status: toRenderStatus(execution, false, this.context.deps.workflow.capabilities(), true),
      source: fork.forkFrom
    }
  }
}

/** 新操作必须停在新分支，并在持久记录里指向请求的来源线程、分支和检查点。 */
function forkBindsSource(
  execution: SceneGenerationExecution,
  request: ForkSceneGenerationFromHistory
): boolean {
  const fork = execution.fork
  return (
    fork !== undefined &&
    fork.projectId === request.projectId &&
    fork.threadId === request.threadId &&
    fork.branchId === request.branchId &&
    fork.checkpointId === request.checkpointId &&
    execution.branchId !== request.branchId &&
    fork.candidateSnapshotId !== undefined
  )
}


export async function saveLaunchArrangement(
  deps: SceneGenerationDependencies,
  renderDeps: SceneGenerationRenderDependencies,
  snapshot: StartSceneGeneration
): Promise<{ arrangementVersion: string }> {
  let workspace
  try {
    workspace = await deps.versions.ensureWorkspace(snapshot.projectId)
  } catch (error) {
    if (error instanceof AppException && error.code === ProjectErrorCodes.workspaceNotReady) {
      throw new AppException({
        code: ProjectErrorCodes.workspaceNotReady,
        msg: '工程初始化未完成，请重新构建',
        cause: error
      })
    }
    throw error
  }
  if (workspace.sceneId !== snapshot.sceneId || workspace.canvasId !== snapshot.canvasId) {
    throw new AppException({
      code: SceneCanvasErrorCodes.identityMismatch,
      msg: '当前场景画布身份不一致'
    })
  }
  const arrangement = await renderDeps.readCurrentArrangement(snapshot)
  if (!arrangement) {
    throw new AppException({
      code: SceneCanvasErrorCodes.targetMissing,
      msg: '当前场景画布没有可保存的编排'
    })
  }
  if (
    arrangement.projectId !== snapshot.projectId ||
    arrangement.sceneId !== snapshot.sceneId ||
    arrangement.canvasId !== snapshot.canvasId
  ) {
    throw new AppException({
      code: SceneCanvasErrorCodes.identityMismatch,
      msg: '当前场景画布身份不一致'
    })
  }
  try {
    await renderDeps.saveArrangement({
      projectId: snapshot.projectId,
      sceneId: snapshot.sceneId,
      canvasId: snapshot.canvasId,
      reason: 'beforeGeneration',
      arrangement
    })
  } catch (error) {
    if (error instanceof AppException) throw error
    throw new AppException({
      code: SceneCanvasErrorCodes.commitUnknown,
      msg: '编排提交结果尚未查明',
      cause: error
    })
  }
  const saved = await renderDeps.canvasVersions.readArrangementVersion(snapshot)
  if (
    saved.projectId !== snapshot.projectId ||
    saved.sceneId !== snapshot.sceneId ||
    saved.canvasId !== snapshot.canvasId ||
    saved.arrangementVersion.trim() === ''
  ) {
    throw new AppException({
      code: SceneCanvasErrorCodes.commitUnknown,
      msg: '编排提交结果尚未查明'
    })
  }
  return saved
}


export class BeginSceneGeneration {
  constructor(
    private readonly context: SceneGenerationContext,
    private readonly renderDeps: SceneGenerationRenderDependencies,
    private readonly generation: RunSceneGeneration
  ) {}

  async startSceneGeneration(
    request: StartSceneGeneration
  ): Promise<SceneGenerationRenderStatus> {
    const snapshot = structuredClone(request)
    requireLaunchIdentity(snapshot)
    const sceneExecutions = await this.context.deps.executions.listSceneExecutions({
      projectId: snapshot.projectId,
      sceneId: snapshot.sceneId,
      limit: 100
    })
    requireNoActiveGeneration(sceneExecutions)
    const saved = await saveLaunchArrangement(this.context.deps, this.renderDeps, snapshot)
    const source = await this.renderDeps.production.resolveRegisteredScene(snapshot)
    const baseline = await this.context.deps.versions.readBaseline(source)
    if (!baseline.commitId || baseline.lockState === 'unknown') {
      throw new AppException({
        code: SceneGenerationErrorCodes.gitQueryFailed,
        msg: '当前场景状态不明，不能覆盖'
      })
    }
    const inputSnapshot = structuredClone(
      await this.context.deps.input.readInputs(source, {
        canvasId: snapshot.canvasId,
        confirmedControls: snapshot.confirmedControls
      })
    )
    if (inputSnapshot.arrangementVersion !== saved.arrangementVersion) {
      throw new AppException({
        code: SceneCanvasErrorCodes.commitUnknown,
        msg: '保存后的编排版本不一致，不能生成'
      })
    }
    const operationId = this.context.deps.nextId()
    await this.generation.generateScene({
      projectId: snapshot.projectId,
      sceneId: snapshot.sceneId,
      operationId,
      inputs: { canvasId: snapshot.canvasId, confirmedControls: snapshot.confirmedControls },
      policy: snapshot.policy,
      reviewCandidate: true,
      expectedArrangementVersion: saved.arrangementVersion
    })
    const execution = await this.context.deps.executions.readExecution({ ...snapshot, operationId })
    if (!execution || execution.inputSnapshot.arrangementVersion !== saved.arrangementVersion) {
      throw new AppException({
        code: ErrorCodes.operationConflict,
        msg: '生成没有绑定已保存编排版本'
      })
    }
    return toRenderStatus(execution, false, this.context.deps.workflow.capabilities(), true)
  }
}
