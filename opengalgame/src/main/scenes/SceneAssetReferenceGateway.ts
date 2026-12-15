import type { ParsedScene } from './ParsedScene'
import type { SceneReferenceFact } from './SceneReferenceFact'
import type { SceneSourceSnapshot } from './SceneSourceSnapshot'

export interface SceneAssetReferenceGateway {
  checkSceneAssetReferences(
    snapshot: SceneSourceSnapshot,
    scene: ParsedScene
  ): Promise<readonly SceneReferenceFact[]>
}
