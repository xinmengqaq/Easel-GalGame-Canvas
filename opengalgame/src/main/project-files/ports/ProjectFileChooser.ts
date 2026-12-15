import type { ProjectFileAssetKind } from '@shared/project-files'

export interface ProjectFileChooser {
  chooseProjectFiles(
    mediaKinds?: readonly ProjectFileAssetKind[]
  ): Promise<readonly string[] | null>
}
