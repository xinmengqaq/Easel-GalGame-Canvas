import type { ProjectInputSourceView } from '@shared/project-files'
import type {
  AttachSceneCanvasRelationRecord,
  BindSceneCanvasFieldCardPreset,
  ConnectSceneCanvasCards,
  CopySceneCanvasCard,
  CreateSceneCanvasFieldCard,
  CreateSceneCanvasPromptCard,
  CreateSceneCanvasSourceCard,
  DeleteSceneCanvasCard,
  DetachSceneCanvasRelationRecord,
  DisconnectSceneCanvasCards,
  EditSceneCanvasCard,
  EditSceneCanvasMediaRole,
  EditSceneCanvasPromptBody,
  EditSceneCanvasRelationName,
  ReadSceneCanvasArrangement,
  SaveSceneCanvasArrangement,
  SceneCanvasEditRequest,
  SceneCanvasArrangementView
} from '@shared/scene-canvas'
import { AppException } from '@common/errors/AppException'
import { SceneCanvasErrorCodes } from '@shared/sceneCanvasErrorCodes'
import type { SceneCanvasArrangement as SceneCanvasDomainArrangement } from '../models/SceneCanvasArrangement'
import {
  bindSceneCanvasFieldPreset,
  copySceneCanvasCard,
  createSceneCanvasFieldCard,
  createSceneCanvasPromptCard,
  createSceneCanvasSourceCard,
  deleteSceneCanvasCard,
  editSceneCanvasCard,
  editSceneCanvasMediaRole,
  editSceneCanvasPromptBody
} from './editSceneCanvasCards'
import {
  attachSceneCanvasRelationRecord,
  connectSceneCanvasCards,
  detachSceneCanvasRelationRecord,
  disconnectSceneCanvasCards,
  editSceneCanvasRelationName
} from './editSceneCanvasRelations'
import { requireSameCanvas, sourceCard, toDomain, toArrangementView } from './sceneCanvasMapping'
import { saveSceneCanvasArrangement, type PendingCanvasOperation } from './sceneCanvasSave'
import { validateSceneCanvasArrangement } from './validateSceneCanvasArrangement'
import type { SceneCanvasApplicationDependencies } from './sceneCanvasDependencies'

export type { SceneCanvasApplicationDependencies } from './sceneCanvasDependencies'

export class EditSceneCanvas {
  private readonly pending: PendingCanvasOperation = {}

  constructor(private readonly deps: SceneCanvasApplicationDependencies) {}

  async readSceneCanvasArrangement(
    request: ReadSceneCanvasArrangement
  ): Promise<SceneCanvasArrangementView | null> {
    const snapshot = await this.deps.persistence.readArrangement(
      request.projectId,
      request.sceneId,
      request.canvasId
    )
    if (snapshot === null) return null
    requireSameCanvas(request, snapshot.arrangement)
    const arrangement = toDomain(snapshot.arrangement)
    validateSceneCanvasArrangement(arrangement)
    return toArrangementView(arrangement)
  }

  async createSourceCard(
    request: CreateSceneCanvasSourceCard
  ): Promise<SceneCanvasArrangementView> {
    requireSameCanvas(request, request.arrangement)
    const source = await this.readSource(request.projectId, request.sourceId)
    return this.finish(
      createSceneCanvasSourceCard(
        toDomain(request.arrangement),
        sourceCard(source, this.deps.nextId(), request.layout)
      )
    )
  }

  createPromptCard(request: CreateSceneCanvasPromptCard): Promise<SceneCanvasArrangementView> {
    requireSameCanvas(request, request.arrangement)
    const cardId = this.deps.nextId()
    return Promise.resolve(
      this.finish(
        createSceneCanvasPromptCard(toDomain(request.arrangement), {
          kind: 'prompt',
          cardId,
          title: cardId,
          summary: '',
          body: '',
          references: [],
          usage: { targetIds: [] },
          layout: request.layout
        })
      )
    )
  }

  createFieldCard(request: CreateSceneCanvasFieldCard): Promise<SceneCanvasArrangementView> {
    requireSameCanvas(request, request.arrangement)
    const cardId = this.deps.nextId()
    return Promise.resolve(
      this.finish(
        createSceneCanvasFieldCard(toDomain(request.arrangement), {
          kind: request.kind,
          cardId,
          title: cardId,
          summary: '',
          webgalPreset: null,
          usage: { targetIds: [] },
          layout: request.layout
        })
      )
    )
  }

  editCard(request: EditSceneCanvasCard): Promise<SceneCanvasArrangementView> {
    return this.apply(request, (draft) =>
      editSceneCanvasCard(draft, request.cardId, {
        ...(request.title === undefined ? {} : { title: request.title }),
        ...(request.summary === undefined ? {} : { summary: request.summary })
      })
    )
  }

  editPromptBody(request: EditSceneCanvasPromptBody): Promise<SceneCanvasArrangementView> {
    return this.apply(request, (draft) =>
      editSceneCanvasPromptBody(draft, request.cardId, request.body)
    )
  }

  bindFieldCardPreset(
    request: BindSceneCanvasFieldCardPreset
  ): Promise<SceneCanvasArrangementView> {
    return this.apply(request, (draft) =>
      bindSceneCanvasFieldPreset(draft, request.cardId, request.preset)
    )
  }

  editMediaRole(request: EditSceneCanvasMediaRole): Promise<SceneCanvasArrangementView> {
    return this.apply(request, (draft) =>
      editSceneCanvasMediaRole(draft, request.cardId, request.role)
    )
  }

  copyCard(request: CopySceneCanvasCard): Promise<SceneCanvasArrangementView> {
    return this.apply(request, (draft) =>
      copySceneCanvasCard(draft, request.cardId, this.deps.nextId(), request.layout)
    )
  }

  deleteCard(request: DeleteSceneCanvasCard): Promise<SceneCanvasArrangementView> {
    return this.apply(request, (draft) => deleteSceneCanvasCard(draft, request.cardId))
  }

  connectCards(request: ConnectSceneCanvasCards): Promise<SceneCanvasArrangementView> {
    return this.apply(request, (draft) =>
      connectSceneCanvasCards(draft, this.deps.nextId(), request.fromCardId, request.toCardId)
    )
  }

  disconnectCards(request: DisconnectSceneCanvasCards): Promise<SceneCanvasArrangementView> {
    return this.apply(request, (draft) => disconnectSceneCanvasCards(draft, request.relationId))
  }

  editRelationName(request: EditSceneCanvasRelationName): Promise<SceneCanvasArrangementView> {
    return this.apply(request, (draft) =>
      editSceneCanvasRelationName(draft, request.relationId, request.specificName)
    )
  }

  attachRelationRecord(
    request: AttachSceneCanvasRelationRecord
  ): Promise<SceneCanvasArrangementView> {
    return this.apply(request, (draft) =>
      attachSceneCanvasRelationRecord(draft, request.relationId, request.recordCardId)
    )
  }

  detachRelationRecord(
    request: DetachSceneCanvasRelationRecord
  ): Promise<SceneCanvasArrangementView> {
    return this.apply(request, (draft) =>
      detachSceneCanvasRelationRecord(draft, request.relationId)
    )
  }

  saveSceneCanvasArrangement(request: SaveSceneCanvasArrangement): Promise<void> {
    return saveSceneCanvasArrangement(this.deps, this.pending, request)
  }

  private async apply(
    request: SceneCanvasEditRequest,
    change: (draft: SceneCanvasDomainArrangement) => SceneCanvasDomainArrangement
  ): Promise<SceneCanvasArrangementView> {
    requireSameCanvas(request, request.arrangement)
    return this.finish(change(toDomain(request.arrangement)))
  }

  private finish(arrangement: SceneCanvasDomainArrangement): SceneCanvasArrangementView {
    return toArrangementView(arrangement)
  }

  private async readSource(projectId: string, sourceId: string): Promise<ProjectInputSourceView> {
    try {
      const snapshot = await this.deps.sources.readProjectInputSources({
        projectId,
        sourceIds: [sourceId]
      })
      const source = snapshot.sources.find((item) => item.sourceId === sourceId)
      if (!source || snapshot.projectId !== projectId) {
        throw new AppException({
          code: SceneCanvasErrorCodes.sourceUnreadable,
          msg: '来源不可读取'
        })
      }
      return source
    } catch (error) {
      if (error instanceof AppException && error.code === SceneCanvasErrorCodes.sourceUnreadable) {
        throw error
      }
      throw new AppException({
        code: SceneCanvasErrorCodes.sourceUnreadable,
        msg: '来源不可读取',
        cause: error
      })
    }
  }
}
