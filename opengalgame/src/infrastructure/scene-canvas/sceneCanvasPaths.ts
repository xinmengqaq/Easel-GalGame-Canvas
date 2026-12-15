import { encodeStorageKey } from '@main/project-files/projectFileStorage'

export const CANVAS_DIRECTORY = '.opengalgame/canvases'

export function arrangementPath(sceneId: string, canvasId: string): string {
  return `${CANVAS_DIRECTORY}/${encodeStorageKey(sceneId)}/${encodeStorageKey(canvasId)}.json`
}
