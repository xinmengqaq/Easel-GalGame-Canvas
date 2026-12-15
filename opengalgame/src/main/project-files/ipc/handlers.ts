import type { ProjectFileChooser } from '@main/project-files/ports/ProjectFileChooser'
import type { ManageProjectFiles } from '@main/project-files/ManageProjectFiles'
import type {
  ImportProjectFilesResult,
  ProjectFileOperationRecovery,
  ProjectFileOperationSettlementResult,
  ProjectFilesInspection,
  ProjectFolderDeletionPlan,
  ProjectFolderView,
  ProjectInputCatalogView,
  ProjectInputSourceSummaryView,
  ProjectInputSourcesSnapshot,
  ProjectInputSourceView,
  ProjectMedia
} from '@shared/project-files'
import type { AjaxResult } from '@shared/result'
import {
  type IpcRequestHandler,
  type IpcRequestAccess,
  IpcExceptionHandler,
  createRequestHandler
} from '@main/ipc'
import {
  chooseProjectFilesSchema,
  copyProjectFileSchema,
  copyProjectFolderSchema,
  createProjectFolderSchema,
  createProjectTextFileSchema,
  deleteProjectFileSchema,
  deleteProjectFolderSchema,
  importProjectFilesSchema,
  inspectProjectFilesSchema,
  listProjectInputSourcesSchema,
  moveProjectFileSchema,
  projectFileScopeSchema,
  projectFolderScopeSchema,
  readProjectFileOperationSchema,
  recoverProjectFileOperationsSchema,
  readProjectInputSourcesSchema,
  readProjectMediaSchema,
  renameProjectFileSchema,
  renameProjectFolderSchema,
  updateProjectTextFileBodySchema
} from './requestSchema'

export type ProjectFilesActions = Pick<
  ManageProjectFiles,
  | 'inspectProjectFiles'
  | 'listProjectInputSources'
  | 'readProjectInputSources'
  | 'readProjectMedia'
  | 'importProjectFiles'
  | 'openProjectFile'
  | 'renameProjectFile'
  | 'deleteProjectFile'
  | 'createProjectTextFile'
  | 'updateProjectTextFileBody'
  | 'createProjectFolder'
  | 'copyProjectFile'
  | 'moveProjectFile'
  | 'copyProjectFolder'
  | 'renameProjectFolder'
  | 'readProjectFolderDeletionPlan'
  | 'readProjectFileOperation'
  | 'recoverProjectFileOperations'
  | 'deleteProjectFolder'
>

export class ProjectFilesHandlers {
  private readonly handle: IpcRequestHandler

  constructor(
    private readonly projectFiles: ProjectFilesActions,
    exceptions: IpcExceptionHandler,
    private readonly chooser: ProjectFileChooser
  ) {
    this.handle = createRequestHandler(exceptions)
  }

  inspectProjectFiles(
    input: unknown,
    access: IpcRequestAccess
  ): Promise<AjaxResult<ProjectFilesInspection>> {
    return this.handle(inspectProjectFilesSchema, input, access, '工程文件检查完成', (request) =>
      this.projectFiles.inspectProjectFiles(request)
    )
  }

  listProjectInputSources(
    input: unknown,
    access: IpcRequestAccess
  ): Promise<AjaxResult<ProjectInputCatalogView>> {
    return this.handle(
      listProjectInputSourcesSchema,
      input,
      access,
      '输入来源扫描完成',
      (request) => this.projectFiles.listProjectInputSources(request)
    )
  }

  readProjectInputSources(
    input: unknown,
    access: IpcRequestAccess
  ): Promise<AjaxResult<ProjectInputSourcesSnapshot>> {
    return this.handle(
      readProjectInputSourcesSchema,
      input,
      access,
      '输入来源读取完成',
      (request) => this.projectFiles.readProjectInputSources(request)
    )
  }

  readProjectMedia(input: unknown, access: IpcRequestAccess): Promise<AjaxResult<ProjectMedia>> {
    return this.handle(readProjectMediaSchema, input, access, '媒体读取完成', (request) =>
      this.projectFiles.readProjectMedia(request)
    )
  }

  chooseProjectFiles(
    input: unknown,
    access: IpcRequestAccess
  ): Promise<AjaxResult<readonly string[] | null>> {
    return this.handle(chooseProjectFilesSchema, input, access, '文件选择完成', (request) =>
      this.chooser.chooseProjectFiles(request.mediaKinds)
    )
  }

  importProjectFiles(
    input: unknown,
    access: IpcRequestAccess
  ): Promise<AjaxResult<ImportProjectFilesResult>> {
    return this.handle(importProjectFilesSchema, input, access, '导入处理完成', (request) =>
      this.projectFiles.importProjectFiles(request)
    )
  }

  openProjectFile(input: unknown, access: IpcRequestAccess): Promise<AjaxResult<null>> {
    return this.handle(projectFileScopeSchema, input, access, '已请求打开文件', async (request) => {
      await this.projectFiles.openProjectFile(request)
      return null
    })
  }

  renameProjectFile(
    input: unknown,
    access: IpcRequestAccess
  ): Promise<AjaxResult<ProjectInputSourceSummaryView>> {
    return this.handle(renameProjectFileSchema, input, access, '文件已重命名', (request) =>
      this.projectFiles.renameProjectFile(request)
    )
  }

  deleteProjectFile(input: unknown, access: IpcRequestAccess): Promise<AjaxResult<null>> {
    return this.handle(deleteProjectFileSchema, input, access, '文件已删除', async (request) => {
      await this.projectFiles.deleteProjectFile(request)
      return null
    })
  }

  createProjectTextFile(
    input: unknown,
    access: IpcRequestAccess
  ): Promise<AjaxResult<ProjectInputSourceSummaryView>> {
    return this.handle(createProjectTextFileSchema, input, access, '文本来源已创建', (request) =>
      this.projectFiles.createProjectTextFile(request)
    )
  }

  updateProjectTextFileBody(
    input: unknown,
    access: IpcRequestAccess
  ): Promise<AjaxResult<ProjectInputSourceView>> {
    return this.handle(updateProjectTextFileBodySchema, input, access, '正文已保存', (request) =>
      this.projectFiles.updateProjectTextFileBody(request)
    )
  }

  createProjectFolder(
    input: unknown,
    access: IpcRequestAccess
  ): Promise<AjaxResult<ProjectFolderView>> {
    return this.handle(createProjectFolderSchema, input, access, '文件夹已创建', (request) =>
      this.projectFiles.createProjectFolder(request)
    )
  }

  copyProjectFile(
    input: unknown,
    access: IpcRequestAccess
  ): Promise<AjaxResult<ProjectInputSourceSummaryView>> {
    return this.handle(copyProjectFileSchema, input, access, '文件已复制', (request) =>
      this.projectFiles.copyProjectFile(request)
    )
  }

  moveProjectFile(
    input: unknown,
    access: IpcRequestAccess
  ): Promise<AjaxResult<ProjectInputSourceSummaryView>> {
    return this.handle(moveProjectFileSchema, input, access, '文件已移动', (request) =>
      this.projectFiles.moveProjectFile(request)
    )
  }

  copyProjectFolder(
    input: unknown,
    access: IpcRequestAccess
  ): Promise<AjaxResult<ProjectFolderView>> {
    return this.handle(copyProjectFolderSchema, input, access, '文件夹已复制', (request) =>
      this.projectFiles.copyProjectFolder(request)
    )
  }

  renameProjectFolder(
    input: unknown,
    access: IpcRequestAccess
  ): Promise<AjaxResult<ProjectFolderView>> {
    return this.handle(renameProjectFolderSchema, input, access, '文件夹已重命名', (request) =>
      this.projectFiles.renameProjectFolder(request)
    )
  }

  readProjectFolderDeletionPlan(
    input: unknown,
    access: IpcRequestAccess
  ): Promise<AjaxResult<ProjectFolderDeletionPlan>> {
    return this.handle(projectFolderScopeSchema, input, access, '删除计划已读取', (request) =>
      this.projectFiles.readProjectFolderDeletionPlan(request)
    )
  }

  readProjectFileOperation(
    input: unknown,
    access: IpcRequestAccess
  ): Promise<AjaxResult<ProjectFileOperationSettlementResult>> {
    return this.handle(readProjectFileOperationSchema, input, access, '操作事实已核对', (request) =>
      this.projectFiles.readProjectFileOperation(request)
    )
  }

  recoverProjectFileOperations(
    input: unknown,
    access: IpcRequestAccess
  ): Promise<AjaxResult<readonly ProjectFileOperationRecovery[]>> {
    return this.handle(
      recoverProjectFileOperationsSchema,
      input,
      access,
      '操作终态已恢复',
      (request) => this.projectFiles.recoverProjectFileOperations(request)
    )
  }

  deleteProjectFolder(input: unknown, access: IpcRequestAccess): Promise<AjaxResult<null>> {
    return this.handle(
      deleteProjectFolderSchema,
      input,
      access,
      '文件夹已删除',
      async (request) => {
        await this.projectFiles.deleteProjectFolder(request)
        return null
      }
    )
  }
}
