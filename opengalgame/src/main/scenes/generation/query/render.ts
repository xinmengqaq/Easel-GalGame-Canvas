import type {
  SceneGenerationScope,
  ListUnfinishedSceneGenerations
} from '@shared/sceneGenerationRequest'
import type {
  SceneGenerationRenderStatus,
  SceneGenerationRenderProgressEvent,
  SceneGenerationTimelineEntry,
  SceneGenerationUnfinishedPage
} from '@shared/sceneGenerationRender'
import { toRenderStatus } from './renderProjection'
import {
  checkpointCanContinue,
  type SceneGenerationCoordinator,
  type SceneGenerationDependencies
} from '@main/scenes/generation/run/coordinator'
import { operationKey } from '@main/scenes/generation/policies'
import type { SceneGenerationContext } from '@main/scenes/generation/run/application'
import {
  GetLatestSceneGeneration,
  ListSceneGenerationTimeline,
  QueryUnfinishedSceneGenerations,
  SubscribeSceneGenerationProgress
} from './status'
import type { SaveSceneCanvasArrangement, SceneCanvasArrangementView } from '@shared/scene-canvas'
import type { SceneCanvasWorkVersionGateway } from '@main/scenes/canvas/ports/SceneCanvasWorkVersionGateway'
import type {
  SceneCandidatePreviewGateway,
  SceneGenerationProductionContext
} from '@main/scenes/generation/contracts'
export type Unsubscribe = () => void

export class GetSceneGenerationRenderStatus {
  constructor(private readonly context: SceneGenerationContext) {}

  async getSceneGenerationRenderStatus(
    request: SceneGenerationScope
  ): Promise<SceneGenerationRenderStatus> {
    const execution = await this.context.coordinator.requireExecution(request)
    return toRenderStatus(
      execution,
      await checkpointCanContinue(this.context.deps, execution),
      this.context.deps.workflow.capabilities(),
      this.context.coordinator.activeExecutions.has(operationKey(request))
    )
  }
}


export class QuerySceneGenerationRender {
  private readonly renderStatus: GetSceneGenerationRenderStatus
  private readonly progress: SubscribeSceneGenerationProgress
  private readonly timeline: ListSceneGenerationTimeline
  private readonly latest: GetLatestSceneGeneration
  private readonly unfinished: QueryUnfinishedSceneGenerations

  constructor(deps: SceneGenerationDependencies, coordinator: SceneGenerationCoordinator) {
    const context: SceneGenerationContext = { deps, coordinator }
    this.renderStatus = new GetSceneGenerationRenderStatus(context)
    this.progress = new SubscribeSceneGenerationProgress(context)
    this.timeline = new ListSceneGenerationTimeline(context)
    this.latest = new GetLatestSceneGeneration(context)
    this.unfinished = new QueryUnfinishedSceneGenerations(context)
  }

  async getSceneGenerationRenderStatus(
    request: SceneGenerationScope
  ): Promise<SceneGenerationRenderStatus> {
    return this.renderStatus.getSceneGenerationRenderStatus(request)
  }

  subscribeSceneGenerationProgress(
    request: SceneGenerationScope,
    publish: (event: SceneGenerationRenderProgressEvent) => void
  ): Unsubscribe {
    return this.progress.subscribeSceneGenerationProgress(request, publish)
  }

  async listSceneGenerationTimeline(
    request: SceneGenerationScope
  ): Promise<readonly SceneGenerationTimelineEntry[]> {
    return this.timeline.listSceneGenerationTimeline(request)
  }

  async findLatestSceneGeneration(request: {
    projectId: string
    sceneId: string
  }): Promise<SceneGenerationRenderStatus | null> {
    return this.latest.findLatestSceneGeneration(request)
  }

  async listUnfinishedSceneGenerations(
    request: ListUnfinishedSceneGenerations
  ): Promise<SceneGenerationUnfinishedPage> {
    return this.unfinished.listUnfinishedSceneGenerations(request)
  }
}


export interface SceneGenerationRenderDependencies {
  readonly canvasVersions: SceneCanvasWorkVersionGateway
  readonly saveArrangement: (request: SaveSceneCanvasArrangement) => Promise<void>
  readonly readCurrentArrangement: (request: {
    projectId: string
    sceneId: string
    canvasId: string
  }) => Promise<SceneCanvasArrangementView | null>
  readonly production: SceneGenerationProductionContext
  readonly preview: SceneCandidatePreviewGateway
}
