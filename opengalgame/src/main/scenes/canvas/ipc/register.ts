import type { BrowserWindow, IpcMainInvokeEvent } from 'electron'
import { registerIpcHandlers, createIpcRequestAccess } from '@main/ipc'
import { desktopBridgeChannels } from '@shared/channels'

import type { SceneCanvasHandlers } from './handlers'

const { invoke: invokeChannels } = desktopBridgeChannels

export function registerSceneCanvasIpc(options: {
  sceneCanvas: SceneCanvasHandlers
  getWindow: () => BrowserWindow | null
  rendererUrl: string
}): () => void {
  const access = createIpcRequestAccess(options)
  const handlers: Record<string, (event: IpcMainInvokeEvent, input: unknown) => Promise<unknown>> =
    {
      [invokeChannels.readSceneCanvasArrangement]: (event, input) =>
        options.sceneCanvas.readSceneCanvasArrangement(input, access(event)),
      [invokeChannels.createSceneCanvasSourceCard]: (event, input) =>
        options.sceneCanvas.createSourceCard(input, access(event)),
      [invokeChannels.createSceneCanvasPromptCard]: (event, input) =>
        options.sceneCanvas.createPromptCard(input, access(event)),
      [invokeChannels.createSceneCanvasFieldCard]: (event, input) =>
        options.sceneCanvas.createFieldCard(input, access(event)),
      [invokeChannels.editSceneCanvasCard]: (event, input) =>
        options.sceneCanvas.editCard(input, access(event)),
      [invokeChannels.editSceneCanvasPromptBody]: (event, input) =>
        options.sceneCanvas.editPromptBody(input, access(event)),
      [invokeChannels.bindSceneCanvasFieldCardPreset]: (event, input) =>
        options.sceneCanvas.bindFieldCardPreset(input, access(event)),
      [invokeChannels.editSceneCanvasMediaRole]: (event, input) =>
        options.sceneCanvas.editMediaRole(input, access(event)),
      [invokeChannels.copySceneCanvasCard]: (event, input) =>
        options.sceneCanvas.copyCard(input, access(event)),
      [invokeChannels.deleteSceneCanvasCard]: (event, input) =>
        options.sceneCanvas.deleteCard(input, access(event)),
      [invokeChannels.connectSceneCanvasCards]: (event, input) =>
        options.sceneCanvas.connectCards(input, access(event)),
      [invokeChannels.disconnectSceneCanvasCards]: (event, input) =>
        options.sceneCanvas.disconnectCards(input, access(event)),
      [invokeChannels.editSceneCanvasRelationName]: (event, input) =>
        options.sceneCanvas.editRelationName(input, access(event)),
      [invokeChannels.attachSceneCanvasRelationRecord]: (event, input) =>
        options.sceneCanvas.attachRelationRecord(input, access(event)),
      [invokeChannels.detachSceneCanvasRelationRecord]: (event, input) =>
        options.sceneCanvas.detachRelationRecord(input, access(event)),
      [invokeChannels.saveSceneCanvasArrangement]: (event, input) =>
        options.sceneCanvas.saveSceneCanvasArrangement(input, access(event))
    }
  return registerIpcHandlers(handlers)
}
