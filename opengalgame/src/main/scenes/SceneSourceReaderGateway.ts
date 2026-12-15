import type { ReadSceneSourceRequest, SceneSourceSnapshot } from './SceneSourceSnapshot'

export interface SceneSourceReaderGateway {
  readSceneSource(request: ReadSceneSourceRequest): Promise<SceneSourceSnapshot>
}
