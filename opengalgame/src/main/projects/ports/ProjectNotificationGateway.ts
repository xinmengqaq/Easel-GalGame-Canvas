import type { ProjectProgress, ProjectProgressListener } from '@shared/projects'

export interface ProjectNotificationGateway {
  publishProgress(progress: ProjectProgress, listener?: ProjectProgressListener): void
}
