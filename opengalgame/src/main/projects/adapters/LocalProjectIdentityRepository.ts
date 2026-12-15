import { readProjectRegistrations } from '@infrastructure/projects/projectRegistrations'
import type { RegisteredProjectIdentity } from '../ProjectWorkspace'
import type { ProjectIdentityRepository } from '../ProjectIdentityRepository'

export class LocalProjectIdentityRepository implements ProjectIdentityRepository {
  constructor(private readonly userDirectory: string) {}

  async findById(projectId: string): Promise<RegisteredProjectIdentity | null> {
    const registrations = await readProjectRegistrations(this.userDirectory)
    const registration = registrations.find((item) => item.id === projectId)
    return registration ? { id: registration.id } : null
  }
}
