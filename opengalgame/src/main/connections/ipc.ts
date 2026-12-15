import type { BrowserWindow, IpcMainInvokeEvent } from 'electron'

import { createIpcRequestAccess, registerIpcHandlers } from '@main/ipc'
import { connectionChannels } from '@shared/channels'

import type { ConnectionSettingsHandlers } from './handlers'

export { ConnectionSettingsHandlers } from './handlers'

interface ConnectionSettingsIpcBinding {
  connections: ConnectionSettingsHandlers
  getWindow: () => BrowserWindow | null
  rendererUrl: string
}

export function registerConnectionSettingsIpc(options: ConnectionSettingsIpcBinding): () => void {
  const access = createIpcRequestAccess(options)
  const handlers: Record<string, (event: IpcMainInvokeEvent, input: unknown) => Promise<unknown>> =
    {
      [connectionChannels.getSettingsSummary]: (event, input) =>
        options.connections.getSettingsSummary(input, access(event)),
      [connectionChannels.testConnection]: (event, input) =>
        options.connections.testConnection(input, access(event)),
      [connectionChannels.saveSettings]: (event, input) =>
        options.connections.saveSettings(input, access(event)),
      [connectionChannels.listModels]: (event, input) =>
        options.connections.listModels(input, access(event))
    }
  return registerIpcHandlers(handlers)
}
