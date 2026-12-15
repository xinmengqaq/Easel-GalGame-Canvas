import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'

import type { DesktopBridgeEventChannel, DesktopBridgeInvokeChannel } from '@shared/channels'
import { createDesktopBridge } from '@preload/DesktopBridge'

contextBridge.exposeInMainWorld(
  'opengalgame',
  createDesktopBridge({
    invoke: (channel: DesktopBridgeInvokeChannel, input?: unknown) =>
      ipcRenderer.invoke(channel, input),
    subscribe: (channel: DesktopBridgeEventChannel, listener) => {
      const receive = (_event: IpcRendererEvent, value: unknown): void => listener(value)
      ipcRenderer.on(channel, receive)
      return () => {
        ipcRenderer.removeListener(channel, receive)
      }
    }
  })
)
