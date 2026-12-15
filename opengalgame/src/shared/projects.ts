export type CreateProject = {
  operationId: string
  name: string
  synopsis?: string
}

export type ImportProject = {
  operationId: string
}

export type ListProjects = {
  offset: number
  limit: number
}

export type OpenProject = {
  id: string
}

export type RenameProject = {
  id: string
  name: string
  synopsis?: string
}

export type UnregisterProjectRequest = {
  id: string
}

export type EnsureProjectWorkspace = {
  projectId: string
}

export type ProjectOperationOutcome =
  | { status: 'cancelled' }
  | { status: 'completed'; projectId: string; name: string }

export type ProjectProgress = {
  operationId: string
  stage: 'selecting' | 'inspecting' | 'initializing' | 'registering' | 'completed'
  projectId?: string
  event?: 'created' | 'imported'
}

export type ProjectProgressListener = (progress: ProjectProgress) => void

export type ProjectSummary = {
  id: string
  name: string
  synopsis: string
}

export type ProjectListEntry =
  | ({ status: 'available' } & ProjectSummary)
  | { status: 'unavailable'; id: string; code: number; msg: string }

export type ProjectListPage = {
  entries: ProjectListEntry[]
  total: number
  offset: number
  limit: number
}

export type UnregisterProjectResult = {
  id: string
}

export type ProjectSaveLocation = {
  directory: string
}

export type ProjectWorkspace = {
  projectId: string
  sceneId: string
  canvasId: string
}

export type ProjectWorkspaceInspection = {
  ready: boolean
  sceneId?: string
  canvasId?: string
}

export const ProjectErrorCodes = {
  emptyName: 1101,
  nameTooLong: 1102,
  synopsisTooLong: 1103,
  invalidId: 1104,
  unsupportedPackageFormat: 1201,
  unsupportedFormatVersion: 1202,
  packageCorrupted: 1203,
  unsafePackagePath: 1204,
  alreadyRegistered: 1205,
  missingRequiredContent: 1206,
  invalidBusinessReference: 1207,
  packageChecksumFailed: 1208,
  notRegistered: 1209,
  destinationNotWritable: 1301,
  diskFull: 1302,
  destinationOccupied: 1303,
  storageFailed: 1304,
  publishFailed: 1305,
  registrationFailed: 1306,
  stagingCleanupFailed: 1307,
  selectedFileMissing: 1308,
  workspaceNotReady: 1309
} as const

export type ProjectErrorCode = (typeof ProjectErrorCodes)[keyof typeof ProjectErrorCodes]
