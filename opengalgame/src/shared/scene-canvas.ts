import { z } from 'zod'

export type SceneCanvasCardLayoutView = {
  x: number
  y: number
  width: number
  height: number
}

export type SceneCanvasViewportView = {
  x: number
  y: number
  zoom: number
}

export type SceneCanvasWebgalPresetView = {
  command: string
  name: string
}
export type SceneCanvasImageRoleView = 'background' | 'cg' | 'characterImage' | 'avatar'

export type SceneCanvasAudioRoleView = 'music' | 'soundEffect' | 'voice'

export type SceneCanvasDocumentCardView = {
  kind: 'document'
  cardId: string
  sourceId: string
  title: string
  summary: string
  layout: SceneCanvasCardLayoutView
}

export type SceneCanvasImageCardView = {
  kind: 'image'
  cardId: string
  sourceId: string
  role: SceneCanvasImageRoleView
  title: string
  summary: string
  layout: SceneCanvasCardLayoutView
}

export type SceneCanvasAudioCardView = {
  kind: 'audio'
  cardId: string
  sourceId: string
  role: SceneCanvasAudioRoleView
  title: string
  summary: string
  layout: SceneCanvasCardLayoutView
}

export type SceneCanvasVideoCardView = {
  kind: 'video'
  cardId: string
  sourceId: string
  title: string
  summary: string
  layout: SceneCanvasCardLayoutView
}

export type SceneCanvasPromptReferenceView = {
  cardId: string
  displayName?: string
}

export type SceneCanvasPromptCardView = {
  kind: 'prompt'
  cardId: string
  body: string
  references: readonly SceneCanvasPromptReferenceView[]
  layout: SceneCanvasCardLayoutView
}

export type SceneCanvasAnimationCardView = {
  kind: 'animation'
  cardId: string
  webgalPreset: SceneCanvasWebgalPresetView | null
  layout: SceneCanvasCardLayoutView
}

export type SceneCanvasEffectCardView = {
  kind: 'effect'
  cardId: string
  webgalPreset: SceneCanvasWebgalPresetView | null
  layout: SceneCanvasCardLayoutView
}

export type SceneCanvasFieldCardView = SceneCanvasAnimationCardView | SceneCanvasEffectCardView

export type SceneCanvasSourceCardView =
  | SceneCanvasDocumentCardView
  | SceneCanvasImageCardView
  | SceneCanvasAudioCardView
  | SceneCanvasVideoCardView

export type SceneCanvasCardView =
  SceneCanvasSourceCardView | SceneCanvasPromptCardView | SceneCanvasFieldCardView

export type SceneCanvasRelationView = {
  relationId: string
  fromCardId: string
  toCardId: string
  specificName: string
  recordCardId: string | null
}

export type SceneCanvasArrangementView = {
  projectId: string
  sceneId: string
  canvasId: string
  viewport: SceneCanvasViewportView
  cards: readonly SceneCanvasCardView[]
  relations: readonly SceneCanvasRelationView[]
}

export type SceneCanvasEditRequest = {
  projectId: string
  sceneId: string
  canvasId: string
  arrangement: SceneCanvasArrangementView
}

export type SceneCanvasSaveReason = 'periodic' | 'manual' | 'beforeGeneration'

export type ReadSceneCanvasArrangement = {
  projectId: string
  sceneId: string
  canvasId: string
}

export type SaveSceneCanvasArrangement = {
  projectId: string
  sceneId: string
  canvasId: string
  reason: SceneCanvasSaveReason
  arrangement: SceneCanvasArrangementView
}

export type CreateSceneCanvasSourceCard = SceneCanvasEditRequest & {
  sourceId: string
  layout: SceneCanvasCardLayoutView
}

export type CreateSceneCanvasPromptCard = SceneCanvasEditRequest & {
  layout: SceneCanvasCardLayoutView
}

export type CreateSceneCanvasFieldCard = SceneCanvasEditRequest & {
  kind: 'animation' | 'effect'
  layout: SceneCanvasCardLayoutView
}

export type EditSceneCanvasCard = SceneCanvasEditRequest & {
  cardId: string
  title?: string
  summary?: string
}

export type EditSceneCanvasPromptBody = SceneCanvasEditRequest & {
  cardId: string
  body: string
}

export type BindSceneCanvasFieldCardPreset = SceneCanvasEditRequest & {
  cardId: string
  preset: SceneCanvasWebgalPresetView | null
}

export type EditSceneCanvasMediaRole = SceneCanvasEditRequest & {
  cardId: string
  role: SceneCanvasImageRoleView | SceneCanvasAudioRoleView
}

export type CopySceneCanvasCard = SceneCanvasEditRequest & {
  cardId: string
  layout: SceneCanvasCardLayoutView
}

export type DeleteSceneCanvasCard = SceneCanvasEditRequest & {
  cardId: string
}

export type ConnectSceneCanvasCards = SceneCanvasEditRequest & {
  fromCardId: string
  toCardId: string
}

export type DisconnectSceneCanvasCards = SceneCanvasEditRequest & {
  relationId: string
}

export type EditSceneCanvasRelationName = SceneCanvasEditRequest & {
  relationId: string
  specificName: string
}

export type AttachSceneCanvasRelationRecord = SceneCanvasEditRequest & {
  relationId: string
  recordCardId: string
}

export type DetachSceneCanvasRelationRecord = SceneCanvasEditRequest & {
  relationId: string
}

const layoutSchema = z.strictObject({
  x: z.number(),
  y: z.number(),
  width: z.number(),
  height: z.number()
})

const promptReferenceSchema = z.strictObject({
  cardId: z.string(),
  displayName: z.string().optional()
})

const presetSchema = z.strictObject({
  command: z.string(),
  name: z.string()
})

export const sceneCanvasArrangementSchema = z.strictObject({
  projectId: z.string(),
  sceneId: z.string(),
  canvasId: z.string(),
  viewport: z.strictObject({
    x: z.number(),
    y: z.number(),
    zoom: z.number()
  }),
  cards: z.array(
    z.discriminatedUnion('kind', [
      z.strictObject({
        kind: z.literal('document'),
        cardId: z.string(),
        sourceId: z.string(),
        title: z.string(),
        summary: z.string(),
        layout: layoutSchema
      }),
      z.strictObject({
        kind: z.literal('image'),
        cardId: z.string(),
        sourceId: z.string(),
        role: z.enum(['background', 'cg', 'characterImage', 'avatar']),
        title: z.string(),
        summary: z.string(),
        layout: layoutSchema
      }),
      z.strictObject({
        kind: z.literal('audio'),
        cardId: z.string(),
        sourceId: z.string(),
        role: z.enum(['music', 'soundEffect', 'voice']),
        title: z.string(),
        summary: z.string(),
        layout: layoutSchema
      }),
      z.strictObject({
        kind: z.literal('video'),
        cardId: z.string(),
        sourceId: z.string(),
        title: z.string(),
        summary: z.string(),
        layout: layoutSchema
      }),
      z.strictObject({
        kind: z.literal('prompt'),
        cardId: z.string(),
        body: z.string(),
        references: z.array(promptReferenceSchema),
        layout: layoutSchema
      }),
      z.strictObject({
        kind: z.literal('animation'),
        cardId: z.string(),
        webgalPreset: presetSchema.nullable(),
        layout: layoutSchema
      }),
      z.strictObject({
        kind: z.literal('effect'),
        cardId: z.string(),
        webgalPreset: presetSchema.nullable(),
        layout: layoutSchema
      })
    ])
  ),
  relations: z.array(
    z.strictObject({
      relationId: z.string(),
      fromCardId: z.string(),
      toCardId: z.string(),
      specificName: z.string(),
      recordCardId: z.string().nullable()
    })
  )
})

export const sceneCanvasLayoutSchema = layoutSchema
export const sceneCanvasPresetSchema = presetSchema
