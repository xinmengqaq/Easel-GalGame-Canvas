import type { ProjectInputSourceDocument } from '@main/project-files/ProjectInputSourceDocument'
import { assertAssetMediaPath, documentBodyPath } from '@infrastructure/project-files/projectFilePaths'

export function contentRelativePath(document: ProjectInputSourceDocument): string {
  if (document.content.kind === 'document') {
    return documentBodyPath(
      document.sourceId,
      document.content.importFormat === 'markdown' ? 'md' : 'txt'
    )
  }
  return assertAssetMediaPath(document.content.mediaPath)
}
