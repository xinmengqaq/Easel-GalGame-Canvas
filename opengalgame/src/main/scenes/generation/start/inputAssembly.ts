import type {
  SceneConfirmedControl,
  SceneGenerationInputs,
  SceneGenerationPromptScopeInput
} from '@shared/sceneGenerationRequest'
import type {
  SceneCanvasArrangement,
  SceneCanvasCard,
  SceneCanvasRelation
} from '@main/scenes/canvas/models/SceneCanvasArrangement'
import { AppException } from '@common/errors/AppException'
import { ErrorCodes } from '@common/errors/ErrorCodes'
import { FailureReasons } from '@shared/failureReasons'
import { copyUsage } from '@main/scenes/canvas/sceneArrangementCurrentMapping'
type LoadedDocument = {
  kind: 'document'
  sourceId: string
  body: string
  topics: readonly string[]
}

type LoadedAsset = {
  kind: 'asset'
  sourceId: string
  relativePath: string
  fileType: 'image' | 'audio' | 'video'
}

export type LoadedSource = LoadedDocument | LoadedAsset

export function assembleInputs(
  arrangement: SceneCanvasArrangement,
  arrangementVersion: string,
  sources: ReadonlyMap<string, LoadedSource>,
  confirmedControls: readonly SceneConfirmedControl[]
): SceneGenerationInputs {
  const documents = arrangement.cards.flatMap((card) => {
    if (card.kind !== 'document') return []
    const source = sources.get(card.sourceId)
    if (!source || source.kind !== 'document') {
      throw new AppException({ code: ErrorCodes.invalidRequest, msg: '选择的创作输入不存在' })
    }
    return [
      {
        id: card.cardId,
        sourceId: card.sourceId,
        title: card.title,
        summary: card.summary,
        body: source.body,
        topics: [...source.topics],
        usage: copyUsage(card.usage)
      }
    ]
  })
  const prompts = arrangement.cards.flatMap((card) => {
    if (card.kind !== 'prompt') return []
    if (card.title.trim() === '') {
      throw new AppException({ code: ErrorCodes.invalidRequest, msg: '提示词标题不能为空' })
    }
    if (card.body.trim() === '') {
      throw new AppException({ code: ErrorCodes.invalidRequest, msg: '提示词正文不能为空' })
    }
    return [
      {
        id: card.cardId,
        title: card.title,
        body: card.body,
        scopes: promptScopes(card.cardId, arrangement.relations),
        references: promptReferences(card, arrangement.cards),
        usage: copyUsage(card.usage)
      }
    ]
  })
  const assets = arrangement.cards.flatMap((card) => {
    if (card.kind !== 'image' && card.kind !== 'audio' && card.kind !== 'video') return []
    const source = sources.get(card.sourceId)
    if (!source || source.kind !== 'asset') {
      throw new AppException({ code: ErrorCodes.invalidRequest, msg: '选择的创作输入不存在' })
    }
    return [
      {
        assetId: card.cardId,
        sourceId: card.sourceId,
        name: card.title,
        relativePath: source.relativePath,
        category: card.kind,
        description: card.summary,
        usage: copyUsage(card.usage)
      }
    ]
  })
  const fieldBindings = arrangement.cards.flatMap((card) => {
    if (card.kind !== 'animation' && card.kind !== 'effect') return []
    return [
      {
        cardId: card.cardId,
        kind: card.kind,
        command: card.webgalPreset?.command ?? null,
        name: card.webgalPreset?.name ?? null,
        usage: copyUsage(card.usage)
      }
    ]
  })
  const textIds = new Set([...documents.map((item) => item.id), ...prompts.map((item) => item.id)])
  for (const control of confirmedControls) {
    if (control.content.trim() === '' || !textIds.has(control.inputId)) {
      throw new AppException({
        code: ErrorCodes.invalidRequest,
        msg: '已确认控制必须指向本次文档或提示词'
      })
    }
  }
  return {
    canvasId: arrangement.canvasId,
    arrangementVersion,
    assets,
    documents,
    prompts,
    fieldBindings,
    relations: arrangement.relations.map((relation) => ({
      relationId: relation.relationId,
      fromCardId: relation.fromCardId,
      toCardId: relation.toCardId,
      defaultRelation: relation.defaultRelation,
      specificName: relation.specificName,
      record: relationRecord(relation, arrangement.cards)
    })),
    confirmedControls: confirmedControls.map((control) => ({ ...control }))
  }
}

export function promptReferences(
  prompt: SceneCanvasCard & { kind: 'prompt' },
  cards: readonly SceneCanvasCard[]
): SceneGenerationInputs['prompts'][number]['references'] {
  const seen = new Set<string>()
  return prompt.references.map((reference) => {
    if (seen.has(reference.cardId)) {
      throw new AppException({
        code: ErrorCodes.invalidRequest,
        msg: '同一提示词不能重复引用同一卡片',
        reason: FailureReasons.promptReferenceDuplicate
      })
    }
    seen.add(reference.cardId)
    const target = cards.find((card) => card.cardId === reference.cardId)
    if (!target || target.cardId === prompt.cardId || target.kind === 'prompt') {
      throw new AppException({
        code: ErrorCodes.invalidRequest,
        msg: '提示词引用的卡片不在当前画布或无法读取',
        reason: FailureReasons.promptReferenceTargetMissing
      })
    }
    return {
      cardId: target.cardId,
      kind: target.kind,
      displayName: target.title
    }
  })
}

export function relationRecord(
  relation: SceneCanvasRelation,
  cards: readonly SceneCanvasCard[]
): SceneGenerationInputs['relations'][number]['record'] {
  if (relation.recordCardId === null) return null
  const card = cards.find((item) => item.cardId === relation.recordCardId)
  if (!card || (card.kind !== 'document' && card.kind !== 'prompt')) {
    throw new AppException({ code: ErrorCodes.invalidRequest, msg: '卡片关联无效' })
  }
  if (card.kind === 'prompt') return { kind: 'prompt', cardId: card.cardId }
  return { kind: 'document', cardId: card.cardId, sourceId: card.sourceId }
}

export function promptScopes(
  cardId: string,
  relations: readonly SceneCanvasRelation[]
): SceneGenerationPromptScopeInput[] {
  const ordinary = relations.filter(
    (relation) => relation.fromCardId === cardId || relation.toCardId === cardId
  )
  const records = relations.filter((relation) => relation.recordCardId === cardId)
  const scopes: SceneGenerationPromptScopeInput[] = []
  if (ordinary.length > 0) {
    scopes.push({
      kind: 'cards',
      cardIds: [
        ...new Set(
          ordinary.map((relation) =>
            relation.fromCardId === cardId ? relation.toCardId : relation.fromCardId
          )
        )
      ]
    })
  }
  for (const relation of records) scopes.push({ kind: 'relation', relationId: relation.relationId })
  if (scopes.length === 0) scopes.push({ kind: 'scene' })
  return scopes
}
