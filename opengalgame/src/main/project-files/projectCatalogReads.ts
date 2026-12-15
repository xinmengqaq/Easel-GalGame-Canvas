import type { VerifiedProjectReadLocation } from './models/ProjectInputSourceReadFacts'
import type { ProjectInputCatalogReadFact } from './models/ProjectInputCatalogReadFacts'
import {
  ProjectFileErrorCodes,
  type ProjectFolderDeletionPlan,
  type ProjectFolderScope
} from '@shared/project-files'
import type { ProjectFileOperationGateway } from './ports/ProjectFileOperationGateway'
import type { ProjectInputSourceReaderGateway } from './ports/ProjectInputSourceReaderGateway'
import type { ProjectWorkVersionGateway } from './ports/ProjectWorkVersionGateway'
import { AppException } from '@common/errors/AppException'
import type { ProjectFolder } from '@main/project-files/models/ProjectInputCatalog'
import { namesInParent } from '@main/project-files/rules/folderNameRules'

export type CatalogCommandDeps = {
  sources: ProjectInputSourceReaderGateway
  files: ProjectFileOperationGateway
  versions: ProjectWorkVersionGateway
  createSourceId: () => string
  createFolderId: () => string
  createFileId: () => string
}

export async function readProjectFolderDeletionPlan(
  deps: CatalogCommandDeps,
  project: VerifiedProjectReadLocation,
  request: ProjectFolderScope
): Promise<ProjectFolderDeletionPlan> {
  return deps.sources.readFolderDeletionPlan(project, request.folderId)
}

export async function readCheckedCatalog(
  deps: CatalogCommandDeps,
  project: VerifiedProjectReadLocation,
  expectedCatalogVersion: string
): Promise<ProjectInputCatalogReadFact> {
  const catalog = await deps.sources.readProjectInputCatalog(project)
  if (catalog.catalogVersion !== expectedCatalogVersion) throw versionChanged()
  return catalog
}

export function storedPlacements(
  catalog: ProjectInputCatalogReadFact
): { sourceId: string; parentFolderId: string }[] {
  return catalog.sources.flatMap((source) =>
    source.parentFolderId === null
      ? []
      : [{ sourceId: source.sourceId, parentFolderId: source.parentFolderId }]
  )
}

export function place(
  catalog: ProjectInputCatalogReadFact,
  sourceId: string,
  parentFolderId: string | null
): { sourceId: string; parentFolderId: string }[] {
  const rest = storedPlacements(catalog).filter((placement) => placement.sourceId !== sourceId)
  return parentFolderId === null ? rest : [...rest, { sourceId, parentFolderId }]
}

export function requireParent(
  catalog: ProjectInputCatalogReadFact,
  parentFolderId: string | null
): void {
  if (parentFolderId === null) return
  if (!catalog.folders.some((folder) => folder.folderId === parentFolderId)) {
    throw new AppException({ code: ProjectFileErrorCodes.folderMissing, msg: '文件夹不存在' })
  }
}

export function requireSource(
  catalog: ProjectInputCatalogReadFact,
  sourceId: string
): ProjectInputCatalogReadFact['sources'][number] {
  const source = catalog.sources.find((item) => item.sourceId === sourceId)
  if (!source) {
    throw new AppException({
      code: ProjectFileErrorCodes.sourceRecordMissing,
      msg: '来源记录不存在'
    })
  }
  return source
}

export function requireFolder(
  catalog: ProjectInputCatalogReadFact,
  folderId: string
): ProjectFolder {
  const folder = catalog.folders.find((item) => item.folderId === folderId)
  if (!folder) {
    throw new AppException({ code: ProjectFileErrorCodes.folderMissing, msg: '文件夹不存在' })
  }
  return folder
}

export function assertNameAvailable(
  catalog: ProjectInputCatalogReadFact,
  parentFolderId: string | null,
  name: string
): void {
  const occupied = namesInParent(catalog.folders, catalog.sources, parentFolderId)
  if (occupied.some((item) => item.toLowerCase() === name.toLowerCase())) {
    throw new AppException({
      code: ProjectFileErrorCodes.fileNameConflict,
      msg: '该名称已被占用'
    })
  }
}

export function versionChanged(): AppException {
  return new AppException({
    code: ProjectFileErrorCodes.catalogVersionChanged,
    msg: '目录已变化，请重新核对'
  })
}
