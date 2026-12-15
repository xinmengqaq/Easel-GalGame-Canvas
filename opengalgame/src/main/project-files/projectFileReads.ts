import {
  type InspectProjectFiles,
  type ListProjectInputSources,
  ProjectFileErrorCodes,
  type ProjectFilesInspection,
  type ProjectInputCatalogView,
  type ProjectInputSourcesSnapshot,
  type ProjectMedia,
  type ReadProjectInputSources,
  type ReadProjectMedia
} from '@shared/project-files'
import { AppException } from '@common/errors/AppException'
import {
  toProjectFilesInspection,
  toProjectInputSourcesSnapshot,
  toProjectInputSourceSummary
} from './projectFilesView'
import {
  type ProjectFilesApplicationDependencies,
  locateProject,
  requireFileOperations
} from './projectFileContext'
import type { ProjectInputSource } from './models/ProjectInputSource'
import { inspectProjectFileFacts } from './rules/inspectProjectFileFacts'
import { validateProjectInputSources } from './rules/validateProjectInputSources'
import {
  duplicateSourceIds,
  validateProjectInputSourceSummary
} from './rules/validateProjectInputSourceSummary'
import { validateRequestedSourceIds } from './rules/validateRequestedSourceIds'

export async function inspectProjectFiles(
  deps: ProjectFilesApplicationDependencies,
  request: InspectProjectFiles
): Promise<ProjectFilesInspection> {
  const project = await locateProject(deps, request.projectId)
  const sources = await deps.sources.inspectProjectInputSources(project)
  const arrangements = await deps.arrangements.inspectSceneCanvasArrangements(project)
  assertSameProject(sources.projectId, project.projectId)
  assertSameProject(arrangements.projectId, project.projectId)
  for (const fact of arrangements.arrangements) {
    if (fact.availability === 'present')
      assertSameProject(fact.arrangement.projectId, project.projectId)
  }
  return toProjectFilesInspection(
    inspectProjectFileFacts({
      projectId: project.projectId,
      inputSourceFormatSupported: sources.inputSourceFormatSupported,
      canvasArrangementFormatSupported: arrangements.canvasArrangementFormatSupported,
      sources: sources.sources,
      arrangements: arrangements.arrangements,
      catalogDamaged: sources.catalogDamaged
    })
  )
}

export async function listProjectInputSources(
  deps: ProjectFilesApplicationDependencies,
  request: ListProjectInputSources
): Promise<ProjectInputCatalogView> {
  const project = await locateProject(deps, request.projectId)
  const catalog = await deps.sources.readProjectInputCatalog(project)
  const summaries = catalog.sources.map((summary) => ({
    parentFolderId: summary.parentFolderId,
    summary: validateProjectInputSourceSummary(summary)
  }))
  const duplicates = duplicateSourceIds(summaries.map((item) => item.summary.sourceId))
  return {
    projectId: project.projectId,
    catalogVersion: catalog.catalogVersion,
    folders: catalog.folders,
    sources: summaries.map((item) =>
      toProjectInputSourceSummary(
        {
          ...item.summary,
          readable: item.summary.readable && !duplicates.has(item.summary.sourceId)
        },
        item.parentFolderId
      )
    )
  }
}

export async function readProjectInputSources(
  deps: ProjectFilesApplicationDependencies,
  request: ReadProjectInputSources
): Promise<ProjectInputSourcesSnapshot> {
  validateRequestedSourceIds(request.sourceIds)
  const project = await locateProject(deps, request.projectId)
  const fact = await deps.sources.readProjectInputSources(project, request.sourceIds)
  assertSameProject(fact.projectId, project.projectId)
  if (!sameSourceSet(request.sourceIds, fact.sources)) {
    throw new AppException({
      code: ProjectFileErrorCodes.sourceSetMismatch,
      msg: '读取到的来源与请求不一致'
    })
  }
  if (typeof fact.readVersion !== 'string' || fact.readVersion.trim() === '') {
    throw new AppException({
      code: ProjectFileErrorCodes.readFailed,
      msg: '工程文件无法读取'
    })
  }
  validateProjectInputSources(fact.sources)
  return toProjectInputSourcesSnapshot(project.projectId, fact.readVersion, fact.sources)
}

export async function readProjectMedia(
  deps: ProjectFilesApplicationDependencies,
  request: ReadProjectMedia
): Promise<ProjectMedia> {
  const project = await locateProject(deps, request.projectId)
  return requireFileOperations(deps).files.readProjectMedia(project, request.sourceId)
}

function assertSameProject(actual: string, expected: string): void {
  if (actual !== expected) {
    throw new AppException({
      code: ProjectFileErrorCodes.ownershipMismatch,
      msg: '工程文件归属不匹配'
    })
  }
}

function sameSourceSet(
  requested: readonly string[],
  sources: readonly ProjectInputSource[]
): boolean {
  if (requested.length !== sources.length) return false
  const returned = sources.map((source) => source.sourceId)
  if (new Set(returned).size !== returned.length) return false
  const expected = new Set(requested)
  return returned.every((sourceId) => expected.has(sourceId))
}
