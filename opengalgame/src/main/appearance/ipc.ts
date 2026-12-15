import type { BrowserWindow } from 'electron'

import { registerIpcHandlers, createIpcRequestAccess } from '@main/ipc'
import { appearanceChannels } from '@shared/channels'

import type { AppearanceHandlers } from './handlers'

interface AppearanceIpcBinding {
  getWindow: () => BrowserWindow | null
  rendererUrl: string
  handlers: AppearanceHandlers
}

export function registerAppearanceIpc(options: AppearanceIpcBinding): () => void {
  const access = createIpcRequestAccess(options)
  return registerIpcHandlers({
    [appearanceChannels.readAppearance]: (event, input) =>
      options.handlers.readAppearance(input, access(event)),
    [appearanceChannels.saveAppearance]: (event, input) =>
      options.handlers.saveAppearance(input, access(event))
  })
}
