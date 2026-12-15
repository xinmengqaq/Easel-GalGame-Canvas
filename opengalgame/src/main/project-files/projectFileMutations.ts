import {
  type DeleteProjectFile,
  type ImportProjectFilesResult,
  type ImportProjectFilesInput,
  ProjectFileErrorCodes,
  type ProjectFileScope,
  type ProjectInputSourceSummaryView,
  type RenameProjectFile
} from '@shared/project-files'
import { AppException } from '@common/errors/AppException'
import { ErrorCodes } from '@common/errors/ErrorCodes'
import { ProjectVersioningErrorCodes } from '@common/errors/ProjectVersioningErrorCodes'
import { OPERATION_ID_PATTERN } from '@shared/operationId'
import { chooseImportFileName } from './rules/chooseImportFileName'
import { evaluateFileRename } from './rules/evaluateFileRename'
import { namesInParent } from './rules/folderNameRules'
import { readCheckedCatalog, place, storedPlacements } from './projectCatalogReads'
import {
  type ProjectFilesApplicationDependencies,
  locateProject,
  requireFileOperations
} from './projectFileContext'
import type { ImportFileType, LocatedProjectFile } from './ports/ProjectFileOperationGateway'

export async function importProjectFiles(
  deps: ProjectFilesApplicationDependencies,
  request: ImportProjectFilesInput
): Promise<ImportProjectFilesResult> {
  if (request.localFilePaths.length === 0) {
    throw new AppException({ code: ErrorCodes.invalidRequest, msg: '没有选择要导入的文件' })
  }
  if (
    !Array.isArray(request.operationIds) ||
    request.operationIds.length !== request.localFilePaths.length ||
    request.operationIds.some(
      (operationId) => typeof operationId !== 'string' || !OPERATION_ID_PATTERN.test(operationId)
    )
  ) {
    throw new AppException({
      code: ErrorCodes.invalidRequest,
      msg: '导入操作标识与文件数量不一致或无效'
    })
  }
  const project = await locateProject(deps, request.projectId)
  const operations = requireFileOperations(deps)
  let catalog = await readCheckedCatalog(operations, project, request.expectedCatalogVersion)
  if (
    request.parentFolderId !== null &&
    !catalog.folders.some((folder) => folder.folderId === request.parentFolderId)
  ) {
    throw new AppException({ code: ProjectFileErrorCodes.folderMissing, msg: '文件夹不存在' })
  }
  const importedFiles: ProjectInputSourceSummaryView[] = []
  const failedFiles: ImportProjectFilesResult['failedFiles'][number][] = []
  for (const [index, localFilePath] of request.localFilePaths.entries()) {
    const inspected = await operations.files.inspectImportFile(project, localFilePath)
    if (!inspected.ok) {
      failedFiles.push({ fileName: inspected.fileName, message: inspected.message })
      continue
    }
    let fileName = inspected.fileName
    let sourceId = ''
    let operationId = ''
    try {
      operationId = request.operationIds[index] ?? ''
      if (operationId.length === 0) {
        throw new AppException({ code: ErrorCodes.invalidRequest, msg: '操作标识无效' })
      }
      fileName = chooseImportFileName(inspected.fileName, [
        ...namesInParent(catalog.folders, catalog.sources, request.parentFolderId),
        ...importedFiles.map((file) => file.name)
      ])
      sourceId = operations.createSourceId()
      const changes = await operations.files.prepareImport(
        project,
        sourceId,
        fileName,
        localFilePath
      )
      const catalogChanges = await operations.files.prepareCatalogWrite(project, {
        folders: catalog.folders,
        placements: place(catalog, sourceId, request.parentFolderId)
      })
      await operations.versions.publish({
        project,
        operationId,
        changes: [...changes, ...catalogChanges.changes],
        watchedPaths: catalogChanges.watchedPaths,
        expectedCatalogVersion: catalog.catalogVersion
      })
      importedFiles.push(summaryOf(sourceId, fileName, inspected.fileType, request.parentFolderId))
    } catch (error) {
      if (isUnclearCommit(error)) {
        const settlement = await operations.versions.readOperation(project, operationId)
        if (settlement === 'committed') {
          importedFiles.push(
            summaryOf(sourceId, fileName, inspected.fileType, request.parentFolderId)
          )
          catalog = await operations.sources.readProjectInputCatalog(project)
        } else if (settlement === 'notCommitted') {
          failedFiles.push({
            fileName: inspected.fileName,
            message: '提交未完成，请重试'
          })
        } else {
          throw new AppException({
            code: ProjectFileErrorCodes.commitUnclear,
            msg: '提交结果仍无法核对，请打开工程恢复',
            cause: error
          })
        }
      } else if (isHardImportConflict(error)) {
        throw error
      } else {
        if (process.env.OPENGALGAME_IMPORT_PROBE === '1') console.error('IMPORT_PROBE', error)
        failedFiles.push({ fileName: inspected.fileName, message: safeFileMessage(error) })
      }
      continue
    }
    catalog = await operations.sources.readProjectInputCatalog(project)
  }
  return { importedFiles, failedFiles }
}

export async function openProjectFile(
  deps: ProjectFilesApplicationDependencies,
  request: ProjectFileScope
): Promise<void> {
  const project = await locateProject(deps, request.projectId)
  const operations = requireFileOperations(deps)
  const located = await operations.files.locateProjectFile(project, request.sourceId)
  await operations.desktopOpen.open(located.absolutePath)
}

export async function renameProjectFile(
  deps: ProjectFilesApplicationDependencies,
  request: RenameProjectFile
): Promise<ProjectInputSourceSummaryView> {
  requireCallerOperationId(request.operationId)
  const project = await locateProject(deps, request.projectId)
  const operations = requireFileOperations(deps)
  const catalog = await readCheckedCatalog(operations, project, request.expectedCatalogVersion)
  const current = catalog.sources.find((source) => source.sourceId === request.sourceId)
  const located = await operations.files.locateProjectFile(project, request.sourceId)
  const occupied = namesInParent(
    catalog.folders,
    catalog.sources,
    current?.parentFolderId ?? null,
    request.sourceId
  )
  const decision = evaluateFileRename(located.fileName, request.newFileName, occupied)
  if (!decision.changed) {
    return summaryFromLocated(located, current?.parentFolderId ?? null)
  }
  const changes = await operations.files.prepareRename(project, request.sourceId, decision.fileName)
  const catalogChanges = await operations.files.prepareCatalogWrite(project, {
    folders: catalog.folders,
    placements: storedPlacements(catalog)
  })
  await operations.versions.publish({
    project,
    operationId: request.operationId,
    changes: [...changes, ...catalogChanges.changes],
    watchedPaths: catalogChanges.watchedPaths,
    expectedCatalogVersion: catalog.catalogVersion
  })
  return summaryFromLocated(
    { ...located, fileName: decision.fileName },
    current?.parentFolderId ?? null
  )
}

export async function deleteProjectFile(
  deps: ProjectFilesApplicationDependencies,
  request: DeleteProjectFile
): Promise<void> {
  requireCallerOperationId(request.operationId)
  const project = await locateProject(deps, request.projectId)
  const operations = requireFileOperations(deps)
  const catalog = await readCheckedCatalog(operations, project, request.expectedCatalogVersion)
  const changes = await operations.files.prepareDelete(project, request.sourceId)
  const catalogChanges = await operations.files.prepareCatalogWrite(project, {
    folders: catalog.folders,
    placements: storedPlacements(catalog).filter(
      (placement) => placement.sourceId !== request.sourceId
    )
  })
  await operations.versions.publish({
    project,
    operationId: request.operationId,
    changes: [...changes, ...catalogChanges.changes],
    watchedPaths: catalogChanges.watchedPaths,
    expectedCatalogVersion: catalog.catalogVersion
  })
}

export function requireCallerOperationId(operationId: string): void {
  if (typeof operationId !== 'string' || !OPERATION_ID_PATTERN.test(operationId)) {
    throw new AppException({ code: ErrorCodes.invalidRequest, msg: '操作标识无效' })
  }
}

function summaryOf(
  sourceId: string,
  fileName: string,
  fileType: ImportFileType,
  parentFolderId: string | null
): ProjectInputSourceSummaryView {
  if (fileType === 'document') {
    return {
      sourceId,
      name: fileName,
      readable: true,
      parentFolderId,
      contentKind: 'text',
      textKind: 'document'
    }
  }
  return { sourceId, name: fileName, readable: true, parentFolderId, contentKind: fileType }
}

function summaryFromLocated(
  located: LocatedProjectFile,
  parentFolderId: string | null
): ProjectInputSourceSummaryView {
  if (located.contentKind === 'text') {
    return {
      sourceId: located.sourceId,
      name: located.fileName,
      readable: located.readable,
      parentFolderId,
      contentKind: 'text',
      textKind: located.textKind ?? 'document'
    }
  }
  return {
    sourceId: located.sourceId,
    name: located.fileName,
    readable: located.readable,
    parentFolderId,
    contentKind: located.contentKind
  }
}

function isUnclearCommit(error: unknown): boolean {
  return error instanceof AppException && error.code === ProjectFileErrorCodes.commitUnclear
}

function isHardImportConflict(error: unknown): boolean {
  if (!(error instanceof AppException)) return false
  return (
    error.code === ProjectFileErrorCodes.catalogVersionChanged ||
    error.code === ProjectFileErrorCodes.contentReferenceConflict ||
    error.code === ProjectFileErrorCodes.ownershipMismatch ||
    error.code === ProjectFileErrorCodes.pathEscapesProject ||
    error.code === ProjectFileErrorCodes.readFailed ||
    error.code === ProjectVersioningErrorCodes.gitQueryFailed
  )
}

function safeFileMessage(error: unknown): string {
  if (error instanceof AppException) return error.message
  return '文件操作失败'
}
