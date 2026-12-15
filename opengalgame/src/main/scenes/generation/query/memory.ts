import type { SceneGenerationThread } from '@shared/sceneGenerationRequest'
import type { SceneGenerationMemoryClearResult } from '@shared/sceneGenerationView'
import { threadKey } from '@main/scenes/generation/policies'
import {
  SceneGenerationCoordinator,
  type SceneGenerationDependencies
} from '@main/scenes/generation/run/coordinator'
export class ClearSceneGenerationMemory {
  constructor(
    private readonly deps: SceneGenerationDependencies,
    private readonly coordinator: SceneGenerationCoordinator
  ) {}
  clearSceneGenerationMemory(
    request: SceneGenerationThread
  ): Promise<SceneGenerationMemoryClearResult> {
    return this.coordinator.serialize(threadKey(request), async () => {
      await this.coordinator.requireIdleThread(request)
      await this.deps.memory.clearMemory(request)
      return { threadId: request.threadId, cleared: true }
    })
  }
}
