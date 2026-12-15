import { z } from 'zod'

import type { AjaxResult } from '@shared/result'
import { OPERATION_ID_PATTERN } from '@shared/operationId'
import { ErrorCodes } from '@common/errors/ErrorCodes'
import {
  type IpcRequestHandler,
  type IpcRequestAccess,
  IpcExceptionHandler,
  createRequestHandler,
  parseRequest
} from '@main/ipc'
import type {
  ProjectListPage,
  ProjectOperationOutcome,
  ProjectProgressListener,
  ProjectSaveLocation,
  ProjectSummary,
  ProjectWorkspaceInspection,
  ProjectWorkspace,
  UnregisterProjectResult
} from '@shared/projects'

import type { ManageProjects } from './ManageProjects'

type ProjectActions = Pick<
  ManageProjects,
  | 'chooseSaveLocation'
  | 'clearSaveLocation'
  | 'createProject'
  | 'importProject'
  | 'listProjects'
  | 'openProject'
  | 'renameProject'
  | 'unregisterProject'
  | 'ensureProjectWorkspace'
  | 'inspectProjectWorkspace'
>

const createProjectSchema = z.strictObject({
  operationId: z.string().regex(OPERATION_ID_PATTERN),
  name: z.string(),
  synopsis: z.string().optional()
})
const importProjectSchema = createProjectSchema.pick({ operationId: true })
const listProjectsSchema = z.strictObject({
  offset: z.number().int().min(0),
  limit: z.number().int().min(1).max(24)
})
const openProjectSchema = z.strictObject({
  id: z.string()
})
const unregisterProjectSchema = openProjectSchema
const renameProjectSchema = z.strictObject({
  id: z.string(),
  name: z.string(),
  synopsis: z.string().optional()
})
const ensureProjectWorkspaceSchema = z.strictObject({
  projectId: z.string()
})
const inspectProjectWorkspaceSchema = ensureProjectWorkspaceSchema

export class ProjectHandlers {
  private readonly handle: IpcRequestHandler

  /**
   * @param exceptions - 统一失败出口。
   * @param onProjectOpened - 工程打开成功后的工程级恢复；失败不得回滚已打开事实，
   *   回调方需自行隔离并记录，避免把打开响应改成失败。
   */
  constructor(
    private readonly projects: ProjectActions,
    private readonly exceptions: IpcExceptionHandler,
    private readonly onProjectOpened?: (projectId: string) => Promise<void>
  ) {
    this.handle = createRequestHandler(exceptions)
  }

  chooseSaveLocation(
    input: unknown,
    access: IpcRequestAccess
  ): Promise<AjaxResult<ProjectSaveLocation | null>> {
    return this.exceptions.handle({ requestId: access.requestId }, async () => {
      parseRequest(z.undefined(), input, access)
      const location = await this.projects.chooseSaveLocation()
      return {
        code: ErrorCodes.success,
        msg: location ? '已选择保存位置' : '已取消选择',
        data: location
      }
    })
  }

  clearSaveLocation(input: unknown, access: IpcRequestAccess): Promise<AjaxResult<null>> {
    return this.handle(z.undefined(), input, access, '操作成功', () => {
      this.projects.clearSaveLocation()
      return null
    })
  }

  createProject(
    input: unknown,
    access: IpcRequestAccess,
    progress?: ProjectProgressListener
  ): Promise<AjaxResult<ProjectOperationOutcome>> {
    const context = { requestId: access.requestId, operationId: undefined as string | undefined }
    return this.exceptions.handle(context, async () => {
      const request = parseRequest(createProjectSchema, input, access)
      context.operationId = request.operationId
      const result = await this.projects.createProject(request, progress)
      return {
        code: ErrorCodes.success,
        msg: result.status === 'cancelled' ? '已取消选择' : '项目创建成功',
        data: result
      }
    })
  }

  importProject(
    input: unknown,
    access: IpcRequestAccess,
    progress?: ProjectProgressListener
  ): Promise<AjaxResult<ProjectOperationOutcome>> {
    const context = { requestId: access.requestId, operationId: undefined as string | undefined }
    return this.exceptions.handle(context, async () => {
      const request = parseRequest(importProjectSchema, input, access)
      context.operationId = request.operationId
      const result = await this.projects.importProject(request, progress)
      return {
        code: ErrorCodes.success,
        msg: result.status === 'cancelled' ? '已取消选择' : '项目已导入',
        data: result
      }
    })
  }

  listProjects(input: unknown, access: IpcRequestAccess): Promise<AjaxResult<ProjectListPage>> {
    return this.handle(listProjectsSchema, input, access, '项目列表读取成功', (request) =>
      this.projects.listProjects(request)
    )
  }

  openProject(input: unknown, access: IpcRequestAccess): Promise<AjaxResult<ProjectSummary>> {
    return this.handle(openProjectSchema, input, access, '项目已打开', async (request) => {
      const summary = await this.projects.openProject(request)
      // 正常打开工程的生命周期点：结算上次退出遗留的已受理取消。
      // 回调负责隔离清理失败；打开结果不能被后台收尾改成失败。
      await this.onProjectOpened?.(request.id)
      return summary
    })
  }

  renameProject(input: unknown, access: IpcRequestAccess): Promise<AjaxResult<ProjectSummary>> {
    return this.handle(renameProjectSchema, input, access, '项目已重命名', (request) =>
      this.projects.renameProject(request)
    )
  }

  unregisterProject(
    input: unknown,
    access: IpcRequestAccess
  ): Promise<AjaxResult<UnregisterProjectResult>> {
    return this.handle(unregisterProjectSchema, input, access, '已从列表移出', (request) =>
      this.projects.unregisterProject(request)
    )
  }

  ensureProjectWorkspace(
    input: unknown,
    access: IpcRequestAccess
  ): Promise<AjaxResult<ProjectWorkspace>> {
    return this.handle(ensureProjectWorkspaceSchema, input, access, '工程工作区已核对', (request) =>
      this.projects.ensureProjectWorkspace(request)
    )
  }

  inspectProjectWorkspace(
    input: unknown,
    access: IpcRequestAccess
  ): Promise<AjaxResult<ProjectWorkspaceInspection>> {
    return this.handle(
      inspectProjectWorkspaceSchema,
      input,
      access,
      '工程工作区已检查',
      (request) => this.projects.inspectProjectWorkspace(request)
    )
  }
}
