import type { BrowserWindow, IpcMainInvokeEvent } from 'electron'
import { registerIpcHandlers, createIpcRequestAccess } from '@main/ipc'
import { desktopBridgeChannels } from '@shared/channels'

import type { ProjectVersioningHandlers } from './ProjectVersioningHandlers'

const { invoke: invokeChannels } = desktopBridgeChannels

export function registerProjectVersioningIpc(options: {
  projectVersioning: ProjectVersioningHandlers
  getWindow: () => BrowserWindow | null
  rendererUrl: string
}): () => void {
  const access = createIpcRequestAccess(options)
  const handlers: Record<string, (event: IpcMainInvokeEvent, input: unknown) => Promise<unknown>> =
    {
      [invokeChannels.listVersionHistory]: (event, input) =>
        options.projectVersioning.listHistory(input, access(event)),
      [invokeChannels.undoVersionHistoryEntry]: (event, input) =>
        options.projectVersioning.undoHistoryEntry(input, access(event)),
      [invokeChannels.clearVersionHistory]: (event, input) =>
        options.projectVersioning.clearHistory(input, access(event))
    }
  return registerIpcHandlers(handlers)
}
