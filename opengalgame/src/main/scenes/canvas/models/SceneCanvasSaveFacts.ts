import type { SceneCanvasArrangementView, SceneCanvasSaveReason } from '@shared/scene-canvas'

export type SceneCanvasVersionKeepRequest = {
  projectId: string
  sceneId: string
  canvasId: string
  reason: SceneCanvasSaveReason
  arrangement: SceneCanvasArrangementView
  operationId: string
}

export type SceneCanvasVersionSettlement = {
  state: 'kept' | 'uncommitted' | 'failed' | 'unknown'
}

export type SceneCanvasArrangementVersion = {
  projectId: string
  sceneId: string
  canvasId: string
  arrangementVersion: string
}
