import type {
  CheckForUpdateRequest,
  DownloadUpdateRequest,
  InstallUpdateRequest,
  ReadUpdateStatusRequest,
  UpdateCheck,
  UpdateStatus
} from '@shared/app-update'
import type { AppearanceSettings, AppearanceSettingsView } from '@shared/appearance'
import type {
  ConnectionSettingsInput,
  ConnectionSettings,
  ConnectionTest,
  ListModels,
  ModelList
} from '@shared/connections'
import type {
  ChooseProjectFiles,
  CopyProjectFile,
  CopyProjectFolder,
  CreateProjectFolder,
  CreateProjectTextFile,
  DeleteProjectFile,
  DeleteProjectFolder,
  ImportProjectFilesInput,
  InspectProjectFiles,
  ListProjectInputSources,
  MoveProjectFile,
  ProjectFileScope,
  ProjectFolderScope,
  ReadProjectFileOperation,
  RecoverProjectFileOperations,
  ReadProjectInputSources,
  ReadProjectMedia,
  RenameProjectFile,
  RenameProjectFolder,
  UpdateProjectTextFileBody,
  ProjectFileOperationRecovery,
  ProjectFileOperationSettlementResult,
  ProjectFilesInspection,
  ProjectFolderDeletionPlan,
  ProjectFolderView,
  ProjectInputCatalogView,
  ImportProjectFilesResult,
  ProjectInputSourceSummaryView,
  ProjectInputSourcesSnapshot,
  ProjectInputSourceView,
  ProjectMedia
} from '@shared/project-files'
import type {
  AttachSceneCanvasRelationRecord,
  BindSceneCanvasFieldCardPreset,
  ConnectSceneCanvasCards,
  CopySceneCanvasCard,
  CreateSceneCanvasFieldCard,
  CreateSceneCanvasPromptCard,
  CreateSceneCanvasSourceCard,
  DeleteSceneCanvasCard,
  DetachSceneCanvasRelationRecord,
  DisconnectSceneCanvasCards,
  EditSceneCanvasCard,
  EditSceneCanvasMediaRole,
  EditSceneCanvasPromptBody,
  EditSceneCanvasRelationName,
  ReadSceneCanvasArrangement as ReadCanvasArrangement,
  SaveSceneCanvasArrangement,
  SceneCanvasArrangementView
} from '@shared/scene-canvas'
import type {
  CreateProject,
  EnsureProjectWorkspace,
  ImportProject,
  ListProjects,
  OpenProject,
  ProjectListPage,
  ProjectProgress,
  ProjectOperationOutcome,
  ProjectSaveLocation,
  ProjectSummary,
  ProjectWorkspaceInspection,
  ProjectWorkspace,
  RenameProject,
  UnregisterProjectRequest,
  UnregisterProjectResult
} from '@shared/projects'
import type {
  ClearVersionHistory,
  ListVersionHistory,
  UndoVersionHistory,
  VersionHistoryClear,
  VersionHistoryPage,
  VersionHistoryUndo
} from '@shared/project-versioning'
import type {
  CloseSceneGenerationCandidatePreview,
  ForkSceneGenerationFromHistory,
  ListSceneGenerationHistoryForScene,
  OpenSceneGenerationCandidatePreview,
  ReadSceneGenerationCheckpoint,
  ReplySceneGenerationInteraction,
  RetrySceneGenerationRepair,
  SceneGenerationResumeRequest,
  SceneGenerationScope,
  StartSceneGeneration
} from '@shared/sceneGenerationRequest'
import type {
  SceneGenerationCandidatePreviewEvent,
  SceneGenerationCandidatePreview,
  SceneGenerationFork,
  SceneGenerationHistoryDetail,
  SceneGenerationHistoryPage,
  SceneGenerationRenderProgressEvent,
  SceneGenerationRenderStatus,
  SceneGenerationVerificationResult
} from '@shared/sceneGenerationRender'
import type { AjaxResult } from '@shared/result'
import type {
  PreviewDialogueDraft,
  ReadDialogueSaveSettlement,
  SaveDialogueChangesInput,
  PreviewDialoguePlayback,
  PreviewSessionRef,
  PreviewSubscriptionRequest,
  ReadCandidatePreview,
  ReadScenePreviewAvailability,
  OpenScenePreview,
  PreparePreviewStage,
  CandidatePreview,
  DialogueSaveSettlement,
  SaveDialogueChangesResult,
  PreviewCommandResult,
  PreviewDraftResult,
  PreviewStageResult,
  ScenePreviewAvailability,
  ScenePreviewSession
} from '@shared/scene-preview'
import type {
  ChooseSceneExportDirectory,
  ExportSavedScene,
  ReadLatestSavedSceneVersion,
  SceneExportDirectoryChoice,
  SavedSceneVersion,
  SceneExportResult
} from '@shared/scene-export'
import type { OpenDirectoryRequest } from '@shared/system-path'

export interface DesktopBridge {
  chooseSaveLocation(): Promise<AjaxResult<ProjectSaveLocation | null>>
  clearSaveLocation(): Promise<AjaxResult<null>>
  createProject(request: CreateProject): Promise<AjaxResult<ProjectOperationOutcome>>
  importProject(request: ImportProject): Promise<AjaxResult<ProjectOperationOutcome>>
  listProjects(request: ListProjects): Promise<AjaxResult<ProjectListPage>>
  openProject(request: OpenProject): Promise<AjaxResult<ProjectSummary>>
  renameProject(request: RenameProject): Promise<AjaxResult<ProjectSummary>>
  unregisterProject(request: UnregisterProjectRequest): Promise<AjaxResult<UnregisterProjectResult>>
  ensureProjectWorkspace(
    request: EnsureProjectWorkspace
  ): Promise<AjaxResult<ProjectWorkspace>>
  inspectProjectWorkspace(
    request: EnsureProjectWorkspace
  ): Promise<AjaxResult<ProjectWorkspaceInspection>>
  inspectProjectFiles(
    request: InspectProjectFiles
  ): Promise<AjaxResult<ProjectFilesInspection>>
  listProjectInputSources(
    request: ListProjectInputSources
  ): Promise<AjaxResult<ProjectInputCatalogView>>
  readProjectInputSources(
    request: ReadProjectInputSources
  ): Promise<AjaxResult<ProjectInputSourcesSnapshot>>
  readProjectMedia(request: ReadProjectMedia): Promise<AjaxResult<ProjectMedia>>
  readSceneCanvasArrangement(
    request: ReadCanvasArrangement
  ): Promise<AjaxResult<SceneCanvasArrangementView | null>>
  createSceneCanvasSourceCard(
    request: CreateSceneCanvasSourceCard
  ): Promise<AjaxResult<SceneCanvasArrangementView>>
  createSceneCanvasPromptCard(
    request: CreateSceneCanvasPromptCard
  ): Promise<AjaxResult<SceneCanvasArrangementView>>
  createSceneCanvasFieldCard(
    request: CreateSceneCanvasFieldCard
  ): Promise<AjaxResult<SceneCanvasArrangementView>>
  editSceneCanvasCard(
    request: EditSceneCanvasCard
  ): Promise<AjaxResult<SceneCanvasArrangementView>>
  editSceneCanvasPromptBody(
    request: EditSceneCanvasPromptBody
  ): Promise<AjaxResult<SceneCanvasArrangementView>>
  bindSceneCanvasFieldCardPreset(
    request: BindSceneCanvasFieldCardPreset
  ): Promise<AjaxResult<SceneCanvasArrangementView>>
  editSceneCanvasMediaRole(
    request: EditSceneCanvasMediaRole
  ): Promise<AjaxResult<SceneCanvasArrangementView>>
  copySceneCanvasCard(
    request: CopySceneCanvasCard
  ): Promise<AjaxResult<SceneCanvasArrangementView>>
  deleteSceneCanvasCard(
    request: DeleteSceneCanvasCard
  ): Promise<AjaxResult<SceneCanvasArrangementView>>
  connectSceneCanvasCards(
    request: ConnectSceneCanvasCards
  ): Promise<AjaxResult<SceneCanvasArrangementView>>
  disconnectSceneCanvasCards(
    request: DisconnectSceneCanvasCards
  ): Promise<AjaxResult<SceneCanvasArrangementView>>
  editSceneCanvasRelationName(
    request: EditSceneCanvasRelationName
  ): Promise<AjaxResult<SceneCanvasArrangementView>>
  attachSceneCanvasRelationRecord(
    request: AttachSceneCanvasRelationRecord
  ): Promise<AjaxResult<SceneCanvasArrangementView>>
  detachSceneCanvasRelationRecord(
    request: DetachSceneCanvasRelationRecord
  ): Promise<AjaxResult<SceneCanvasArrangementView>>
  saveSceneCanvasArrangement(request: SaveSceneCanvasArrangement): Promise<AjaxResult<null>>
  chooseProjectFiles(request?: ChooseProjectFiles): Promise<AjaxResult<readonly string[] | null>>
  importProjectFiles(request: ImportProjectFilesInput): Promise<AjaxResult<ImportProjectFilesResult>>
  openProjectFile(request: ProjectFileScope): Promise<AjaxResult<null>>
  renameProjectFile(request: RenameProjectFile): Promise<AjaxResult<ProjectInputSourceSummaryView>>
  deleteProjectFile(request: DeleteProjectFile): Promise<AjaxResult<null>>
  createProjectTextFile(
    request: CreateProjectTextFile
  ): Promise<AjaxResult<ProjectInputSourceSummaryView>>
  updateProjectTextFileBody(
    request: UpdateProjectTextFileBody
  ): Promise<AjaxResult<ProjectInputSourceView>>
  createProjectFolder(request: CreateProjectFolder): Promise<AjaxResult<ProjectFolderView>>
  copyProjectFile(request: CopyProjectFile): Promise<AjaxResult<ProjectInputSourceSummaryView>>
  moveProjectFile(request: MoveProjectFile): Promise<AjaxResult<ProjectInputSourceSummaryView>>
  copyProjectFolder(request: CopyProjectFolder): Promise<AjaxResult<ProjectFolderView>>
  renameProjectFolder(request: RenameProjectFolder): Promise<AjaxResult<ProjectFolderView>>
  readProjectFolderDeletionPlan(
    request: ProjectFolderScope
  ): Promise<AjaxResult<ProjectFolderDeletionPlan>>
  deleteProjectFolder(request: DeleteProjectFolder): Promise<AjaxResult<null>>
  readProjectFileOperation(
    request: ReadProjectFileOperation
  ): Promise<AjaxResult<ProjectFileOperationSettlementResult>>
  recoverProjectFileOperations(
    request: RecoverProjectFileOperations
  ): Promise<AjaxResult<readonly ProjectFileOperationRecovery[]>>
  pathForDroppedFile(file: File): Promise<AjaxResult<string>>
  readAppearance(): Promise<AjaxResult<AppearanceSettingsView>>
  saveAppearance(request: AppearanceSettings): Promise<AjaxResult<AppearanceSettingsView>>
  getSettingsSummary(): Promise<AjaxResult<ConnectionSettings | null>>
  testConnection(request: ConnectionSettingsInput): Promise<AjaxResult<ConnectionTest>>
  saveSettings(request: ConnectionSettingsInput): Promise<AjaxResult<ConnectionSettings>>
  listModels(request: ListModels): Promise<AjaxResult<ModelList>>
  listVersionHistory(request: ListVersionHistory): Promise<AjaxResult<VersionHistoryPage>>
  undoVersionHistoryEntry(request: UndoVersionHistory): Promise<AjaxResult<VersionHistoryUndo>>
  clearVersionHistory(request: ClearVersionHistory): Promise<AjaxResult<VersionHistoryClear>>
  onProjectProgress(listener: (progress: ProjectProgress) => void): () => void
  startSceneGeneration(
    request: StartSceneGeneration
  ): Promise<AjaxResult<SceneGenerationRenderStatus>>
  retrySceneGenerationRepair(
    request: RetrySceneGenerationRepair
  ): Promise<AjaxResult<SceneGenerationRenderStatus>>
  getSceneGenerationStatus(
    request: SceneGenerationScope
  ): Promise<AjaxResult<SceneGenerationRenderStatus>>
  getLatestSceneGeneration(request: {
    projectId: string
    sceneId: string
  }): Promise<AjaxResult<SceneGenerationRenderStatus | null>>
  replySceneGeneration(
    request: ReplySceneGenerationInteraction
  ): Promise<AjaxResult<SceneGenerationRenderStatus>>
  pauseSceneGeneration(
    request: SceneGenerationScope
  ): Promise<AjaxResult<SceneGenerationRenderStatus>>
  /**
   * 共享既有恢复通道：普通检查点、无检查点继续、提交后清理和待核对结果核对
   * 都走这里，不新增 preload 方法或通道。`recovery: 'verify'` 返回核对信封。
   */
  resumeSceneGeneration(
    request: SceneGenerationResumeRequest
  ): Promise<AjaxResult<SceneGenerationRenderStatus | SceneGenerationVerificationResult>>
  cancelSceneGeneration(
    request: SceneGenerationScope
  ): Promise<AjaxResult<SceneGenerationRenderStatus>>
  listSceneGenerationHistory(
    request: ListSceneGenerationHistoryForScene
  ): Promise<AjaxResult<SceneGenerationHistoryPage>>
  readSceneGenerationCheckpoint(
    request: ReadSceneGenerationCheckpoint
  ): Promise<AjaxResult<SceneGenerationHistoryDetail>>
  /** 从 AI 历史创建新分支；只交来源身份和已批准策略。 */
  forkSceneGeneration(
    request: ForkSceneGenerationFromHistory
  ): Promise<AjaxResult<SceneGenerationFork>>
  openSceneGenerationPreview(
    request: OpenSceneGenerationCandidatePreview
  ): Promise<AjaxResult<SceneGenerationCandidatePreview>>
  closeSceneGenerationPreview(
    request: CloseSceneGenerationCandidatePreview
  ): Promise<AjaxResult<null>>
  subscribeSceneGenerationProgress(
    request: SceneGenerationScope & { threadId: string; branchId: string }
  ): Promise<AjaxResult<null>>
  onSceneGenerationProgress(
    listener: (progress: SceneGenerationRenderProgressEvent) => void
  ): () => void
  readScenePreviewAvailability(
    request: ReadScenePreviewAvailability
  ): Promise<AjaxResult<ScenePreviewAvailability>>
  openScenePreview(request: OpenScenePreview): Promise<AjaxResult<ScenePreviewSession>>
  preparePreviewStage(request: PreparePreviewStage): Promise<AjaxResult<PreviewStageResult>>
  previewDialogueDraft(request: PreviewDialogueDraft): Promise<AjaxResult<PreviewDraftResult>>
  saveDialogueChanges(request: SaveDialogueChangesInput): Promise<AjaxResult<SaveDialogueChangesResult>>
  readDialogueSaveSettlement(
    request: ReadDialogueSaveSettlement
  ): Promise<AjaxResult<DialogueSaveSettlement>>
  selectPreviewDialogue(
    request: PreviewDialoguePlayback
  ): Promise<AjaxResult<PreviewCommandResult>>
  playPreviousDialogue(
    request: PreviewDialoguePlayback
  ): Promise<AjaxResult<PreviewCommandResult>>
  playNextDialogue(request: PreviewDialoguePlayback): Promise<AjaxResult<PreviewCommandResult>>
  closeScenePreview(request: PreviewSessionRef): Promise<AjaxResult<null>>
  subscribeScenePreviewRuntime(request: PreviewSubscriptionRequest): Promise<AjaxResult<null>>
  onScenePreviewRuntime(listener: (event: unknown) => void): () => void
  readCandidatePreview(request: ReadCandidatePreview): Promise<AjaxResult<CandidatePreview>>
  readCandidatePreviewEvent(
    request: ReadCandidatePreview
  ): Promise<AjaxResult<SceneGenerationCandidatePreviewEvent | null>>
  onCandidatePreviewReady(listener: (event: unknown) => void): () => void
  onCandidatePreviewStageFailed(listener: (event: unknown) => void): () => void
  onCandidatePreviewInvalidated(listener: (event: unknown) => void): () => void
  exportSavedScene(request: ExportSavedScene): Promise<AjaxResult<SceneExportResult>>
  readLatestSavedSceneVersion(
    request: ReadLatestSavedSceneVersion
  ): Promise<AjaxResult<SavedSceneVersion | null>>
  chooseSceneExportDirectory(
    request: ChooseSceneExportDirectory
  ): Promise<AjaxResult<SceneExportDirectoryChoice>>
  checkForUpdate(request: CheckForUpdateRequest): Promise<AjaxResult<UpdateCheck>>
  downloadUpdate(request: DownloadUpdateRequest): Promise<AjaxResult<UpdateStatus>>
  installUpdate(request: InstallUpdateRequest): Promise<AjaxResult<null>>
  readUpdateStatus(request: ReadUpdateStatusRequest): Promise<AjaxResult<UpdateStatus>>
  onAppUpdateStatus(listener: (status: UpdateStatus) => void): () => void
  openDirectory(request: OpenDirectoryRequest): Promise<AjaxResult<null>>
}
