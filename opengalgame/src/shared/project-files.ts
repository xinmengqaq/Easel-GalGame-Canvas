export type ProjectTextSourceKind = 'document'

export type ProjectFileAssetKind = 'image' | 'audio' | 'video'

export type ProjectInputContentKind = 'text' | ProjectFileAssetKind

type ProjectInputSourceSummaryBase = {
  sourceId: string
  name: string
  readable: boolean
  parentFolderId: string | null
}

export type ProjectInputSourceSummaryView =
  | (ProjectInputSourceSummaryBase & {
      contentKind: 'text'
      textKind: ProjectTextSourceKind
    })
  | (ProjectInputSourceSummaryBase & {
      contentKind: ProjectFileAssetKind
    })

type ProjectInputSourceIdentity = {
  sourceId: string
  version: string
}

export type ProjectDocumentImportFormat = 'markdown' | 'plainText'

export type ProjectDocumentImportInfo = {
  format: ProjectDocumentImportFormat
}

export type ProjectDocumentSourceView = ProjectInputSourceIdentity & {
  contentKind: 'text'
  textKind: 'document'
  title: string
  body: string
  topics: readonly string[]
  importInfo: ProjectDocumentImportInfo
}

export type ProjectFileAssetSourceView = ProjectInputSourceIdentity & {
  contentKind: ProjectFileAssetKind
  name: string
  fileId: string
  description: string
}

export type ProjectInputSourceView = ProjectDocumentSourceView | ProjectFileAssetSourceView

export type ImportProjectFilesResult = {
  importedFiles: readonly ProjectInputSourceSummaryView[]
  failedFiles: readonly {
    fileName: string
    message: string
  }[]
}

export type ProjectInputSourcesSnapshot = {
  projectId: string
  readVersion: string
  sources: readonly ProjectInputSourceView[]
}

export type ProjectFolderView = {
  folderId: string
  parentFolderId: string | null
  name: string
}

export type ProjectInputCatalogView = {
  projectId: string
  catalogVersion: string
  folders: readonly ProjectFolderView[]
  sources: readonly ProjectInputSourceSummaryView[]
}

export type ProjectFolderDeletionPlan = {
  folderId: string
  name: string
  catalogVersion: string
  folderCount: number
  fileCount: number
  deletionVersion: string
}

export type ProjectFileOperationSettlement =
  'committed' | 'notCommitted' | 'notStarted' | 'unsettled'

export type ProjectFileOperationSettlementResult = {
  operationId: string
  settlement: ProjectFileOperationSettlement
  linked: boolean
}

export type ProjectFileOperationRecovery = {
  operationId: string
  state: 'pending' | 'notStarted' | 'committed' | 'notCommitted'
}

export type ProjectFileDiagnosticKind =
  'missing' | 'damaged' | 'duplicateIdentity' | 'brokenReference'

export type ProjectFileDiagnosticView = {
  objectId: string
  kind: ProjectFileDiagnosticKind
}

export type ProjectFilesInspection = {
  projectId: string
  inputSourceFormatSupported: boolean
  canvasArrangementFormatSupported: boolean
  diagnostics: readonly ProjectFileDiagnosticView[]
}

export type ProjectMedia = {
  sourceId: string
  contentKind: ProjectFileAssetKind
  fileName: string
  mediaType: string
  bytes: Uint8Array
}

export type InspectProjectFiles = {
  projectId: string
}

export type ChooseProjectFiles = {
  mediaKinds?: readonly ProjectFileAssetKind[]
}

export type ListProjectInputSources = {
  projectId: string
}

export type ReadProjectInputSources = {
  projectId: string
  sourceIds: readonly string[]
}

export type ProjectCatalogWriteScope = {
  projectId: string
  expectedCatalogVersion: string
}

export type ImportProjectFilesInput = ProjectCatalogWriteScope & {
  parentFolderId: string | null
  localFilePaths: readonly string[]
  operationIds: readonly string[]
}

export type ProjectFileScope = {
  projectId: string
  sourceId: string
}

export type ReadProjectMedia = {
  projectId: string
  sourceId: string
}

export type RenameProjectFile = ProjectCatalogWriteScope & {
  operationId: string
  sourceId: string
  newFileName: string
}

export type DeleteProjectFile = ProjectCatalogWriteScope & {
  operationId: string
  sourceId: string
}

export type CreateProjectTextFile = ProjectCatalogWriteScope & {
  operationId: string
  parentFolderId: string | null
  fileName: string
  content: { textKind: 'document'; format: 'markdown' | 'plainText'; body: string }
}

export type UpdateProjectTextFileBody = {
  projectId: string
  operationId: string
  sourceId: string
  expectedSourceVersion: string
  content: { textKind: 'document'; body: string }
}

export type CreateProjectFolder = ProjectCatalogWriteScope & {
  operationId: string
  parentFolderId: string | null
  name: string
}

export type CopyProjectFile = ProjectCatalogWriteScope & {
  operationId: string
  sourceId: string
  targetFolderId: string | null
}

export type MoveProjectFile = ProjectCatalogWriteScope & {
  operationId: string
  sourceId: string
  expectedParentFolderId: string | null
  targetFolderId: string | null
}

export type CopyProjectFolder = ProjectCatalogWriteScope & {
  operationId: string
  folderId: string
  targetFolderId: string | null
}

export type RenameProjectFolder = ProjectCatalogWriteScope & {
  operationId: string
  folderId: string
  newName: string
}

export type ProjectFolderScope = {
  projectId: string
  folderId: string
}

export type ReadProjectFileOperation = {
  projectId: string
  operationId: string
}

export type RecoverProjectFileOperations = {
  projectId: string
  operationIds: readonly string[]
}

export type DeleteProjectFolder = ProjectCatalogWriteScope & {
  operationId: string
  folderId: string
  expectedDeletionVersion: string
}

export const ProjectFileErrorCodes = {
  blankSourceId: 4302,
  blankSourceVersion: 4303,
  blankSourceContent: 4304,
  invalidAssetPurpose: 4305,
  duplicateSourceId: 4307,
  blankArrangementIdentity: 4308,
  duplicateCardId: 4309,
  blankCardSourceId: 4310,
  invalidCardLayout: 4311,
  invalidUsageSettings: 4312,
  sourceMissing: 4313,
  contentDamaged: 4314,
  unsupportedFormat: 4315,
  pathEscapesProject: 4316,
  readChanged: 4317,
  readFailed: 4318,
  ownershipMismatch: 4319,
  sourceSetMismatch: 4320,
  invalidCardBinding: 4321,
  invalidFileName: 4322,
  fileNameConflict: 4323,
  fileExtensionChanged: 4324,
  importNameExhausted: 4325,
  commitUnclear: 4326,
  fileOpenFailed: 4327,
  sourceRecordMissing: 4328,
  fileOperationFailed: 4329,
  catalogDamaged: 4330,
  catalogVersionChanged: 4331,
  illegalCopyTarget: 4332,
  placementChanged: 4333,
  deletionPlanChanged: 4334,
  contentReferenceConflict: 4335,
  folderMissing: 4336,
  catalogCapacityExceeded: 4337,
  textBodyChanged: 4338
} as const

export type ProjectFileErrorCode =
  (typeof ProjectFileErrorCodes)[keyof typeof ProjectFileErrorCodes]
