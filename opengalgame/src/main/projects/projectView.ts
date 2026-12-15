import type { ProjectLocation } from './models/ProjectLocation'
import type { ProjectOperation } from './models/ProjectOperation'
import type { ProjectOperationOutcome, ProjectSaveLocation, ProjectSummary } from '@shared/projects'
import type { Project } from './Project'

export function toProjectSummary(project: Project): ProjectSummary {
  return { id: project.id, name: project.name, synopsis: project.synopsis }
}

export function toProjectOperation(operation: ProjectOperation): ProjectOperationOutcome {
  return { status: 'completed', projectId: operation.project.id, name: operation.project.name }
}

export function toProjectSaveLocation(
  location: ProjectLocation | null
): ProjectSaveLocation | null {
  return location ? { directory: location.directory } : null
}
