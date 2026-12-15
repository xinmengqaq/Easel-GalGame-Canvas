import type { EnsureProjectWorkspace, ProjectWorkspaceInspection } from '@shared/projects'
import type {
  ProjectInputSourcesSnapshot,
  ReadProjectInputSources
} from '@shared/project-files'
import type { SceneCanvasArrangementPersistenceGateway } from '../ports/SceneCanvasArrangementPersistenceGateway'
import type { SceneCanvasWorkVersionGateway } from '../ports/SceneCanvasWorkVersionGateway'

export interface SceneCanvasApplicationDependencies {
  sources: {
    readProjectInputSources(
      request: ReadProjectInputSources
    ): Promise<ProjectInputSourcesSnapshot>
  }
  persistence: SceneCanvasArrangementPersistenceGateway
  versions: SceneCanvasWorkVersionGateway
  workspace: {
    inspectProjectWorkspace(
      request: EnsureProjectWorkspace
    ): Promise<ProjectWorkspaceInspection>
  }
  nextId: () => string
}
