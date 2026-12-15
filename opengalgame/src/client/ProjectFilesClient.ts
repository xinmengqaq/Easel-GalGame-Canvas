import type {
  ChooseProjectFiles,
  CopyProjectFile,
  CopyProjectFolder,
  CreateProjectFolder,
  CreateProjectTextFile,
  DeleteProjectFile,
  DeleteProjectFolder,
  ImportProjectFilesInput,
  ImportProjectFilesResult,
  InspectProjectFiles,
  ListProjectInputSources,
  MoveProjectFile,
  ProjectFileOperationRecovery,
  ProjectFileOperationSettlementResult,
  ProjectFileScope,
  ProjectFilesInspection,
  ProjectFolderDeletionPlan,
  ProjectFolderScope,
  ProjectFolderView,
  ProjectInputCatalogView,
  ProjectInputSourceSummaryView,
  ProjectInputSourcesSnapshot,
  ProjectInputSourceView,
  ProjectMedia,
  ReadProjectFileOperation,
  RecoverProjectFileOperations,
  ReadProjectInputSources,
  ReadProjectMedia,
  RenameProjectFile,
  RenameProjectFolder,
  UpdateProjectTextFileBody
} from '@shared/project-files'
import type { AjaxResult } from '@shared/result'
import { communicationFailureResult } from './communicationFailure'
import {
  parseChosenProjectFilesResult,
  parseDroppedFilePathResult,
  parseImportProjectFilesResult,
  parseProjectFileNullResult,
  parseProjectFilesInspectionResult,
  parseProjectFileOperationResult,
  parseProjectFileOperationsRecoveryResult,
  parseProjectFolderDeletionPlanResult,
  parseProjectFolderResult,
  parseProjectInputSourceListResult,
  parseProjectInputSourceResult,
  parseProjectInputSourcesSnapshotResult,
  parseProjectMediaResult,
  parseRenamedProjectFileResult
} from './ProjectFilesResponseSchema'

async function readProjectFilesResult<T>(
  action: () => Promise<unknown>,
  parse: (value: unknown) => AjaxResult<T> | null
): Promise<AjaxResult<T>> {
  try {
    const result = parse(await action())
    return result ?? communicationFailureResult()
  } catch {
    return communicationFailureResult()
  }
}

import type { DesktopBridge } from './DesktopBridge'

export class ProjectFilesClient {
  constructor(private readonly bridge: DesktopBridge) {}

  inspectProjectFiles(
    request: InspectProjectFiles
  ): Promise<AjaxResult<ProjectFilesInspection>> {
    return readProjectFilesResult(
      () => this.bridge.inspectProjectFiles(request),
      parseProjectFilesInspectionResult
    )
  }

  listProjectInputSources(
    request: ListProjectInputSources
  ): Promise<AjaxResult<ProjectInputCatalogView>> {
    return readProjectFilesResult(
      () => this.bridge.listProjectInputSources(request),
      parseProjectInputSourceListResult
    )
  }

  readProjectInputSources(
    request: ReadProjectInputSources
  ): Promise<AjaxResult<ProjectInputSourcesSnapshot>> {
    return readProjectFilesResult(
      () => this.bridge.readProjectInputSources(request),
      parseProjectInputSourcesSnapshotResult
    )
  }

  readProjectMedia(request: ReadProjectMedia): Promise<AjaxResult<ProjectMedia>> {
    return readProjectFilesResult(
      () => this.bridge.readProjectMedia(request),
      parseProjectMediaResult
    )
  }

  chooseProjectFiles(
    request?: ChooseProjectFiles
  ): Promise<AjaxResult<readonly string[] | null>> {
    return readProjectFilesResult(
      () => this.bridge.chooseProjectFiles(request),
      parseChosenProjectFilesResult
    )
  }

  importProjectFiles(request: ImportProjectFilesInput): Promise<AjaxResult<ImportProjectFilesResult>> {
    return readProjectFilesResult(
      () => this.bridge.importProjectFiles(request),
      parseImportProjectFilesResult
    )
  }

  openProjectFile(request: ProjectFileScope): Promise<AjaxResult<null>> {
    return readProjectFilesResult(
      () => this.bridge.openProjectFile(request),
      parseProjectFileNullResult
    )
  }

  renameProjectFile(
    request: RenameProjectFile
  ): Promise<AjaxResult<ProjectInputSourceSummaryView>> {
    return readProjectFilesResult(
      () => this.bridge.renameProjectFile(request),
      parseRenamedProjectFileResult
    )
  }

  deleteProjectFile(request: DeleteProjectFile): Promise<AjaxResult<null>> {
    return readProjectFilesResult(
      () => this.bridge.deleteProjectFile(request),
      parseProjectFileNullResult
    )
  }

  createProjectTextFile(
    request: CreateProjectTextFile
  ): Promise<AjaxResult<ProjectInputSourceSummaryView>> {
    return readProjectFilesResult(
      () => this.bridge.createProjectTextFile(request),
      parseRenamedProjectFileResult
    )
  }

  updateProjectTextFileBody(
    request: UpdateProjectTextFileBody
  ): Promise<AjaxResult<ProjectInputSourceView>> {
    return readProjectFilesResult(
      () => this.bridge.updateProjectTextFileBody(request),
      parseProjectInputSourceResult
    )
  }

  createProjectFolder(request: CreateProjectFolder): Promise<AjaxResult<ProjectFolderView>> {
    return readProjectFilesResult(
      () => this.bridge.createProjectFolder(request),
      parseProjectFolderResult
    )
  }

  copyProjectFile(request: CopyProjectFile): Promise<AjaxResult<ProjectInputSourceSummaryView>> {
    return readProjectFilesResult(
      () => this.bridge.copyProjectFile(request),
      parseRenamedProjectFileResult
    )
  }

  moveProjectFile(request: MoveProjectFile): Promise<AjaxResult<ProjectInputSourceSummaryView>> {
    return readProjectFilesResult(
      () => this.bridge.moveProjectFile(request),
      parseRenamedProjectFileResult
    )
  }

  copyProjectFolder(request: CopyProjectFolder): Promise<AjaxResult<ProjectFolderView>> {
    return readProjectFilesResult(
      () => this.bridge.copyProjectFolder(request),
      parseProjectFolderResult
    )
  }

  renameProjectFolder(request: RenameProjectFolder): Promise<AjaxResult<ProjectFolderView>> {
    return readProjectFilesResult(
      () => this.bridge.renameProjectFolder(request),
      parseProjectFolderResult
    )
  }

  readProjectFolderDeletionPlan(
    request: ProjectFolderScope
  ): Promise<AjaxResult<ProjectFolderDeletionPlan>> {
    return readProjectFilesResult(
      () => this.bridge.readProjectFolderDeletionPlan(request),
      parseProjectFolderDeletionPlanResult
    )
  }

  deleteProjectFolder(request: DeleteProjectFolder): Promise<AjaxResult<null>> {
    return readProjectFilesResult(
      () => this.bridge.deleteProjectFolder(request),
      parseProjectFileNullResult
    )
  }

  readProjectFileOperation(
    request: ReadProjectFileOperation
  ): Promise<AjaxResult<ProjectFileOperationSettlementResult>> {
    return readProjectFilesResult(
      () => this.bridge.readProjectFileOperation(request),
      parseProjectFileOperationResult
    )
  }

  recoverProjectFileOperations(
    request: RecoverProjectFileOperations
  ): Promise<AjaxResult<readonly ProjectFileOperationRecovery[]>> {
    return readProjectFilesResult(
      () => this.bridge.recoverProjectFileOperations(request),
      parseProjectFileOperationsRecoveryResult
    )
  }

  pathForDroppedFile(file: File): Promise<AjaxResult<string>> {
    return readProjectFilesResult(
      () => this.bridge.pathForDroppedFile(file),
      parseDroppedFilePathResult
    )
  }
}
