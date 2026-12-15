import { randomUUID } from 'node:crypto'
import { join } from 'node:path'

import type { ProjectFileDialogGateway } from '@main/projects/ports/ProjectFileDialogGateway'
import { ManageProjectFiles } from '@main/project-files/ManageProjectFiles'
import { ManageProjects } from '@main/projects/ManageProjects'
import { CommitProject } from '@main/projects/CommitProject'
import { ManageProjectWorkspace } from '@main/projects/ManageProjectWorkspace'
import { RecoverProjectOperations } from '@main/projects/RecoverProjectOperations'
import type { LoggerGateway } from '@main/logging/LoggerGateway'
import { ProjectDomain } from '@main/projects/ProjectDomain'
import { LocalProjectIdentityRepository } from '@main/projects/adapters/LocalProjectIdentityRepository'
import { LocalProjectNotificationGateway } from '@main/projects/adapters/LocalProjectNotificationGateway'
import { LocalProjectOperationJournalGateway } from '@main/projects/adapters/LocalProjectOperationJournalGateway'
import { LocalProjectRegistrationGateway } from '@main/projects/adapters/LocalProjectRegistrationGateway'
import { ManageProjectVersioning } from '@main/project-versioning/ManageProjectVersioning'
import type { VersionOperationRecordReadPort } from '@main/project-versioning/contracts'
import { createProjectVersioningGateways } from '@infrastructure/project-versioning/createProjectVersioningGateways'
import { LocalDesktopFileOpenGateway } from '@main/project-files/adapters/LocalDesktopFileOpenGateway'
import { LocalProjectFileOperationGateway } from '@main/project-files/adapters/LocalProjectFileOperationGateway'
import { LocalProjectInputSourceReaderGateway } from '@main/project-files/adapters/LocalProjectInputSourceReaderGateway'
import { LocalProjectWorkVersionGateway } from '@main/project-files/adapters/LocalProjectWorkVersionGateway'
import { LocalSceneCanvasArrangementInspectionGateway } from '@main/scenes/canvas/adapters/LocalSceneCanvasArrangementInspectionGateway'
import { EditSceneCanvas } from '@main/scenes/canvas/services/EditSceneCanvas'
import {
  LocalSceneCanvasArrangementPersistenceGateway,
  type SceneCanvasProjectLocation
} from '@main/scenes/canvas/adapters/LocalSceneCanvasArrangementPersistenceGateway'
import { LocalSceneCanvasWorkVersionGateway } from '@main/scenes/canvas/adapters/LocalSceneCanvasWorkVersionGateway'
import { CanvasArrangementMigration } from '@main/scenes/canvas/adapters/migration/CanvasArrangementMigration'
import { Project } from '@main/projects/Project'
import { LocalProjectBaselineGateway } from '@main/projects/adapters/LocalProjectBaselineGateway'
import { LocalProjectListQueryGateway } from '@main/projects/adapters/LocalProjectListQueryGateway'
import { RegisteredSceneLocationResolver } from '@main/scenes/RegisteredSceneLocationResolver'
import { LocalProjectStorageGateway } from '@main/projects/adapters/LocalProjectStorageGateway'
import { LocalProjectSceneIdentityGateway } from '@main/projects/adapters/LocalProjectSceneIdentityGateway'
import { LocalProjectSceneSeedGateway } from '@main/projects/adapters/LocalProjectSceneSeedGateway'
import { SerialProjectExecutionGateway } from '@main/projects/adapters/SerialProjectExecutionGateway'

export function createProjectServices(options: {
  userDirectory: string
  dialogs: ProjectFileDialogGateway
  logger: LoggerGateway
  openPath?: (absolutePath: string) => Promise<string>
  workspace?: ManageProjectWorkspace
}): {
  projects: ManageProjects
  projectFiles: ManageProjectFiles
  recovery: RecoverProjectOperations
  sceneCanvas: EditSceneCanvas
  versioning: ManageProjectVersioning
  versionRecords: VersionOperationRecordReadPort
  canvasVersions: LocalSceneCanvasWorkVersionGateway
  journal: LocalProjectOperationJournalGateway
  registration: LocalProjectRegistrationGateway
  storage: LocalProjectStorageGateway
  listQuery: LocalProjectListQueryGateway
  sceneLocations: RegisteredSceneLocationResolver
  close: () => Promise<void>
} {
  const { userDirectory, logger } = options
  const journal = new LocalProjectOperationJournalGateway(userDirectory)
  const registration = new LocalProjectRegistrationGateway(userDirectory)
  const storage = new LocalProjectStorageGateway()
  const execution = new SerialProjectExecutionGateway()
  const notifications = new LocalProjectNotificationGateway(logger)
  const domain: ProjectDomain = new ProjectDomain()
  const versionGateways = createProjectVersioningGateways(userDirectory)
  const workspace =
    options.workspace ??
    new ManageProjectWorkspace({
      identity: new LocalProjectSceneIdentityGateway(userDirectory),
      seeds: new LocalProjectSceneSeedGateway(userDirectory),
      baseline: new LocalProjectBaselineGateway(versionGateways.transactions)
    })
  const commit = new CommitProject({
    domain,
    storage,
    registration,
    journal,
    logger,
    notifications,
    workspace
  })
  const listQuery = new LocalProjectListQueryGateway(userDirectory)
  const sceneLocations = new RegisteredSceneLocationResolver(listQuery, storage)
  const sources = new LocalProjectInputSourceReaderGateway()
  const versioning = new ManageProjectVersioning({
    ...versionGateways,
    nextId: randomUUID
  })
  const projectFiles = new ManageProjectFiles({
    listQuery,
    domain,
    storage,
    sources,
    arrangements: new LocalSceneCanvasArrangementInspectionGateway(),
    files: new LocalProjectFileOperationGateway(),
    versions: new LocalProjectWorkVersionGateway(versioning, (project) =>
      sources.readProjectInputCatalog(project).then((catalog) => catalog.catalogVersion)
    ),
    desktopOpen: new LocalDesktopFileOpenGateway(options.openPath),
    createSourceId: randomUUID,
    createFolderId: randomUUID,
    createFileId: randomUUID
  })
  const projects = new ManageProjects({
    dialogs: options.dialogs,
    storage,
    journal,
    execution,
    identities: new LocalProjectIdentityRepository(userDirectory),
    domain,
    commit,
    nextId: randomUUID,
    notifications,
    listQuery,
    registration,
    logger,
    workspace,
    recoverProjectFiles: (projectId) => projectFiles.recoverProjectFiles(projectId)
  })
  const recovery = new RecoverProjectOperations({ journal, execution, commit, logger })
  const locateCanvasProject = async (projectId: string): Promise<SceneCanvasProjectLocation> => {
    const registration = await listQuery.findRegistration(projectId)
    domain.requireRegistered(registration)
    const inspection = await storage.inspect({ directory: registration.directory })
    const project = Project.restoreRegisteredProject({
      workspace: inspection,
      identity: { id: registration.id }
    })
    return { projectId: project.id, directory: registration.directory }
  }
  const canvasMigration = new CanvasArrangementMigration({
    backupRoot: join(userDirectory, 'migrations', 'scene-canvas')
  })
  const canvasVersions = new LocalSceneCanvasWorkVersionGateway(versioning, locateCanvasProject)
  const sceneCanvas = new EditSceneCanvas({
    sources: projectFiles,
    persistence: new LocalSceneCanvasArrangementPersistenceGateway(
      locateCanvasProject,
      canvasMigration
    ),
    versions: canvasVersions,
    workspace: projects,
    nextId: randomUUID
  })
  return {
    projects,
    projectFiles,
    recovery,
    sceneCanvas,
    versioning,
    versionRecords: versionGateways.records,
    canvasVersions,
    journal,
    registration,
    storage,
    listQuery,
    sceneLocations,
    close: () => execution.close()
  }
}
