import { isProjectListResult } from './ProjectResponseSchema'
import {
  communicationFailureResult,
  invokeAjaxResult,
  listProjectsFailureResult
} from './communicationFailure'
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
import type { AjaxResult } from '@shared/result'

import type { DesktopBridge } from './DesktopBridge'

export class ProjectClient {
  constructor(private readonly bridge: DesktopBridge) {}
  chooseSaveLocation(): Promise<AjaxResult<ProjectSaveLocation | null>> {
    return invokeAjaxResult(() => this.bridge.chooseSaveLocation())
  }
  clearSaveLocation(): Promise<AjaxResult<null>> {
    return invokeAjaxResult(() => this.bridge.clearSaveLocation())
  }
  createProject(
    request: CreateProject,
    listener?: (progress: ProjectProgress) => void
  ): Promise<AjaxResult<ProjectOperationOutcome>> {
    return this.execute(request.operationId, () => this.bridge.createProject(request), listener)
  }
  importProject(
    request: ImportProject,
    listener?: (progress: ProjectProgress) => void
  ): Promise<AjaxResult<ProjectOperationOutcome>> {
    return this.execute(request.operationId, () => this.bridge.importProject(request), listener)
  }
  async listProjects(request: ListProjects): Promise<AjaxResult<ProjectListPage>> {
    try {
      const result = await this.bridge.listProjects(request)
      return isProjectListResult(result) ? result : listProjectsFailureResult()
    } catch {
      return listProjectsFailureResult()
    }
  }

  async openProject(request: OpenProject): Promise<AjaxResult<ProjectSummary>> {
    return invokeAjaxResult(() => this.bridge.openProject(request))
  }

  async renameProject(request: RenameProject): Promise<AjaxResult<ProjectSummary>> {
    return invokeAjaxResult(() => this.bridge.renameProject(request))
  }

  async unregisterProject(request: UnregisterProjectRequest): Promise<AjaxResult<UnregisterProjectResult>> {
    return invokeAjaxResult(() => this.bridge.unregisterProject(request))
  }

  ensureProjectWorkspace(
    request: EnsureProjectWorkspace
  ): Promise<AjaxResult<ProjectWorkspace>> {
    return invokeAjaxResult(() => this.bridge.ensureProjectWorkspace(request))
  }

  inspectProjectWorkspace(
    request: EnsureProjectWorkspace
  ): Promise<AjaxResult<ProjectWorkspaceInspection>> {
    return invokeAjaxResult(() => this.bridge.inspectProjectWorkspace(request))
  }

  private async execute(
    operationId: string,
    action: () => Promise<AjaxResult<ProjectOperationOutcome>>,
    listener?: (progress: ProjectProgress) => void
  ): Promise<AjaxResult<ProjectOperationOutcome>> {
    let unsubscribe: (() => void) | undefined
    try {
      unsubscribe = this.bridge.onProjectProgress((event) => {
        if (event.operationId === operationId) listener?.(event)
      })
      return await invokeAjaxResult(action)
    } catch {
      return communicationFailureResult()
    } finally {
      unsubscribe?.()
    }
  }
}
