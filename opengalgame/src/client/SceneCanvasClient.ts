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
  SceneCanvasArrangementView
} from '@shared/scene-canvas'
import type { AjaxResult } from '@shared/result'
import { communicationFailureResult } from './communicationFailure'
import {
  parseSceneCanvasArrangementResult,
  parseSceneCanvasReadResult,
  parseSceneCanvasSaveResult
} from './SceneCanvasResponseSchema'

async function readSceneCanvasResult<T>(
  action: () => Promise<unknown>,
  parse: (value: unknown) => AjaxResult<T> | null
): Promise<AjaxResult<T>> {
  try {
    const result = parse(await action())
    return result ?? communicationFailureResult()
  } catch {
    return communicationFailureResult()
  }
}

import type { DesktopBridge } from './DesktopBridge'

export class SceneCanvasClient {
  constructor(private readonly bridge: DesktopBridge) {}

  readSceneCanvasArrangement(
    request: ReadSceneCanvasArrangement
  ): Promise<AjaxResult<SceneCanvasArrangementView | null>> {
    return readSceneCanvasResult(
      () => this.bridge.readSceneCanvasArrangement(request),
      parseSceneCanvasReadResult
    )
  }

  createSourceCard(
    request: CreateSceneCanvasSourceCard
  ): Promise<AjaxResult<SceneCanvasArrangementView>> {
    return readSceneCanvasResult(
      () => this.bridge.createSceneCanvasSourceCard(request),
      parseSceneCanvasArrangementResult
    )
  }

  createPromptCard(
    request: CreateSceneCanvasPromptCard
  ): Promise<AjaxResult<SceneCanvasArrangementView>> {
    return readSceneCanvasResult(
      () => this.bridge.createSceneCanvasPromptCard(request),
      parseSceneCanvasArrangementResult
    )
  }

  createFieldCard(
    request: CreateSceneCanvasFieldCard
  ): Promise<AjaxResult<SceneCanvasArrangementView>> {
    return readSceneCanvasResult(
      () => this.bridge.createSceneCanvasFieldCard(request),
      parseSceneCanvasArrangementResult
    )
  }

  editCard(request: EditSceneCanvasCard): Promise<AjaxResult<SceneCanvasArrangementView>> {
    return readSceneCanvasResult(
      () => this.bridge.editSceneCanvasCard(request),
      parseSceneCanvasArrangementResult
    )
  }

  editPromptBody(
    request: EditSceneCanvasPromptBody
  ): Promise<AjaxResult<SceneCanvasArrangementView>> {
    return readSceneCanvasResult(
      () => this.bridge.editSceneCanvasPromptBody(request),
      parseSceneCanvasArrangementResult
    )
  }

  bindFieldCardPreset(
    request: BindSceneCanvasFieldCardPreset
  ): Promise<AjaxResult<SceneCanvasArrangementView>> {
    return readSceneCanvasResult(
      () => this.bridge.bindSceneCanvasFieldCardPreset(request),
      parseSceneCanvasArrangementResult
    )
  }

  editMediaRole(
    request: EditSceneCanvasMediaRole
  ): Promise<AjaxResult<SceneCanvasArrangementView>> {
    return readSceneCanvasResult(
      () => this.bridge.editSceneCanvasMediaRole(request),
      parseSceneCanvasArrangementResult
    )
  }

  copyCard(request: CopySceneCanvasCard): Promise<AjaxResult<SceneCanvasArrangementView>> {
    return readSceneCanvasResult(
      () => this.bridge.copySceneCanvasCard(request),
      parseSceneCanvasArrangementResult
    )
  }

  deleteCard(request: DeleteSceneCanvasCard): Promise<AjaxResult<SceneCanvasArrangementView>> {
    return readSceneCanvasResult(
      () => this.bridge.deleteSceneCanvasCard(request),
      parseSceneCanvasArrangementResult
    )
  }

  connectCards(request: ConnectSceneCanvasCards): Promise<AjaxResult<SceneCanvasArrangementView>> {
    return readSceneCanvasResult(
      () => this.bridge.connectSceneCanvasCards(request),
      parseSceneCanvasArrangementResult
    )
  }

  disconnectCards(
    request: DisconnectSceneCanvasCards
  ): Promise<AjaxResult<SceneCanvasArrangementView>> {
    return readSceneCanvasResult(
      () => this.bridge.disconnectSceneCanvasCards(request),
      parseSceneCanvasArrangementResult
    )
  }

  editRelationName(
    request: EditSceneCanvasRelationName
  ): Promise<AjaxResult<SceneCanvasArrangementView>> {
    return readSceneCanvasResult(
      () => this.bridge.editSceneCanvasRelationName(request),
      parseSceneCanvasArrangementResult
    )
  }

  attachRelationRecord(
    request: AttachSceneCanvasRelationRecord
  ): Promise<AjaxResult<SceneCanvasArrangementView>> {
    return readSceneCanvasResult(
      () => this.bridge.attachSceneCanvasRelationRecord(request),
      parseSceneCanvasArrangementResult
    )
  }

  detachRelationRecord(
    request: DetachSceneCanvasRelationRecord
  ): Promise<AjaxResult<SceneCanvasArrangementView>> {
    return readSceneCanvasResult(
      () => this.bridge.detachSceneCanvasRelationRecord(request),
      parseSceneCanvasArrangementResult
    )
  }

  saveSceneCanvasArrangement(request: SaveSceneCanvasArrangement): Promise<AjaxResult<null>> {
    return readSceneCanvasResult(
      () => this.bridge.saveSceneCanvasArrangement(request),
      parseSceneCanvasSaveResult
    )
  }
}
