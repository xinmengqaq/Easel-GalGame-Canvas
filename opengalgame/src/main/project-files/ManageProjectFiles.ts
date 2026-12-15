import {
  type CopyProjectFile,
  type CopyProjectFolder,
  type CreateProjectFolder,
  type CreateProjectTextFile,
  type DeleteProjectFile,
  type DeleteProjectFolder,
  type ImportProjectFilesInput,
  type ImportProjectFilesResult,
  type InspectProjectFiles,
  type ListProjectInputSources,
  type MoveProjectFile,
  ProjectFileErrorCodes,
  type ProjectFileOperationRecovery,
  type ProjectFileOperationSettlementResult,
  type ProjectFileScope,
  type ProjectFilesInspection,
  type ProjectFolderDeletionPlan,
  type ProjectFolderScope,
  type ProjectFolderView,
  type ProjectInputCatalogView,
  type ProjectInputSourceSummaryView,
  type ProjectInputSourcesSnapshot,
  type ProjectInputSourceView,
  type ProjectMedia,
  type ReadProjectFileOperation,
  type RecoverProjectFileOperations,
  type ReadProjectInputSources,
  type ReadProjectMedia,
  type RenameProjectFile,
  type RenameProjectFolder,
  type UpdateProjectTextFileBody
} from '@shared/project-files'
import { AppException } from '@common/errors/AppException'
import { type ProjectFilesApplicationDependencies, withCatalogCommand } from './projectFileContext'
import {
  inspectProjectFiles,
  listProjectInputSources,
  readProjectInputSources,
  readProjectMedia
} from './projectFileReads'
import {
  deleteProjectFile,
  importProjectFiles,
  openProjectFile,
  renameProjectFile,
  requireCallerOperationId
} from './projectFileMutations'
import {
  readProjectFileOperation,
  recoverProjectFileOperations,
  recoverProjectFiles
} from './projectFileSettlements'
import {
  copyProjectFile,
  copyProjectFolder,
  createProjectFolder,
  createProjectTextFile,
  deleteProjectFolder,
  moveProjectFile,
  renameProjectFolder,
  updateProjectTextFileBody
} from './projectCatalogMutations'
import { readProjectFolderDeletionPlan } from './projectCatalogReads'
import { validateRequestedSourceIds } from './rules/validateRequestedSourceIds'

export type { ProjectFilesApplicationDependencies } from './projectFileContext'

export class ManageProjectFiles {
  private readonly deps: ProjectFilesApplicationDependencies

  constructor(deps: ProjectFilesApplicationDependencies) {
    this.deps = deps
  }

  inspectProjectFiles(request: InspectProjectFiles): Promise<ProjectFilesInspection> {
    return inspectProjectFiles(this.deps, request)
  }

  listProjectInputSources(request: ListProjectInputSources): Promise<ProjectInputCatalogView> {
    return listProjectInputSources(this.deps, request)
  }

  readProjectInputSources(
    request: ReadProjectInputSources
  ): Promise<ProjectInputSourcesSnapshot> {
    return readProjectInputSources(this.deps, request)
  }

  readProjectMedia(request: ReadProjectMedia): Promise<ProjectMedia> {
    return readProjectMedia(this.deps, request)
  }

  importProjectFiles(request: ImportProjectFilesInput): Promise<ImportProjectFilesResult> {
    return importProjectFiles(this.deps, request)
  }

  readProjectFileOperation(
    request: ReadProjectFileOperation
  ): Promise<ProjectFileOperationSettlementResult> {
    return readProjectFileOperation(this.deps, request)
  }

  recoverProjectFileOperations(
    request: RecoverProjectFileOperations
  ): Promise<readonly ProjectFileOperationRecovery[]> {
    return recoverProjectFileOperations(this.deps, request)
  }

  recoverProjectFiles(projectId: string): Promise<void> {
    return recoverProjectFiles(this.deps, projectId)
  }

  openProjectFile(request: ProjectFileScope): Promise<void> {
    return openProjectFile(this.deps, request)
  }

  renameProjectFile(request: RenameProjectFile): Promise<ProjectInputSourceSummaryView> {
    return renameProjectFile(this.deps, request)
  }

  deleteProjectFile(request: DeleteProjectFile): Promise<void> {
    return deleteProjectFile(this.deps, request)
  }

  createProjectTextFile(request: CreateProjectTextFile): Promise<ProjectInputSourceSummaryView> {
    requireCallerOperationId(request.operationId)
    return withCatalogCommand(this.deps, request.projectId, (project, operations) =>
      createProjectTextFile(operations, project, request)
    )
  }

  async updateProjectTextFileBody(
    request: UpdateProjectTextFileBody
  ): Promise<ProjectInputSourceView> {
    requireCallerOperationId(request.operationId)
    validateRequestedSourceIds([request.sourceId])
    if (
      typeof request.expectedSourceVersion !== 'string' ||
      request.expectedSourceVersion.trim() === ''
    ) {
      throw new AppException({
        code: ProjectFileErrorCodes.blankSourceVersion,
        msg: '来源版本不能为空'
      })
    }
    return withCatalogCommand(this.deps, request.projectId, (project, operations) =>
      updateProjectTextFileBody(operations, project, request)
    )
  }

  createProjectFolder(request: CreateProjectFolder): Promise<ProjectFolderView> {
    requireCallerOperationId(request.operationId)
    return withCatalogCommand(this.deps, request.projectId, (project, operations) =>
      createProjectFolder(operations, project, request)
    )
  }

  copyProjectFile(request: CopyProjectFile): Promise<ProjectInputSourceSummaryView> {
    requireCallerOperationId(request.operationId)
    return withCatalogCommand(this.deps, request.projectId, (project, operations) =>
      copyProjectFile(operations, project, request)
    )
  }

  moveProjectFile(request: MoveProjectFile): Promise<ProjectInputSourceSummaryView> {
    requireCallerOperationId(request.operationId)
    return withCatalogCommand(this.deps, request.projectId, (project, operations) =>
      moveProjectFile(operations, project, request)
    )
  }

  copyProjectFolder(request: CopyProjectFolder): Promise<ProjectFolderView> {
    requireCallerOperationId(request.operationId)
    return withCatalogCommand(this.deps, request.projectId, (project, operations) =>
      copyProjectFolder(operations, project, request)
    )
  }

  renameProjectFolder(request: RenameProjectFolder): Promise<ProjectFolderView> {
    requireCallerOperationId(request.operationId)
    return withCatalogCommand(this.deps, request.projectId, (project, operations) =>
      renameProjectFolder(operations, project, request)
    )
  }

  readProjectFolderDeletionPlan(
    request: ProjectFolderScope
  ): Promise<ProjectFolderDeletionPlan> {
    return withCatalogCommand(this.deps, request.projectId, (project, operations) =>
      readProjectFolderDeletionPlan(operations, project, request)
    )
  }

  deleteProjectFolder(request: DeleteProjectFolder): Promise<void> {
    requireCallerOperationId(request.operationId)
    return withCatalogCommand(this.deps, request.projectId, (project, operations) =>
      deleteProjectFolder(operations, project, request)
    )
  }
}
