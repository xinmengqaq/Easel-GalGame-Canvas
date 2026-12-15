import { randomUUID } from 'node:crypto'
import { isAbsolute, join } from 'node:path'
import { RunSceneGeneration } from '@main/scenes/generation/run/application'
import { PreviewSceneGenerationCandidate } from '@main/scenes/generation/interaction/candidatePreview'
import { ControlSceneGeneration } from '@main/scenes/generation/interaction/control'
import { LaunchSceneGeneration } from '@main/scenes/generation/start/launch'
import {
  QuerySceneGenerationRender,
  type SceneGenerationRenderDependencies
} from '@main/scenes/generation/query/render'
import { QuerySceneGenerationStatus } from '@main/scenes/generation/query/status'
import { RecoverCancelledSceneGeneration } from '@main/scenes/generation/recovery/entry'
import { QuerySceneGenerationHistory } from '@main/scenes/generation/query/history'
import { EditSceneGenerationCandidate } from '@main/scenes/generation/interaction/candidateEdit'
import { ClearSceneGenerationMemory } from '@main/scenes/generation/query/memory'
import {
  SceneGenerationCoordinator,
  type SceneGenerationDependencies,
  type SceneGenerationDispatchIdentity
} from '@main/scenes/generation/run/coordinator'
import type { ConnectionSettingsInfo } from '@main/connections/ConnectionSettings'
import { SceneGenerationDomain } from '@main/scenes/generation/run/domain'
import type { SceneGenerationProgress } from '@shared/sceneGenerationView'
import {
  FileSceneInputGateway,
  type SceneGenerationRegistration
} from '@infrastructure/scene-generation/FileSceneInputGateway'
import { FileSceneGenerationExecutionRepository } from '@main/scenes/generation/run/executionRepository'
import { WebGalSceneGenerationWorkspaceGateway } from '@main/scenes/generation/run/workspace'
import { WebGalSceneArtifactGateway } from '@main/scenes/generation/run/artifacts'
import { ProjectSceneVersionGateway } from '@infrastructure/scene-generation/ProjectSceneVersionGateway'
import { PiSceneGenerationWorkflow } from '@main/scenes/generation/run/pi/workflow'
import { ConfirmedWriteRecovery } from '@main/scenes/generation/recovery/writeRecovery'
import { FileForkSourceEvidenceStore } from '@main/scenes/generation/recovery/forkEvidence'
import type { SceneGenerationWriteRecovery } from '@main/scenes/generation/contracts'
import { WebGalSceneGenerationHistoryReader } from '@main/scenes/generation/query/historyReader'
import { FileSceneGenerationMemoryGateway } from '@main/scenes/generation/query/memoryGateway'
import { AiProjectFileSystem } from '@infrastructure/ai/AiProjectFileSystem'
import {
  assembleAgentExecutionProfile,
  type AgentExecutionOverride
} from '@infrastructure/ai/agentExecutionConfig'
import { PiAgentFactory } from '@main/ai/pi/PiAgentFactory'
import { PiModelFactory } from '@main/ai/pi/PiModelFactory'
import { FilePromptLoader } from '@main/ai/prompts/FilePromptLoader'
import { FileSkillLoader } from '@main/ai/skills/FileSkillLoader'
import type { ManageProjectVersioning } from '@main/project-versioning/ManageProjectVersioning'
import type { ManageProjects } from '@main/projects/ManageProjects'
import { ReadOnlyGenerationCheckpointStore } from '@main/scenes/generation/workflow/checkpoints/ReadOnlyCheckpointStore'
import { LocalSceneSourceReader } from '@infrastructure/scenes/LocalSceneSourceReader'
import { WebgalSceneScriptParser } from '@infrastructure/scenes/WebgalSceneScriptParser'
import { LocalSceneAssetReferenceReader } from '@infrastructure/scenes/LocalSceneAssetReferenceReader'
import { AppException } from '@common/errors/AppException'
import { ErrorCodes } from '@common/errors/ErrorCodes'
import { CanvasArrangementMigration } from '@main/scenes/canvas/adapters/migration/CanvasArrangementMigration'
import { assertUserDirectory } from '@main/config/userDirectory'
export type SceneGenerationBootstrapOptions = {
  userStateRoot: string
  promptRoot: string
  /** 受信技能根；省略时从提示词资源根的相邻 skills 目录读取。 */
  skillsRoot?: string
  registrations?: readonly SceneGenerationRegistration[]
  loadSettings: () => Promise<ConnectionSettingsInfo | null>
  fetcher?: typeof fetch
  /**
   * 内部执行预算覆盖；由可信装配或测试夹具提供，不进入请求、IPC 或操作指纹。
   * 省略时使用 AI 执行配置默认值。
   */
  execution?: AgentExecutionOverride
  dispatch: (job: () => Promise<void>, identity: SceneGenerationDispatchIdentity) => void
  publishProgress: (event: SceneGenerationProgress) => void
  versioning: ManageProjectVersioning
  projects: Pick<ManageProjects, 'ensureProjectWorkspace'>
  render?: SceneGenerationRenderDependencies
}

export type SceneGenerationServices = {
  generation: RunSceneGeneration
  launch?: LaunchSceneGeneration
  renderQuery: QuerySceneGenerationRender
  control: ControlSceneGeneration
  candidatePreview?: PreviewSceneGenerationCandidate
  status: QuerySceneGenerationStatus
  history: QuerySceneGenerationHistory
  candidateEdit: EditSceneGenerationCandidate
  memory: ClearSceneGenerationMemory
  /** 工程打开时结算上次退出遗留的已受理取消；不启动模型或新提交。 */
  recovery: RecoverCancelledSceneGeneration
  close: () => Promise<void>
  ports: {
    input: FileSceneInputGateway
    executions: FileSceneGenerationExecutionRepository
    workspace: WebGalSceneGenerationWorkspaceGateway
    artifacts: WebGalSceneArtifactGateway
    versions: ProjectSceneVersionGateway
    writeRecovery: SceneGenerationWriteRecovery
    workflow: PiSceneGenerationWorkflow
    history: WebGalSceneGenerationHistoryReader
    memory: FileSceneGenerationMemoryGateway
  }
}

export async function createSceneGeneration(
  options: SceneGenerationBootstrapOptions
): Promise<SceneGenerationServices> {
  assertUserDirectory(options.userStateRoot)
  if (![options.userStateRoot, options.promptRoot].every(isAbsolute))
    throw new AppException({
      code: ErrorCodes.invalidConfig,
      msg: '生成状态与资源根必须为绝对路径'
    })
  const stateRoot = join(options.userStateRoot, 'ai')
  const executionProfile = assembleAgentExecutionProfile(
    options.execution === undefined ? {} : { override: options.execution }
  )
  const files = new AiProjectFileSystem(options.userStateRoot)
  const checkpointStore = new ReadOnlyGenerationCheckpointStore(stateRoot)
  const canvasMigration = new CanvasArrangementMigration({
    backupRoot: join(options.userStateRoot, 'migrations', 'scene-canvas')
  })
  const input = new FileSceneInputGateway(
    options.registrations ?? [],
    canvasMigration,
    options.render?.production
  )
  const executions = new FileSceneGenerationExecutionRepository(options.userStateRoot)
  const workspace = new WebGalSceneGenerationWorkspaceGateway(files)
  const domain = new SceneGenerationDomain()
  const artifacts = new WebGalSceneArtifactGateway(
    files,
    new LocalSceneSourceReader(),
    new WebgalSceneScriptParser(),
    new LocalSceneAssetReferenceReader(),
    domain
  )
  const versions = new ProjectSceneVersionGateway(options.versioning, options.projects)
  const history = new WebGalSceneGenerationHistoryReader(
    stateRoot,
    checkpointStore,
    files,
    executions
  )
  // 建分叉时从权威检查点与不可变修订捕获来源证据；重开只核对这份证据。
  const forkSourceEvidence = new FileForkSourceEvidenceStore(stateRoot, files, (request) =>
    history.readCheckpoint(request)
  )
  /** Pi 执行器按操作读取当前连接设置；密钥只进入本次模型运行时闭包。 */
  const agentFactory = new PiAgentFactory(new PiModelFactory(options.loadSettings, options.fetcher))
  const workflow = new PiSceneGenerationWorkflow({
    artifacts,
    versions,
    domain,
    prompts: new FilePromptLoader(options.promptRoot),
    skills: new FileSkillLoader(options.skillsRoot ?? join(options.promptRoot, '..', 'skills')),
    stateRoot,
    ...(options.execution === undefined ? {} : { executionOverride: options.execution }),
    createAgent: () => agentFactory.create(),
    nextId: randomUUID,
    now: Date.now,
    // 分叉重开核对创建时捕获的来源证据；不再读取来源操作当前检查点。
    forkSourceEvidence
  })
  const memory = new FileSceneGenerationMemoryGateway(stateRoot, executions)
  // 分叉父修订恢复按创建时捕获的来源证据与不可变 Git 归属独立证明。
  const writeRecovery = new ConfirmedWriteRecovery(
    stateRoot,
    files,
    artifacts,
    async (execution, revisionId) => (await forkSourceEvidence.verify(execution, revisionId)).ok
  )
  const dependencies: SceneGenerationDependencies = {
    domain,
    input,
    executions,
    workspace,
    artifacts,
    versions,
    writeRecovery,
    forkSourceEvidence,
    workflow,
    history,
    memory,
    workflowControl: workflow,
    activeLimitMs: executionProfile.activeLimitMs,
    candidatePreview: options.render?.preview,
    nextId: randomUUID,
    now: Date.now,
    dispatch: options.dispatch,
    publishProgress: options.publishProgress
  }
  const coordinator = new SceneGenerationCoordinator(dependencies)
  const generation = new RunSceneGeneration(dependencies, coordinator)
  const recovery = new RecoverCancelledSceneGeneration({ deps: dependencies, coordinator })
  const launch = options.render
    ? new LaunchSceneGeneration(dependencies, options.render, generation, coordinator)
    : undefined
  return {
    generation,
    ...(launch ? { launch } : {}),
    // 控制动作不依赖渲染端口；装配后测试和后台入口都能直接请求安全暂停与显式继续。
    control: new ControlSceneGeneration(dependencies, coordinator, generation),
    // 状态、历史发现和进度查询只读持久事实，不需要候选预览运行时。
    renderQuery: new QuerySceneGenerationRender(dependencies, coordinator),
    ...(options.render
      ? {
          candidatePreview: new PreviewSceneGenerationCandidate(
            dependencies,
            options.render,
            coordinator
          )
        }
      : {}),
    status: new QuerySceneGenerationStatus(dependencies, coordinator),
    history: new QuerySceneGenerationHistory(history, executions),
    candidateEdit: new EditSceneGenerationCandidate(
      dependencies,
      coordinator,
      options.render?.preview
    ),
    memory: new ClearSceneGenerationMemory(dependencies, coordinator),
    recovery,
    close: async () => {
      await options.render?.preview.close?.()
    },
    ports: {
      input,
      executions,
      workspace,
      artifacts,
      versions,
      writeRecovery,
      workflow,
      history,
      memory
    }
  }
}
