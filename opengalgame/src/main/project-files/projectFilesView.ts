import type {
  ProjectFileAssetSourceView,
  ProjectFilesInspection,
  ProjectInputSourceSummaryView,
  ProjectInputSourcesSnapshot,
  ProjectInputSourceView
} from '@shared/project-files'
import type { ProjectFileInspection } from '@main/project-files/models/ProjectFileDiagnostic'
import type {
  ProjectFileAssetSource,
  ProjectInputSource,
  ProjectInputSourceSummary
} from '@main/project-files/models/ProjectInputSource'

export function toProjectInputSourceSummary(
  summary: ProjectInputSourceSummary,
  parentFolderId: string | null
): ProjectInputSourceSummaryView {
  if (summary.contentKind === 'text') {
    return {
      sourceId: summary.sourceId,
      name: summary.name,
      readable: summary.readable,
      parentFolderId,
      contentKind: 'text',
      textKind: summary.textKind
    }
  }
  return {
    sourceId: summary.sourceId,
    name: summary.name,
    readable: summary.readable,
    parentFolderId,
    contentKind: summary.contentKind
  }
}

export function toProjectInputSource(source: ProjectInputSource): ProjectInputSourceView {
  switch (source.contentKind) {
    case 'text':
      return {
        sourceId: source.sourceId,
        version: source.version,
        contentKind: 'text',
        textKind: 'document',
        title: source.title,
        body: source.body,
        topics: [...source.topics],
        importInfo: { format: source.importFormat }
      }
    default:
      return toAssetSource(source)
  }
}

export function toProjectInputSourcesSnapshot(
  projectId: string,
  readVersion: string,
  sources: readonly ProjectInputSource[]
): ProjectInputSourcesSnapshot {
  return {
    projectId,
    readVersion,
    sources: sources.map(toProjectInputSource)
  }
}

export function toProjectFilesInspection(
  inspection: ProjectFileInspection
): ProjectFilesInspection {
  return {
    projectId: inspection.projectId,
    inputSourceFormatSupported: inspection.inputSourceFormatSupported,
    canvasArrangementFormatSupported: inspection.canvasArrangementFormatSupported,
    diagnostics: inspection.diagnostics.map((diagnostic) => ({
      objectId: diagnostic.objectId,
      kind: diagnostic.kind
    }))
  }
}

function toAssetSource(source: ProjectFileAssetSource): ProjectFileAssetSourceView {
  return {
    sourceId: source.sourceId,
    version: source.version,
    contentKind: source.contentKind,
    name: source.name,
    fileId: source.fileId,
    description: source.description
  }
}
