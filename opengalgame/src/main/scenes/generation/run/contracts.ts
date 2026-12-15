import type { SceneGenerationExecution } from '@main/scenes/generation/state'
import type {
  SceneArtifactGateway,
  SceneCandidatePreviewGateway,
  SceneGenerationExecutionRepository,
  SceneGenerationForkSourceEvidence,
  SceneGenerationHistoryReader,
  SceneGenerationMemoryGateway,
  SceneGenerationWorkflow,
  SceneGenerationWorkspaceGateway,
  SceneGenerationWriteRecovery,
  SceneInputGateway,
  SceneVersionGateway,
  SceneGenerationWorkflowControl
} from '@main/scenes/generation/contracts'
import type { SceneGenerationProgress } from '@shared/sceneGenerationView'
import type { SceneGenerationDomain } from '@main/scenes/generation/run/domain'
/**
 * 装配层向生成编排注入的全部能力。只有真正使用这些端口的动作才接收整个集合；
 * 提交与恢复动作按各自需要接收下方的窄接口。
 */
export interface SceneGenerationDependencies {
  readonly domain: SceneGenerationDomain
  readonly input: SceneInputGateway
  readonly workflow: SceneGenerationWorkflow
  readonly executions: SceneGenerationExecutionRepository
  readonly history: SceneGenerationHistoryReader
  readonly memory: SceneGenerationMemoryGateway
  readonly workspace: SceneGenerationWorkspaceGateway
  readonly artifacts: SceneArtifactGateway
  readonly versions: SceneVersionGateway
  /** 恢复运行前按账本、修订归属和实际工作区证明候选写入。 */
  readonly writeRecovery: SceneGenerationWriteRecovery
  /**
   * 分叉来源不可变证据。未装配时应用拒绝创建或重开分叉；
   * 不影响普通生成、修复与恢复。
   */
  readonly forkSourceEvidence?: SceneGenerationForkSourceEvidence
  /**
   * 可信装配给出的活跃执行期限（毫秒）。不进入请求、IPC 或操作指纹；
   * 省略表示本次装配不安排定时中止，预算边界检查仍然生效。
   */
  readonly activeLimitMs?: number
  readonly workflowControl?: SceneGenerationWorkflowControl
  readonly candidatePreview?: SceneCandidatePreviewGateway
  readonly nextId: () => string
  readonly now: () => number
  readonly dispatch: (
    execution: () => Promise<void>,
    identity: SceneGenerationDispatchIdentity
  ) => void
  readonly publishProgress: (progress: SceneGenerationProgress) => void
}

export interface SceneGenerationDispatchIdentity {
  readonly operationId: string
  readonly projectId: string
}

export interface ActiveSceneGeneration {
  execution: SceneGenerationExecution
  readonly controller: AbortController
}

/** 运行、提交与恢复共用的执行记录写入能力。 */
export interface GenerationExecutionWriter {
  updateExecution(
    active: ActiveSceneGeneration,
    patch: Partial<SceneGenerationExecution>
  ): Promise<void>
}

/** 提交收尾所需：持久记录完成结果，并清理已提交结果留下的恢复边界。 */
export interface GenerationCompletionPersistence extends GenerationExecutionWriter {
  clearPauseBoundary(execution: SceneGenerationExecution): Promise<void>
}

/** 正式提交所需：先在同一串行段裁决暂停与提交，再执行不可撤销提交。 */
export interface GenerationCommitPersistence extends GenerationCompletionPersistence {
  enterCommitGate(
    active: ActiveSceneGeneration,
    preview: SceneGenerationExecution['preview'],
    signal: AbortSignal
  ): Promise<boolean>
}

/** 失败/取消结算所需：串行更新执行记录，并在未持锁时直接写入完整记录。 */
export interface GenerationRecoveryPersistence extends GenerationCompletionPersistence {
  writeExecution(execution: SceneGenerationExecution): Promise<{
    execution: SceneGenerationExecution
    canContinue: boolean | undefined
  }>
}

/** 运行编排对提交动作的最小依赖。 */
export interface GenerationCommitAction {
  commitGeneration(
    active: ActiveSceneGeneration,
    signal: AbortSignal,
    persistence: GenerationCommitPersistence
  ): Promise<'committed' | 'paused'>
}

/** 运行编排对恢复动作的最小依赖。 */
export interface GenerationRecoveryAction {
  recoverFailure(
    active: ActiveSceneGeneration,
    originalError: unknown,
    cancelled: boolean,
    serialized: boolean,
    persistence: GenerationRecoveryPersistence
  ): Promise<void>
}
