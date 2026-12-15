import type { ProjectListQueryGateway } from '@main/projects/ports/ProjectListQueryGateway'
import type { ProjectStorageGateway } from '@main/projects/ports/ProjectStorageGateway'
import { Project } from '@main/projects/Project'
import type { ProjectDomain } from '@main/projects/ProjectDomain'
import { AppException } from '@common/errors/AppException'
import { ProjectFileErrorCodes } from '@shared/project-files'
import type { VerifiedProjectReadLocation } from './models/ProjectInputSourceReadFacts'
import type { DesktopFileOpenGateway } from './ports/DesktopFileOpenGateway'
import type { ProjectFileOperationGateway } from './ports/ProjectFileOperationGateway'
import type { ProjectInputSourceReaderGateway } from './ports/ProjectInputSourceReaderGateway'
import type { ProjectWorkVersionGateway } from './ports/ProjectWorkVersionGateway'
import type { SceneCanvasArrangementReaderGateway } from './ports/SceneCanvasArrangementReaderGateway'

export interface ProjectFilesApplicationDependencies {
  listQuery: ProjectListQueryGateway
  domain: ProjectDomain
  storage: ProjectStorageGateway
  sources: ProjectInputSourceReaderGateway
  arrangements: SceneCanvasArrangementReaderGateway
  files?: ProjectFileOperationGateway
  versions?: ProjectWorkVersionGateway
  desktopOpen?: DesktopFileOpenGateway
  createSourceId?: () => string
  createFolderId?: () => string
  createFileId?: () => string
}

export type ProjectFileOperations = {
  files: ProjectFileOperationGateway
  versions: ProjectWorkVersionGateway
  desktopOpen: DesktopFileOpenGateway
  sources: ProjectInputSourceReaderGateway
  createSourceId: () => string
  createFolderId: () => string
  createFileId: () => string
}

export async function locateProject(
  deps: ProjectFilesApplicationDependencies,
  projectId: string
): Promise<VerifiedProjectReadLocation> {
  const registration = await deps.listQuery.findRegistration(projectId)
  deps.domain.requireRegistered(registration)
  const inspection = await deps.storage.inspect({ directory: registration.directory })
  const project = Project.restoreRegisteredProject({
    workspace: inspection,
    identity: { id: registration.id }
  })
  return { projectId: project.id, location: { directory: registration.directory } }
}

export function requireFileOperations(
  deps: ProjectFilesApplicationDependencies
): ProjectFileOperations {
  const { files, versions, desktopOpen, sources, createSourceId, createFolderId, createFileId } =
    deps
  if (!files || !versions || !desktopOpen || !createSourceId) {
    throw new AppException({
      code: ProjectFileErrorCodes.fileOperationFailed,
      msg: '工程文件操作尚未装配'
    })
  }
  return {
    files,
    versions,
    desktopOpen,
    sources,
    createSourceId,
    createFolderId: createFolderId ?? createSourceId,
    createFileId: createFileId ?? createSourceId
  }
}

export async function withCatalogCommand<T>(
  deps: ProjectFilesApplicationDependencies,
  projectId: string,
  command: (project: VerifiedProjectReadLocation, operations: ProjectFileOperations) => Promise<T>
): Promise<T> {
  const project = await locateProject(deps, projectId)
  return command(project, requireFileOperations(deps))
}
