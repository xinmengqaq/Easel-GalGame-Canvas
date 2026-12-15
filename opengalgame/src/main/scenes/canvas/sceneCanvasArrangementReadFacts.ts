import { digestVersionParts } from '@main/project-files/projectFileStorage'

export function toArrangementVersion(
  projectId: string,
  sceneId: string,
  canvasId: string,
  fileDigest: string
): string {
  return digestVersionParts([
    'project-file-arrangement-v1',
    projectId,
    sceneId,
    canvasId,
    fileDigest
  ])
}
