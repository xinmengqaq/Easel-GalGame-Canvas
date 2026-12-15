import type { VerifiedProjectReadLocation } from './models/ProjectInputSourceReadFacts'
import type { ProjectInputCatalogReadFact } from './models/ProjectInputCatalogReadFacts'
import {
  type CopyProjectFile,
  type CopyProjectFolder,
  type CreateProjectFolder,
  type CreateProjectTextFile,
  type DeleteProjectFolder,
  type MoveProjectFile,
  ProjectFileErrorCodes,
  type ProjectFolderView,
  type ProjectInputSourceSummaryView,
  type ProjectInputSourceView,
  type RenameProjectFolder,
  type UpdateProjectTextFileBody
} from '@shared/project-files'
import { AppException } from '@common/errors/AppException'
import { ErrorCodes } from '@common/errors/ErrorCodes'
import type { ProjectFolder } from './models/ProjectInputCatalog'
import { evaluateFileMove } from './rules/evaluateFileMove'
import {
  chooseFolderCopyName,
  evaluateFolderRename,
  namesInParent,
  requireFolderName
} from './rules/folderNameRules'
import { chooseImportFileName } from './rules/chooseImportFileName'
import { requireSingleFileName, splitFileName } from './rules/fileNameFacts'
import { folderSubtree } from './rules/validateProjectInputCatalog'
import { validateFolderCopyTarget } from './rules/validateFolderCopyTarget'
import {
  toProjectInputSourceSummary,
  toProjectInputSource
} from './projectFilesView'
import {
  assertNameAvailable,
  type CatalogCommandDeps,
  place,
  readCheckedCatalog,
  requireFolder,
  requireParent,
  requireSource,
  storedPlacements,
  versionChanged
} from './projectCatalogReads'

export async function createProjectTextFile(
  deps: CatalogCommandDeps,
  project: VerifiedProjectReadLocation,
  request: CreateProjectTextFile
): Promise<ProjectInputSourceSummaryView> {
  const catalog = await readCheckedCatalog(deps, project, request.expectedCatalogVersion)
  requireParent(catalog, request.parentFolderId)
  const extension = request.content.format === 'markdown' ? '.md' : '.txt'
  requireMatchingExtension(request.fileName, extension)
  requireBody(request.content.body)
  assertNameAvailable(catalog, request.parentFolderId, request.fileName)
  const sourceId = deps.createSourceId()
  const textChanges = await deps.files.prepareTextCreate(project, {
    sourceId,
    fileName: request.fileName,
    textKind: 'document',
    format: request.content.format,
    body: request.content.body
  })
  const catalogChanges = await deps.files.prepareCatalogWrite(
    project,
    nextCatalog(catalog, catalog.folders, place(catalog, sourceId, request.parentFolderId))
  )
  await publish(
    deps,
    project,
    [...textChanges, ...catalogChanges.changes],
    catalogChanges.watchedPaths,
    catalog.catalogVersion,
    request.operationId
  )
  return toProjectInputSourceSummary(
    {
      sourceId,
      name: request.fileName,
      readable: true,
      contentKind: 'text',
      textKind: 'document'
    },
    request.parentFolderId
  )
}

export async function updateProjectTextFileBody(
  deps: CatalogCommandDeps,
  project: VerifiedProjectReadLocation,
  request: UpdateProjectTextFileBody
): Promise<ProjectInputSourceView> {
  const changes = await deps.files.prepareTextUpdate(project, {
    sourceId: request.sourceId,
    body: request.content.body,
    expectedVersion: request.expectedSourceVersion
  })
  const catalog = await deps.sources.readProjectInputCatalog(project)
  await publish(deps, project, changes, [], catalog.catalogVersion, request.operationId)
  const fact = await deps.sources.readProjectInputSources(project, [request.sourceId])
  const source = fact.sources.find((item) => item.sourceId === request.sourceId)
  if (fact.projectId !== project.projectId || !source) {
    throw new AppException({
      code: ProjectFileErrorCodes.sourceSetMismatch,
      msg: '读取到的来源与请求不一致'
    })
  }
  return toProjectInputSource(source)
}

export async function createProjectFolder(
  deps: CatalogCommandDeps,
  project: VerifiedProjectReadLocation,
  request: CreateProjectFolder
): Promise<ProjectFolderView> {
  const catalog = await readCheckedCatalog(deps, project, request.expectedCatalogVersion)
  requireParent(catalog, request.parentFolderId)
  requireFolderName(request.name)
  assertNameAvailable(catalog, request.parentFolderId, request.name)
  const folder: ProjectFolder = {
    folderId: deps.createFolderId(),
    parentFolderId: request.parentFolderId,
    name: request.name
  }
  await writeCatalog(
    deps,
    project,
    [...catalog.folders, folder],
    storedPlacements(catalog),
    catalog.catalogVersion,
    request.operationId
  )
  return folder
}

export async function copyProjectFile(
  deps: CatalogCommandDeps,
  project: VerifiedProjectReadLocation,
  request: CopyProjectFile
): Promise<ProjectInputSourceSummaryView> {
  requireOperationId(request.operationId)
  const catalog = await readCheckedCatalog(deps, project, request.expectedCatalogVersion)
  const source = requireSource(catalog, request.sourceId)
  if (!source.readable) {
    throw new AppException({ code: ProjectFileErrorCodes.contentDamaged, msg: '工程文件内容损坏' })
  }
  requireParent(catalog, request.targetFolderId)
  const fileName = chooseImportFileName(
    source.name,
    namesInParent(catalog.folders, catalog.sources, request.targetFolderId)
  )
  const newSourceId = deps.createSourceId()
  const copied = await deps.files.prepareFileCopy(project, {
    sourceId: source.sourceId,
    newSourceId,
    newFileId: deps.createFileId(),
    fileName
  })
  const catalogChanges = await deps.files.prepareCatalogWrite(
    project,
    nextCatalog(catalog, catalog.folders, place(catalog, newSourceId, request.targetFolderId))
  )
  await publish(
    deps,
    project,
    [...copied.changes, ...catalogChanges.changes],
    [...copied.watchedPaths, ...catalogChanges.watchedPaths],
    catalog.catalogVersion,
    request.operationId
  )
  return toProjectInputSourceSummary(
    { ...source, sourceId: newSourceId, name: fileName, readable: true },
    request.targetFolderId
  )
}

export async function moveProjectFile(
  deps: CatalogCommandDeps,
  project: VerifiedProjectReadLocation,
  request: MoveProjectFile
): Promise<ProjectInputSourceSummaryView> {
  requireOperationId(request.operationId)
  const catalog = await readCheckedCatalog(deps, project, request.expectedCatalogVersion)
  const source = requireSource(catalog, request.sourceId)
  requireParent(catalog, request.targetFolderId)
  const decision = evaluateFileMove({
    currentParentFolderId: source.parentFolderId,
    expectedParentFolderId: request.expectedParentFolderId,
    targetFolderId: request.targetFolderId,
    fileName: source.name,
    occupiedNamesInTarget: namesInParent(catalog.folders, catalog.sources, request.targetFolderId)
  })
  if (!decision.changed) return toProjectInputSourceSummary(source, source.parentFolderId)
  await writeCatalog(
    deps,
    project,
    catalog.folders,
    place(catalog, source.sourceId, request.targetFolderId),
    catalog.catalogVersion,
    request.operationId
  )
  return toProjectInputSourceSummary(source, request.targetFolderId)
}

export async function copyProjectFolder(
  deps: CatalogCommandDeps,
  project: VerifiedProjectReadLocation,
  request: CopyProjectFolder
): Promise<ProjectFolderView> {
  requireOperationId(request.operationId)
  const catalog = await readCheckedCatalog(deps, project, request.expectedCatalogVersion)
  const root = requireFolder(catalog, request.folderId)
  requireParent(catalog, request.targetFolderId)
  validateFolderCopyTarget(catalog.folders, request.folderId, request.targetFolderId)
  const subtree = folderSubtree(catalog.folders, request.folderId)
  const folderIds = new Set(subtree.map((folder) => folder.folderId))
  const sources = catalog.sources.filter(
    (source) => source.parentFolderId !== null && folderIds.has(source.parentFolderId)
  )
  if (sources.some((source) => !source.readable)) {
    throw new AppException({ code: ProjectFileErrorCodes.contentDamaged, msg: '工程文件内容损坏' })
  }
  const folderIdsNext = new Map(subtree.map((folder) => [folder.folderId, deps.createFolderId()]))
  const topName = chooseFolderCopyName(
    root.name,
    namesInParent(catalog.folders, catalog.sources, request.targetFolderId)
  )
  const copiedFolders = subtree.map((folder) => ({
    folderId: folderIdsNext.get(folder.folderId) ?? folder.folderId,
    parentFolderId:
      folder.folderId === root.folderId
        ? request.targetFolderId
        : (folderIdsNext.get(folder.parentFolderId ?? '') ?? null),
    name: folder.folderId === root.folderId ? topName : folder.name
  }))
  const copies = sources.map((source) => ({
    sourceId: source.sourceId,
    newSourceId: deps.createSourceId(),
    newFileId: deps.createFileId(),
    fileName: source.name
  }))
  const copied = await deps.files.prepareSubtreeCopy(project, copies)
  const placements = [
    ...storedPlacements(catalog),
    ...copies
      .map((copy, index) => ({
        sourceId: copy.newSourceId,
        parentFolderId: folderIdsNext.get(sources[index]?.parentFolderId ?? '') ?? null
      }))
      .filter(
        (placement): placement is { sourceId: string; parentFolderId: string } =>
          placement.parentFolderId !== null
      )
  ]
  const catalogChanges = await deps.files.prepareCatalogWrite(project, {
    folders: [...catalog.folders, ...copiedFolders],
    placements
  })
  await publish(
    deps,
    project,
    [...copied.changes, ...catalogChanges.changes],
    [...copied.watchedPaths, ...catalogChanges.watchedPaths],
    catalog.catalogVersion,
    request.operationId
  )
  const created = copiedFolders[0]
  if (!created) {
    throw new AppException({ code: ProjectFileErrorCodes.folderMissing, msg: '文件夹不存在' })
  }
  return created
}

export async function renameProjectFolder(
  deps: CatalogCommandDeps,
  project: VerifiedProjectReadLocation,
  request: RenameProjectFolder
): Promise<ProjectFolderView> {
  const catalog = await readCheckedCatalog(deps, project, request.expectedCatalogVersion)
  const folder = requireFolder(catalog, request.folderId)
  const decision = evaluateFolderRename(
    folder.name,
    request.newName,
    namesInParent(catalog.folders, catalog.sources, folder.parentFolderId, folder.folderId)
  )
  if (!decision.changed) return folder
  const folders = catalog.folders.map((item) =>
    item.folderId === folder.folderId ? { ...item, name: decision.name } : item
  )
  await writeCatalog(
    deps,
    project,
    folders,
    storedPlacements(catalog),
    catalog.catalogVersion,
    request.operationId
  )
  return { ...folder, name: decision.name }
}

export async function deleteProjectFolder(
  deps: CatalogCommandDeps,
  project: VerifiedProjectReadLocation,
  request: DeleteProjectFolder
): Promise<void> {
  const plan = await deps.sources.readFolderDeletionPlan(project, request.folderId)
  if (plan.catalogVersion !== request.expectedCatalogVersion) throw versionChanged()
  if (plan.deletionVersion !== request.expectedDeletionVersion) {
    throw new AppException({
      code: ProjectFileErrorCodes.deletionPlanChanged,
      msg: '删除计划已变化，请重新核对'
    })
  }
  const catalog = await readCheckedCatalog(deps, project, plan.catalogVersion)
  const subtree = folderSubtree(catalog.folders, request.folderId)
  const folderIds = new Set(subtree.map((folder) => folder.folderId))
  const sourceIds = catalog.sources
    .filter((source) => source.parentFolderId !== null && folderIds.has(source.parentFolderId))
    .map((source) => source.sourceId)
  const prepared = await deps.files.prepareOwnedDeletes(project, sourceIds)
  const fresh = await deps.sources.readFolderDeletionPlan(project, request.folderId)
  if (fresh.deletionVersion !== plan.deletionVersion) {
    throw new AppException({
      code: ProjectFileErrorCodes.deletionPlanChanged,
      msg: '删除计划已变化，请重新核对'
    })
  }
  const remainingFolders = catalog.folders.filter((folder) => !folderIds.has(folder.folderId))
  const remainingPlacements = storedPlacements(catalog).filter(
    (placement) => !sourceIds.includes(placement.sourceId)
  )
  const catalogChanges = await deps.files.prepareCatalogWrite(project, {
    folders: remainingFolders,
    placements: remainingPlacements
  })
  await publish(
    deps,
    project,
    [...prepared.changes, ...catalogChanges.changes],
    [...prepared.watchedPaths, ...catalogChanges.watchedPaths],
    catalog.catalogVersion,
    request.operationId
  )
}

async function writeCatalog(
  deps: CatalogCommandDeps,
  project: VerifiedProjectReadLocation,
  folders: readonly ProjectFolder[],
  placements: readonly { sourceId: string; parentFolderId: string }[],
  expectedCatalogVersion: string,
  operationId: string
): Promise<void> {
  const prepared = await deps.files.prepareCatalogWrite(project, { folders, placements })
  await publish(
    deps,
    project,
    prepared.changes,
    prepared.watchedPaths,
    expectedCatalogVersion,
    operationId
  )
}

async function publish(
  deps: CatalogCommandDeps,
  project: VerifiedProjectReadLocation,
  changes: readonly {
    relativePath: string
    action: 'add' | 'modify' | 'delete'
    bytes?: Uint8Array
    sourceFile?: string
  }[],
  watchedPaths: readonly string[],
  expectedCatalogVersion: string,
  operationId: string
): Promise<void> {
  requireOperationId(operationId)
  if (changes.length === 0) return
  await deps.versions.publish({
    project,
    operationId,
    changes,
    watchedPaths,
    expectedCatalogVersion
  })
}

function requireOperationId(operationId: string): void {
  if (typeof operationId !== 'string' || operationId.trim() === '') {
    throw new AppException({ code: ErrorCodes.invalidRequest, msg: '操作标识无效' })
  }
}

function requireMatchingExtension(fileName: string, extension: string): void {
  requireSingleFileName(fileName)
  const actual = splitFileName(fileName).extension
  if (actual?.toLowerCase() !== extension) {
    throw new AppException({
      code: ProjectFileErrorCodes.invalidFileName,
      msg: '文件名与所选格式不一致'
    })
  }
}

function requireBody(body: string): void {
  if (typeof body !== 'string' || body.trim() === '') {
    throw new AppException({
      code: ProjectFileErrorCodes.blankSourceContent,
      msg: '正文不能为空'
    })
  }
}

function nextCatalog(
  catalog: ProjectInputCatalogReadFact,
  folders: readonly ProjectFolder[],
  placements: readonly { sourceId: string; parentFolderId: string }[]
): {
  folders: readonly ProjectFolder[]
  placements: readonly { sourceId: string; parentFolderId: string }[]
} {
  void catalog
  return { folders, placements }
}
