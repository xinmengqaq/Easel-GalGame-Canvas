import type { RegisteredProjectIdentity } from './ProjectWorkspace'

export interface ProjectIdentityRepository {
  findById(projectId: string): Promise<RegisteredProjectIdentity | null>
}
