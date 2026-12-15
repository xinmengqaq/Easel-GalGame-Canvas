import type { BrowserWindow } from 'electron'

import { registerIpcHandlers, createIpcRequestAccess } from '@main/ipc'
import { systemPathChannels } from '@shared/channels'

import type { SystemPathHandlers } from './system-path'

interface SystemPathIpcBinding {
  getWindow: () => BrowserWindow | null
  rendererUrl: string
  handlers: SystemPathHandlers
}

export function registerSystemPathIpc(options: SystemPathIpcBinding): () => void {
  const access = createIpcRequestAccess(options)
  return registerIpcHandlers({
    [systemPathChannels.openDirectory]: (event, input) =>
      options.handlers.openDirectory(input, access(event))
  })
}
