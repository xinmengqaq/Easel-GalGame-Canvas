import type { SceneCanvasDefaultRelation, SceneCanvasUsage } from '../models/SceneCanvasArrangement'

import type { SceneCanvasArrangementView } from '@shared/scene-canvas'

export type SceneCanvasPreservedCardFields = {
  title: string
  summary: string
  usage: SceneCanvasUsage
}

export type SceneCanvasPreservedArrangementFields = {
  cards: ReadonlyMap<string, SceneCanvasPreservedCardFields>
  relations: ReadonlyMap<string, SceneCanvasDefaultRelation>
}

export type SceneCanvasArrangementRead = {
  arrangement: SceneCanvasArrangementView
  preserved: SceneCanvasPreservedArrangementFields
}

export interface SceneCanvasArrangementPersistenceGateway {
  readArrangement(
    projectId: string,
    sceneId: string,
    canvasId: string
  ): Promise<SceneCanvasArrangementRead | null>

  writeArrangement(
    arrangement: SceneCanvasArrangementView,
    base: SceneCanvasArrangementRead | null
  ): Promise<void>
}
