import type { ManageProjectWorkspace } from './ManageProjectWorkspace'
import { toProjectOperation } from './projectView'
import type { ProjectOperation } from './models/ProjectOperation'
import type { ProjectNotificationGateway } from './ports/ProjectNotificationGateway'
import type { ProjectOperationJournalGateway } from './ports/ProjectOperationJournalGateway'
import type { ProjectRegistrationGateway } from './ports/ProjectRegistrationGateway'
import type { ProjectStorageGateway } from './ports/ProjectStorageGateway'
import {
  ProjectErrorCodes,
  type ProjectOperationOutcome,
  type ProjectProgressListener
} from '@shared/projects'
import { AppException } from '@common/errors/AppException'
import { ErrorCodes } from '@common/errors/ErrorCodes'
import type { LoggerGateway } from '@main/logging/LoggerGateway'
import type { ProjectDomain } from './ProjectDomain'

interface ProjectCommitDependencies {
  readonly domain: ProjectDomain
  readonly storage: ProjectStorageGateway
  readonly registration: ProjectRegistrationGateway
  readonly journal: ProjectOperationJournalGateway
  readonly logger: LoggerGateway
  readonly notifications: ProjectNotificationGateway
  readonly workspace: ManageProjectWorkspace
}

export class CommitProject {
  constructor(private readonly deps: ProjectCommitDependencies) {}

  async commit(
    operation: ProjectOperation,
    progress?: ProjectProgressListener
  ): Promise<ProjectOperationOutcome> {
    const { storage, journal, registration, logger } = this.deps
    let workspacePublished = !operation.initialize
    let registrationPhaseStarted = false
    try {
      if (operation.initialize) {
        workspacePublished = await storage.isPublished(operation)
        if (!workspacePublished) {
          this.deps.notifications.publishProgress(
            { operationId: operation.operationId, stage: 'initializing' },
            progress
          )
          await storage.initialize(operation)
          workspacePublished = true
        }
      } else {
        const current = await storage.inspect(operation.location)
        this.deps.domain.validateRecovery({
          expectedProject: operation.project,
          workspace: current
        })
      }
      registrationPhaseStarted = true
      await journal.markPublished(operation.operationId)
      this.deps.notifications.publishProgress(
        { operationId: operation.operationId, stage: 'registering' },
        progress
      )
      this.deps.domain.validateRegistration(await registration.registerProject(operation))
      await this.deps.workspace.ensureProjectWorkspace({ projectId: operation.project.id })
      await journal.complete(operation.operationId)
    } catch (error) {
      if (!workspacePublished) {
        try {
          workspacePublished = await storage.isPublished(operation)
          if (!workspacePublished) {
            await storage.discard(operation)
            await journal.remove(operation.operationId)
          }
        } catch (cleanupError) {
          logger.warn('项目暂存清理未完成，已保留恢复记录', { operationId: operation.operationId })
          throw new AppException({
            code: error instanceof AppException ? error.code : ErrorCodes.internalError,
            msg: error instanceof AppException ? error.message : '项目提交失败，暂存清理也未完成',
            cause: new AggregateError([error, cleanupError], '项目提交与清理失败')
          })
        }
      }
      const preserved =
        error instanceof AppException &&
        (error.code === ProjectErrorCodes.alreadyRegistered ||
          error.code === ProjectErrorCodes.workspaceNotReady)
      if (workspacePublished && registrationPhaseStarted && !preserved) {
        throw new AppException({
          code: ProjectErrorCodes.registrationFailed,
          msg: '工程已保存，但项目登记未完成，请重试原操作',
          cause: error
        })
      }
      throw error
    }
    this.deps.notifications.publishProgress(
      {
        operationId: operation.operationId,
        stage: 'completed',
        projectId: operation.project.id,
        event: operation.kind
      },
      progress
    )
    return toProjectOperation(operation)
  }
}
