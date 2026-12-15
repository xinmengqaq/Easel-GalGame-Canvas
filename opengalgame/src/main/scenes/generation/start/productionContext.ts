import type { SceneGenerationProductionContext } from '@main/scenes/generation/contracts'
import type { SceneSourceLocation } from '@main/scenes/SceneSourceLocation'
import type { SceneLocationQuery, SceneLocationResolver } from '@main/scenes/SceneLocationResolver'
export class RegisteredSceneProductionContext implements SceneGenerationProductionContext {
  constructor(private readonly locations: SceneLocationResolver) {}

  resolveRegisteredScene(scene: SceneLocationQuery): Promise<SceneSourceLocation> {
    return this.locations.resolveRegisteredScene(scene)
  }
}
