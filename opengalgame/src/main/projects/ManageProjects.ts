import type { ManageProjectWorkspace } from './ManageProjectWorkspace'
import type { CommitProject } from './CommitProject'
import type {
  CreateProject,
  EnsureProjectWorkspace,
  ImportProject,
  ListProjects,
  OpenProject,
  ProjectListEntry,
  ProjectListPage,
  ProjectOperationOutcome,
  ProjectProgressListener,
  ProjectSaveLocation,
  ProjectSummary,
  ProjectWorkspaceInspection,
  ProjectWorkspace,
  RenameProject,
  UnregisterProjectRequest,
  UnregisterProjectResult
} from '@shared/projects'
import {
  toProjectOperation,
  toProjectSaveLocation,
  toProjectSummary
} from './projectView'
import type { ProjectOperation } from './models/ProjectOperation'
import { createProjectFingerprint, importProjectFingerprint } from './ProjectIdempotency'
import type { ProjectExecutionGateway } from './ports/ProjectExecutionGateway'
import type { ProjectFileDialogGateway } from './ports/ProjectFileDialogGateway'
import type {
  ProjectListQueryGateway,
  ProjectRegistrationRecord
} from './ports/ProjectListQueryGateway'
import type { ProjectNotificationGateway } from './ports/ProjectNotificationGateway'
import type { ProjectOperationJournalGateway } from './ports/ProjectOperationJournalGateway'
import type { ProjectRegistrationGateway } from './ports/ProjectRegistrationGateway'
import type { ProjectStorageGateway } from './ports/ProjectStorageGateway'
import { AppException } from '@common/errors/AppException'
import { ErrorCodes } from '@common/errors/ErrorCodes'
import type { LoggerGateway } from '@main/logging/LoggerGateway'
import { Project } from './Project'
import type { ProjectIdentityRepository } from './ProjectIdentityRepository'
import type { ProjectDomain } from './ProjectDomain'

interface ProjectApplicationDependencies {
  readonly dialogs: ProjectFileDialogGateway
  readonly storage: ProjectStorageGateway
  readonly journal: ProjectOperationJournalGateway
  readonly execution: ProjectExecutionGateway
  readonly identities: ProjectIdentityRepository
  readonly domain: ProjectDomain
  readonly commit: CommitProject

  readonly nextId: () => string
  readonly notifications: ProjectNotificationGateway
  readonly listQuery: ProjectListQueryGateway
  readonly registration: ProjectRegistrationGateway
  readonly logger: LoggerGateway
  readonly workspace: ManageProjectWorkspace
  readonly recoverProjectFiles: (projectId: string) => Promise<void>
}

export class ManageProjects {
  constructor(private readonly deps: ProjectApplicationDependencies) {}

  async chooseSaveLocation(): Promise<ProjectSaveLocation | null> {
    const location = await this.deps.dialogs.chooseSaveLocation()
    return toProjectSaveLocation(location)
  }

  clearSaveLocation(): void {
    this.deps.dialogs.clearSaveLocation()
  }

  createProject(
    request: CreateProject,
    progress?: ProjectProgressListener
  ): Promise<ProjectOperationOutcome> {
    return this.deps.execution.executeProjectOperation(async () => {
      const fingerprint = createProjectFingerprint(request)
      const previous = await this.replay(request.operationId, fingerprint, progress)
      if (previous) return previous
      const project = Project.create({
        id: this.deps.nextId(),
        name: request.name,
        synopsis: request.synopsis
      })
      this.deps.notifications.publishProgress(
        { operationId: request.operationId, stage: 'selecting' },
        progress
      )
      const location = await this.deps.dialogs.takeSaveLocation()
      if (!location) return { status: 'cancelled' }
      const inspection = await this.deps.storage.inspect(location)
      const preparation = this.deps.domain.prepareCreation({ project, workspace: inspection })
      const operation: ProjectOperation = {
        operationId: request.operationId,
        fingerprint,
        kind: 'created',
        project: { id: project.id, name: project.name, synopsis: project.synopsis },
        location,
        initialize: preparation.requiresInitialization,
        stage: 'prepared'
      }
      await this.deps.journal.begin(operation)
      const result = await this.deps.commit.commit(operation, progress)
      this.deps.dialogs.clearSaveLocation()
      return result
    })
  }

  importProject(
    request: ImportProject,
    progress?: ProjectProgressListener
  ): Promise<ProjectOperationOutcome> {
    return this.deps.execution.executeProjectOperation(async () => {
      const fingerprint = importProjectFingerprint()
      const previous = await this.replay(request.operationId, fingerprint, progress)
      if (previous) return previous
      this.deps.notifications.publishProgress(
        { operationId: request.operationId, stage: 'selecting' },
        progress
      )
      const location = await this.deps.dialogs.selectDirectory()
      if (!location) return { status: 'cancelled' }
      this.deps.notifications.publishProgress(
        { operationId: request.operationId, stage: 'inspecting' },
        progress
      )
      const inspection = await this.deps.storage.inspect(location)
      const candidate =
        inspection.kind === 'existing'
          ? inspection.project
          : { id: this.deps.nextId(), name: '', synopsis: '' }
      const registeredIdentity = await this.deps.identities.findById(candidate.id)
      const preparation = this.deps.domain.prepareImport({
        candidate,
        registeredIdentity,
        workspace: inspection
      })
      const project = preparation.project
      const operation: ProjectOperation = {
        operationId: request.operationId,
        fingerprint,
        kind: 'imported',
        project: { id: project.id, name: project.name, synopsis: project.synopsis },
        location,
        initialize: preparation.requiresInitialization,
        stage: 'prepared'
      }
      await this.deps.journal.begin(operation)
      return this.deps.commit.commit(operation, progress)
    })
  }

  async listProjects(request: ListProjects): Promise<ProjectListPage> {
    const [total, registrations] = await Promise.all([
      this.deps.listQuery.countRegistrations(),
      this.deps.listQuery.listRegistrations({ offset: request.offset, limit: request.limit })
    ])
    const entries = await Promise.all(
      registrations.map((registration) => this.readListEntry(registration))
    )
    return { entries, total, offset: request.offset, limit: request.limit }
  }

  async openProject(request: OpenProject): Promise<ProjectSummary> {
    const project = await this.loadRegisteredProject(request.id)
    await this.deps.recoverProjectFiles(project.id)
    return toProjectSummary(project)
  }

  renameProject(request: RenameProject): Promise<ProjectSummary> {
    return this.deps.execution.executeProjectOperation(async () => {
      const registration = await this.requireRegistration(request.id)
      const inspection = await this.deps.storage.inspect({ directory: registration.directory })
      const renamed = Project.restoreRegisteredProject({
        workspace: inspection,
        identity: { id: registration.id }
      }).rename({ name: request.name, synopsis: request.synopsis })
      const write = await this.deps.storage.saveProjectInfo(
        { directory: registration.directory },
        renamed
      )
      if (write === 'missing') {
        Project.restoreRegisteredProject({
          workspace: { kind: 'uninitialized', directoryName: '' },
          identity: { id: request.id }
        })
      }
      return toProjectSummary(renamed)
    })
  }

  unregisterProject(request: UnregisterProjectRequest): Promise<UnregisterProjectResult> {
    return this.deps.execution.executeProjectOperation(async () => {
      const registration = await this.deps.listQuery.findRegistration(request.id)
      this.deps.domain.prepareUnregister(registration ? { id: registration.id } : null)
      const result = await this.deps.registration.removeRegistration(request.id)
      if (result === 'missing') this.deps.domain.prepareUnregister(null)
      return { id: request.id }
    })
  }

  ensureProjectWorkspace(request: EnsureProjectWorkspace): Promise<ProjectWorkspace> {
    return this.deps.execution.executeProjectOperation(async () => {
      await this.requireRegistration(request.projectId)
      return this.deps.workspace.ensureProjectWorkspace(request)
    })
  }

  inspectProjectWorkspace(
    request: EnsureProjectWorkspace
  ): Promise<ProjectWorkspaceInspection> {
    return this.deps.execution.executeProjectOperation(async () => {
      await this.requireRegistration(request.projectId)
      return this.deps.workspace.inspectProjectWorkspace(request)
    })
  }

  private async requireRegistration(id: string): Promise<ProjectRegistrationRecord> {
    const registration = await this.deps.listQuery.findRegistration(id)
    this.deps.domain.requireRegistered(registration)
    return registration
  }

  private async loadRegisteredProject(id: string): Promise<Project> {
    const registration = await this.requireRegistration(id)
    const inspection = await this.deps.storage.inspect({ directory: registration.directory })
    return Project.restoreRegisteredProject({
      workspace: inspection,
      identity: { id: registration.id }
    })
  }

  private async readListEntry(
    registration: ProjectRegistrationRecord
  ): Promise<ProjectListEntry> {
    try {
      const inspection = await this.deps.storage.inspect({ directory: registration.directory })
      const project = Project.restoreRegisteredProject({
        workspace: inspection,
        identity: { id: registration.id }
      })
      return { status: 'available', ...toProjectSummary(project) }
    } catch (error) {
      if (!(error instanceof AppException)) throw error
      this.deps.logger.warn('项目列表项不可用', {
        projectId: registration.id,
        errorCode: error.code
      })
      return {
        status: 'unavailable',
        id: registration.id,
        code: error.code,
        msg: error.message
      }
    }
  }

  private async replay(
    operationId: string,
    fingerprint: string,
    progress?: ProjectProgressListener
  ): Promise<ProjectOperationOutcome | null> {
    const operation = await this.deps.journal.find(operationId)
    if (!operation) return null
    if (operation.fingerprint !== fingerprint)
      throw new AppException({
        code: ErrorCodes.operationConflict,
        msg: '同一操作标识对应的请求内容不一致'
      })
    if (operation.stage === 'completed') return toProjectOperation(operation)
    return this.deps.commit.commit(operation, progress)
  }
}
