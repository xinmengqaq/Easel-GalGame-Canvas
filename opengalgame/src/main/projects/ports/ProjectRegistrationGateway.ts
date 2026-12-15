import type { ProjectOperation } from '../models/ProjectOperation'
import type { ProjectRegistrationResult } from '../ProjectRegistrationResult'

export interface ProjectRegistrationGateway {
  registerProject(operation: ProjectOperation): Promise<ProjectRegistrationResult>

  removeRegistration(id: string): Promise<'removed' | 'missing'>
}
