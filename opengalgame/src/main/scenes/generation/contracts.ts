import type {
  SceneGenerationCandidate,
  SceneGenerationExecution,
  SceneGenerationCheckpoint,
  SceneGenerationRuntime,
  SceneGenerationWorkflowOutcome,
  SceneGenerationWorkspace,
  SceneGenerationBaseline,
  SceneGenerationCommitState,
  SceneGenerationVersionFacts
} from './state'
import type {
  EditSceneGenerationCandidateInput,
  CloseSceneGenerationCandidatePreview,
  OpenSceneGenerationCandidatePreview,
  ListSceneGenerationHistoryForScene,
  SceneGenerationScope,
  SceneGenerationThread,
  ListSceneGenerationHistory,
  ReadSceneGenerationCheckpoint,
  ForkSceneGeneration,
  SceneGenerationInputs,
  SceneInputSelection
} from '@shared/sceneGenerationRequest'
import type { SceneSourceLocation } from '@main/scenes/SceneSourceLocation'
import { AppException } from '@common/errors/AppException'
import { ErrorCodes } from '@common/errors/ErrorCodes'
import type {
  SceneGenerationCandidatePreviewEvent,
  SceneGenerationCandidatePreviewListener,
  SceneGenerationCandidatePreview
} from '@shared/sceneGenerationRender'
import type {
  SceneGenerationHistory,
  SceneGenerationRepairSource
} from '@shared/sceneGenerationView'
import type { ProjectWorkspace } from '@shared/projects'
/* src/modules/scene-generation/ports/SceneArtifactGateway.ts */

export interface SceneArtifactGateway {
  writeCandidateFiles(
    execution: SceneGenerationExecution,
    request: EditSceneGenerationCandidateInput
  ): Promise<{ candidateSnapshotId: string }>

  readCandidate(
    execution: SceneGenerationExecution,
    candidateSnapshotId: string
  ): Promise<SceneGenerationCandidate>
  /**
   * 比较候选所有真实字节与不可变修订，禁止用旧校验提交新内容。
   * @throws {AppException} 修订缺失或当前工作区内容与修订不一致。
   */
  verifyRevision(execution: SceneGenerationExecution, candidateSnapshotId: string): Promise<void>

  saveCandidateRevision(
    execution: SceneGenerationExecution
  ): Promise<{ candidateSnapshotId: string }>
}

/* src/modules/scene-generation/ports/SceneCandidatePreviewGateway.ts */

export interface SceneCandidatePreviewGateway {
  openPublishedCandidatePreview(
    request: OpenSceneGenerationCandidatePreview,
    context: CandidatePreviewOpenContext
  ): Promise<SceneGenerationCandidatePreviewOpen>

  closeCandidatePreview(request: CloseSceneGenerationCandidatePreview): Promise<void>

  invalidateCandidatePreviewSessions(scope: {
    projectId: string
    sceneId: string
    operationId: string
    candidateSnapshotId?: string
  }): Promise<void>

  close(): Promise<void>

  subscribeCandidatePreviewEvents(listener: SceneGenerationCandidatePreviewListener): () => void

  readCandidatePreviewEvent(
    previewSessionId: string
  ): SceneGenerationCandidatePreviewEvent | undefined
}

export type SceneGenerationCandidatePreviewOpen = {
  readonly preview: SceneGenerationCandidatePreview
  readonly stage: Promise<void>
}

export type CandidatePreviewOpenContext = {
  readonly entryFile: string
  readonly sceneName: string
}

export function candidatePreviewOpenContext(
  source: SceneSourceLocation
): CandidatePreviewOpenContext {
  const directory = source.sceneDirectory.replaceAll('\\', '/').replace(/\/+$/, '')
  const entry = source.entryFile.replaceAll('\\', '/').replace(/^\/+/, '')
  const entryFile = entry.includes('/') ? entry : directory === '' ? entry : `${directory}/${entry}`
  const fileName = entryFile.slice(entryFile.lastIndexOf('/') + 1)
  const extension = fileName.lastIndexOf('.')
  const sceneName = extension > 0 ? fileName.slice(0, extension) : fileName
  if (entryFile.trim() === '' || sceneName.trim() === '') {
    throw new AppException({ code: ErrorCodes.invalidRequest, msg: '候选预览入口无效' })
  }
  return { entryFile, sceneName }
}

/* src/modules/scene-generation/ports/SceneGenerationExecutionRepository.ts */

export interface SceneGenerationExecutionRepository {
  readExecution(scope: SceneGenerationScope): Promise<SceneGenerationExecution | null>

  findActiveExecution(scope: SceneGenerationThread): Promise<SceneGenerationExecution | null>

  createExecution(execution: SceneGenerationExecution): Promise<SceneGenerationExecution>

  writeExecution(execution: SceneGenerationExecution): Promise<SceneGenerationExecution>

  listSceneExecutions(
    request: ListSceneGenerationHistoryForScene
  ): Promise<readonly SceneGenerationExecution[]>

  /**
   * 只读列出本工程全部操作，供工程打开时的已受理取消清理使用。
   * 不扫描其它工程，也不隐式修复或写回执行状态。
   * @throws {AppException} 工程身份不合法或读取失败。
   */
  listProjectExecutions(projectId: string): Promise<readonly SceneGenerationExecution[]>

  findLatestSceneExecution(
    projectId: string,
    sceneId: string
  ): Promise<SceneGenerationExecution | null>
}

/* src/modules/scene-generation/ports/SceneGenerationForkSourceEvidence.ts */

/**
 * 建分叉时从权威来源检查点与不可变修订捕获的历史证据。
 * 字段来自来源检查点和 Git 提交，不是分叉记录的自述；后续重新核对时不读取
 * 来源操作当前的可变检查点/候选。
 */
export interface ForkSourceEvidence {
  readonly version: 1
  /** 证据所属的新分叉操作。 */
  readonly operationId: string
  readonly projectId: string
  readonly sceneId: string
  readonly threadId: string
  /** 来源边界从来源检查点读取，并与分叉记录交叉核对。 */
  readonly sourceOperationId: string
  readonly sourceBranchId: string
  readonly checkpointId: string
  readonly candidateSnapshotId: string
  readonly checkpointKind: ForkSourceCheckpointKind
  /** 捕获时来源检查点完整内容的摘要；证明当时确实读到该边界。 */
  readonly checkpointDigest: string
  /** 捕获时来源输入快照摘要；未更换输入的分叉必须继续匹配。 */
  readonly inputSnapshotDigest: string
  /** 候选修订在捕获时的不可变 Git 事实。 */
  readonly revision: ForkSourceRevisionEvidence
  /** 本文档除自身外内容的摘要，用于识别损坏或被替换的证据。 */
  readonly digest: string
}

export interface ForkSourceRevisionEvidence {
  readonly revisionId: string
  readonly treeId: string
  readonly parentRevisionIds: readonly string[]
}

export type ForkSourceCheckpointKind = 'pi-review' | 'legacy'

export type ForkSourceVerification =
  | { readonly ok: true; readonly evidence: ForkSourceEvidence }
  | { readonly ok: false; readonly reason: string }

/**
 * 分叉来源证据的写入与独立核对。捕获只发生一次；核对失败只返回原因，
 * 由调用方保留现场，不清理工作区或改写候选。
 * 证据与捕获标记均缺失时不自动补证：没有独立事实证明该分叉在捕获机制上线前创建
 * 并选定该来源，旧检查点或持久 fork 指针都不能单独自证。所有缺失/损坏证据均保持
 * 现场待核对，不覆盖、不清理。
 */
export interface SceneGenerationForkSourceEvidence {
  /**
   * 从创建分叉时的权威检查点和不可变修订捕获证据。
   * @throws {AppException} 来源身份、候选或修订不可证明，或已有不一致证据。
   */
  capture(execution: SceneGenerationExecution, checkpoint: SceneGenerationCheckpoint): Promise<void>

  /**
   * 独立核对证据与当前分叉执行；不读取来源操作当前检查点。
   * @param revisionId - 指定时必须正是被证明的父修订。
   */
  verify(execution: SceneGenerationExecution, revisionId?: string): Promise<ForkSourceVerification>
}

/* src/modules/scene-generation/ports/SceneGenerationHistoryReader.ts */

export interface SceneGenerationHistoryReader {
  listHistory(request: ListSceneGenerationHistory): Promise<SceneGenerationHistory>

  readCheckpoint(request: ReadSceneGenerationCheckpoint): Promise<SceneGenerationCheckpoint>
}

/* src/modules/scene-generation/ports/SceneGenerationMemoryGateway.ts */

export interface SceneGenerationMemoryGateway {
  clearMemory(scope: SceneGenerationThread): Promise<void>
}

/* src/modules/scene-generation/ports/SceneGenerationProductionContext.ts */

export interface SceneGenerationProductionContext {
  resolveRegisteredScene(scene: {
    projectId: string
    sceneId: string
  }): Promise<SceneSourceLocation>
}

/* src/modules/scene-generation/ports/SceneGenerationSceneHistoryReader.ts */

export interface SceneGenerationSceneHistoryReader {
  listSceneExecutions(
    request: ListSceneGenerationHistoryForScene
  ): Promise<readonly SceneGenerationExecution[]>
}

/* src/modules/scene-generation/ports/SceneGenerationWorkflow.ts */

/**
 * 当前执行器实际具备的继续能力。
 * 应用在展示动作、写入回复或创建恢复操作前必须据此收窄；缺失即视为不支持。
 */
export interface SceneGenerationWorkflowCapabilities {
  /** 能否从检查点继续未完成执行。 */
  readonly resume: boolean
  /** 能否请求安全暂停并保留可继续的检查点。 */
  readonly pause: boolean
  /** 能否处理审阅/补充等人工回复并继续同一操作。 */
  readonly continueInteraction: boolean
  /** 能否从历史检查点创建新分支。 */
  readonly fork: boolean
}

export interface SceneGenerationWorkflow {
  /**
   * 当前实现实际具备的继续能力。展示和持久化前先查询，不把未实现能力当成可用。
   */
  capabilities(): SceneGenerationWorkflowCapabilities

  /**
   * 失败、取消或中断终结时使用的只读操作边界标识。
   * 应用不解释其格式，只保证历史仍能按原操作身份找到该边界。
   */
  checkpointIdFor(execution: SceneGenerationExecution): string

  executeGeneration(runtime: SceneGenerationRuntime): Promise<SceneGenerationWorkflowOutcome>

  resumeGeneration(runtime: SceneGenerationRuntime): Promise<SceneGenerationWorkflowOutcome>

  continueInteraction(runtime: SceneGenerationRuntime): Promise<SceneGenerationWorkflowOutcome>

  forkGeneration(
    runtime: SceneGenerationRuntime,
    request: ForkSceneGeneration
  ): Promise<SceneGenerationWorkflowOutcome>
}

/* src/modules/scene-generation/ports/SceneGenerationWorkflowControl.ts */

export interface SceneGenerationWorkflowControl {
  requestPauseAtSafeCheckpoint(execution: SceneGenerationExecution): Promise<void>
  /**
   * 提交已完成后丢弃可提交结果留下的暂停边界。
   * 只清理当前操作的边界，不改变执行记录或候选修订。
   */
  clearPauseBoundary(execution: SceneGenerationExecution): Promise<void>
}

/* src/modules/scene-generation/ports/SceneGenerationWorkspaceGateway.ts */

export interface SceneGenerationWorkspaceGateway {
  createWorkspace(execution: SceneGenerationExecution): Promise<SceneGenerationWorkspace>

  restoreWorkspace(
    execution: SceneGenerationExecution,
    candidateSnapshotId?: string
  ): Promise<SceneGenerationWorkspace & { candidateSnapshotId?: string }>

  /**
   * 只核对已物化的修复输入是否仍等于来源不可变草稿；不创建目录、不写文件。
   * 用于写入恢复门之前把“已证明的修复输入”与“候选写入”分开。
   * @returns 本操作可复用的输入修订与工作区；证据不足时为 undefined。
   */
  proveRepairInput(
    execution: SceneGenerationExecution,
    source: SceneGenerationRepairSource
  ): Promise<(SceneGenerationWorkspace & { candidateSnapshotId: string }) | undefined>

  /**
   * 把来源线程的不可变候选复制到本操作工作区，作为修复输入。
   * 来源草稿已存在且逐字节一致时复用本操作的可变工作区与已发布修订，
   * 不重复建目录，也不清理无法证明的现场；返回的修订属于本线程。
   * @throws {AppException | SceneGenerationWriteOutcomeUnknown} 来源修订不可读、身份不匹配、
   * 既有现场与来源不一致或复制失败。
   */
  materializeRepairInput(
    execution: SceneGenerationExecution,
    source: SceneGenerationRepairSource
  ): Promise<SceneGenerationWorkspace & { candidateSnapshotId: string }>

  discardWorkspace(execution: SceneGenerationExecution): Promise<void>
}

/* src/modules/scene-generation/ports/SceneGenerationWriteRecovery.ts */

/**
 * 候选写入恢复结论。调用方只按结论处理，不从错误文案推断写入资格。
 */
export type SceneCandidateWriteRecoveryResult =
  | { readonly outcome: 'notApplicable' }
  | {
      readonly outcome: 'proven'
      readonly candidateSnapshotId: string
      /** 本次是否为原 started 记录补写了唯一的 completed。 */
      readonly settled: boolean
      /** 证明的是写后读取边界；进入运行时应保留 reading 阶段。 */
      readonly carryReadingStage: boolean
      /** 原检查点不再指向本次证明的候选；继续前必须按新候选重新判定。 */
      readonly checkpointSuperseded: boolean
    }
  | {
      readonly outcome: 'unprovable'
      readonly reason: string
      /** 仍属于本操作且可证明的当前工作区修订；只用于保留只读事实。 */
      readonly candidateSnapshotId?: string
      /** 证明失败的原始分类，交给失败事实与诊断引用，不丢失根因。 */
      readonly cause?: unknown
    }

/**
 * 在重建或改写候选工作区之前，按副作用账本、不可变修订归属和实际工作区内容
 * 证明当前候选来自本操作的哪一次写入。证明后先把候选绑定到执行记录，再为原
 * started 记录补一次 completed；不调用模型、不保存新修订、不写正式作品。
 */
export interface SceneGenerationWriteRecovery {
  /**
   * @param bindCandidate - 先用独立证据把候选绑定到执行记录；实现必须在补写完成回执前调用。
   *   调用方只做执行记录写入，不重写文件、不保存修订。
   */
  recoverCandidateWrite(
    execution: SceneGenerationExecution,
    bindCandidate: (candidateSnapshotId: string) => Promise<void>
  ): Promise<SceneCandidateWriteRecoveryResult>
}

/* src/modules/scene-generation/ports/SceneInputGateway.ts */

export interface SceneInputGateway {
  locateScene(scene: { projectId: string; sceneId: string }): Promise<SceneSourceLocation>

  readInputs(
    source: SceneSourceLocation,
    selection: SceneInputSelection
  ): Promise<SceneGenerationInputs>
}

/* src/modules/scene-generation/ports/SceneVersionGateway.ts */

export interface SceneVersionGateway {
  readBaseline(source: SceneSourceLocation): Promise<SceneGenerationBaseline>

  ensureWorkspace(projectId: string): Promise<ProjectWorkspace>

  inspectBaseline(execution: SceneGenerationExecution): Promise<SceneGenerationVersionFacts>

  commitCandidate(
    execution: SceneGenerationExecution,
    candidate: SceneGenerationCandidate,
    requireVersion: (facts: SceneGenerationVersionFacts) => void
  ): Promise<{ commitId: string }>

  readOperationCommit(execution: SceneGenerationExecution): Promise<SceneGenerationCommitState>

  rollbackCandidate(
    execution: SceneGenerationExecution,
    commitId: string
  ): Promise<{ rollbackCommitId: string }>
}
