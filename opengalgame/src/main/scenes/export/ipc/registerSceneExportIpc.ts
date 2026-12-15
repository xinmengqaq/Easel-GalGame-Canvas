import type { BrowserWindow, IpcMainInvokeEvent } from 'electron'

import { desktopBridgeChannels } from '@shared/channels'
import { createIpcRequestAccess, registerIpcHandlers } from '@main/ipc'
import type { SceneExportHandlers } from './SceneExportHandlers'

const { invoke: invokeChannels } = desktopBridgeChannels

interface SceneExportIpcBinding {
  sceneExport: SceneExportHandlers
  getWindow: () => BrowserWindow | null
  rendererUrl: string
}

export function registerSceneExportIpc(options: SceneExportIpcBinding): () => void {
  const access = createIpcRequestAccess(options)
  const handlers: Record<string, (event: IpcMainInvokeEvent, input: unknown) => Promise<unknown>> =
    {
      [invokeChannels.exportSavedScene]: (event, input) =>
        options.sceneExport.exportSavedScene(input, access(event)),
      [invokeChannels.readLatestSavedSceneVersion]: (event, input) =>
        options.sceneExport.readLatestSavedSceneVersion(input, access(event)),
      [invokeChannels.chooseSceneExportDirectory]: (event, input) =>
        options.sceneExport.chooseSceneExportDirectory(input, access(event))
    }
  return registerIpcHandlers(handlers)
}
