import type { ProjectInputSourceView } from '@shared/project-files'
import type {
  SceneCanvasCardLayoutView,
  SceneCanvasArrangementView,
  SceneCanvasCardView
} from '@shared/scene-canvas'
import { AppException } from '@common/errors/AppException'
import { SceneCanvasErrorCodes } from '@shared/sceneCanvasErrorCodes'
import type {
  SceneCanvasArrangement,
  SceneCanvasCard,
  SceneCanvasSourceCard
} from '../models/SceneCanvasArrangement'

export function sourceCard(
  source: ProjectInputSourceView,
  cardId: string,
  layout: SceneCanvasCardLayoutView
): SceneCanvasSourceCard {
  if (source.contentKind === 'text') {
    return {
      kind: 'document',
      cardId,
      sourceId: source.sourceId,
      title: source.title,
      summary: '',
      usage: { targetIds: [] },
      layout
    }
  }
  if (source.contentKind === 'audio') {
    return {
      kind: 'audio',
      cardId,
      sourceId: source.sourceId,
      role: 'music',
      title: source.name,
      summary: source.description,
      usage: { targetIds: [] },
      layout
    }
  }
  if (source.contentKind === 'image') {
    return {
      kind: 'image',
      cardId,
      sourceId: source.sourceId,
      role: 'background',
      title: source.name,
      summary: source.description,
      usage: { targetIds: [] },
      layout
    }
  }
  return {
    kind: 'video',
    cardId,
    sourceId: source.sourceId,
    title: source.name,
    summary: source.description,
    usage: { targetIds: [] },
    layout
  }
}

export function requireSameCanvas(
  request: { projectId: string; sceneId: string; canvasId: string },
  arrangement: SceneCanvasArrangementView
): void {
  if (
    request.projectId !== arrangement.projectId ||
    request.sceneId !== arrangement.sceneId ||
    request.canvasId !== arrangement.canvasId
  ) {
    throw new AppException({
      code: SceneCanvasErrorCodes.identityMismatch,
      msg: '请求身份与编排身份不一致'
    })
  }
}

export function toDomain(arrangement: SceneCanvasArrangementView): SceneCanvasArrangement {
  return {
    projectId: arrangement.projectId,
    sceneId: arrangement.sceneId,
    canvasId: arrangement.canvasId,
    viewport: { ...arrangement.viewport },
    cards: arrangement.cards.map(toDomainCard),
    relations: arrangement.relations.map((relation) => ({
      relationId: relation.relationId,
      fromCardId: relation.fromCardId,
      toCardId: relation.toCardId,
      defaultRelation: 'associated' as const,
      specificName: relation.specificName,
      recordCardId: relation.recordCardId
    }))
  }
}

function toDomainCard(card: SceneCanvasCardView): SceneCanvasCard {
  if (card.kind === 'audio') {
    return {
      kind: card.kind,
      cardId: card.cardId,
      sourceId: card.sourceId,
      role: card.role,
      title: card.title,
      summary: card.summary,
      usage: { targetIds: [] },
      layout: { ...card.layout }
    }
  }
  if (card.kind === 'document') {
    return {
      kind: card.kind,
      cardId: card.cardId,
      sourceId: card.sourceId,
      title: card.title,
      summary: card.summary,
      usage: { targetIds: [] },
      layout: { ...card.layout }
    }
  }
  if (card.kind === 'image') {
    return {
      kind: card.kind,
      cardId: card.cardId,
      sourceId: card.sourceId,
      role: card.role,
      title: card.title,
      summary: card.summary,
      usage: { targetIds: [] },
      layout: { ...card.layout }
    }
  }
  if (card.kind === 'video') {
    return {
      kind: card.kind,
      cardId: card.cardId,
      sourceId: card.sourceId,
      title: card.title,
      summary: card.summary,
      usage: { targetIds: [] },
      layout: { ...card.layout }
    }
  }
  if (card.kind === 'prompt') {
    return {
      kind: 'prompt',
      cardId: card.cardId,
      title: card.cardId,
      summary: '',
      body: card.body,
      references: card.references.map((reference) => ({ cardId: reference.cardId })),
      usage: { targetIds: [] },
      layout: { ...card.layout }
    }
  }
  if (card.kind === 'animation') {
    return {
      kind: 'animation',
      cardId: card.cardId,
      title: card.cardId,
      summary: '',
      webgalPreset: card.webgalPreset === null ? null : { ...card.webgalPreset },
      usage: { targetIds: [] },
      layout: { ...card.layout }
    }
  }
  return {
    kind: 'effect',
    cardId: card.cardId,
    title: card.cardId,
    summary: '',
    webgalPreset: card.webgalPreset === null ? null : { ...card.webgalPreset },
    usage: { targetIds: [] },
    layout: { ...card.layout }
  }
}

export function toArrangementView(arrangement: SceneCanvasArrangement): SceneCanvasArrangementView {
  return {
    projectId: arrangement.projectId,
    sceneId: arrangement.sceneId,
    canvasId: arrangement.canvasId,
    viewport: { ...arrangement.viewport },
    cards: arrangement.cards.map((card) => {
      if (card.kind === 'prompt') {
        return {
          kind: 'prompt' as const,
          cardId: card.cardId,
          body: card.body,
          references: card.references.map((reference) => ({ cardId: reference.cardId })),
          layout: { ...card.layout }
        }
      }
      if (card.kind === 'animation' || card.kind === 'effect') {
        const base = {
          cardId: card.cardId,
          webgalPreset: card.webgalPreset === null ? null : { ...card.webgalPreset },
          layout: { ...card.layout }
        }
        return card.kind === 'animation'
          ? { ...base, kind: 'animation' as const }
          : { ...base, kind: 'effect' as const }
      }
      if (card.kind === 'image') {
        return {
          kind: 'image',
          cardId: card.cardId,
          sourceId: card.sourceId,
          role: card.role,
          title: card.title,
          summary: card.summary,
          layout: { ...card.layout }
        }
      }
      if (card.kind === 'audio') {
        return {
          kind: 'audio',
          cardId: card.cardId,
          sourceId: card.sourceId,
          role: card.role,
          title: card.title,
          summary: card.summary,
          layout: { ...card.layout }
        }
      }
      if (card.kind === 'document') {
        return {
          kind: 'document',
          cardId: card.cardId,
          sourceId: card.sourceId,
          title: card.title,
          summary: card.summary,
          layout: { ...card.layout }
        }
      }
      return {
        kind: 'video',
        cardId: card.cardId,
        sourceId: card.sourceId,
        title: card.title,
        summary: card.summary,
        layout: { ...card.layout }
      }
    }),
    relations: arrangement.relations.map((relation) => ({
      relationId: relation.relationId,
      fromCardId: relation.fromCardId,
      toCardId: relation.toCardId,
      specificName: relation.specificName,
      recordCardId: relation.recordCardId
    }))
  }
}

export function sameArrangement(
  left: SceneCanvasArrangementView,
  right: SceneCanvasArrangementView
): boolean {
  return JSON.stringify(sorted(left)) === JSON.stringify(sorted(right))
}

function sorted(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sorted)
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((key) => [key, sorted((value as Record<string, unknown>)[key])])
    )
  }
  return value
}
