import type { ProjectNotificationGateway } from '../ports/ProjectNotificationGateway'
import type { ProjectProgress, ProjectProgressListener } from '@shared/projects'
import type { LoggerGateway } from '@main/logging/LoggerGateway'

export class LocalProjectNotificationGateway implements ProjectNotificationGateway {
  constructor(private readonly logger: LoggerGateway) {}
  publishProgress(progress: ProjectProgress, listener?: ProjectProgressListener): void {
    try {
      listener?.(progress)
    } catch {
      this.logger.warn('项目通知未送达，持久化结果保持有效', { operationId: progress.operationId })
    }
  }
}
