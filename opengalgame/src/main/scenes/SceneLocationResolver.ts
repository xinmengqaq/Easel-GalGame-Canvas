import type { SceneSourceLocation } from './SceneSourceLocation'

export type SceneLocationQuery = {
  readonly projectId: string
  readonly sceneId: string
}

export interface SceneLocationResolver {
  resolveRegisteredScene(scene: SceneLocationQuery): Promise<SceneSourceLocation>
}
