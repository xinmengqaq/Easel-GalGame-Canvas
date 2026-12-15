import type { BrowserWindow } from 'electron'
import { z } from 'zod'

import type { AjaxResult } from '@shared/result'
import { parseUpdateStatusEvent, type UpdateCheck, type UpdateStatus } from '@shared/app-update'
import { appUpdateChannels } from '@shared/channels'
import {
  type IpcRequestHandler,
  type IpcRequestAccess,
  IpcExceptionHandler,
  createRequestHandler,
  createIpcRequestAccess,
  registerIpcHandlers
} from '@main/ipc'
import type { AppUpdateApi } from './app-update'

const checkForUpdateSchema = z.strictObject({
  reason: z.enum(['manual', 'background'])
})

const emptyUpdateRequestSchema = z.strictObject({})

export interface AppUpdateHandlers {
  checkForUpdate(input: unknown, access: IpcRequestAccess): Promise<AjaxResult<UpdateCheck>>
  downloadUpdate(input: unknown, access: IpcRequestAccess): Promise<AjaxResult<UpdateStatus>>
  installUpdate(input: unknown, access: IpcRequestAccess): Promise<AjaxResult<null>>
  readUpdateStatus(input: unknown, access: IpcRequestAccess): Promise<AjaxResult<UpdateStatus>>
}

export function createAppUpdateHandlers(
  service: AppUpdateApi,
  exceptions: IpcExceptionHandler
): AppUpdateHandlers {
  const handle: IpcRequestHandler = createRequestHandler(exceptions)
  return {
    checkForUpdate: (input, access) =>
      handle(checkForUpdateSchema, input, access, '更新检查完成', (request) =>
        service.checkForUpdate(request)
      ),
    downloadUpdate: (input, access) =>
      handle(emptyUpdateRequestSchema, input, access, '更新下载已开始', (request) =>
        service.downloadUpdate(request)
      ),
    installUpdate: (input, access) =>
      handle(emptyUpdateRequestSchema, input, access, '正在重启安装更新', async (request) => {
        await service.installUpdate(request)
        return null
      }),
    readUpdateStatus: (input, access) =>
      handle(emptyUpdateRequestSchema, input, access, '更新状态已读取', (request) =>
        service.readStatus(request)
      )
  }
}

export function registerAppUpdateIpc(options: {
  service: AppUpdateApi
  exceptions: IpcExceptionHandler
  getWindow: () => BrowserWindow | null
  rendererUrl: string
}): () => void {
  const access = createIpcRequestAccess(options)
  const handlers = createAppUpdateHandlers(options.service, options.exceptions)
  const detachHandlers = registerIpcHandlers({
    [appUpdateChannels.checkForUpdate]: (event, input) =>
      handlers.checkForUpdate(input, access(event)),
    [appUpdateChannels.downloadUpdate]: (event, input) =>
      handlers.downloadUpdate(input, access(event)),
    [appUpdateChannels.installUpdate]: (event, input) =>
      handlers.installUpdate(input, access(event)),
    [appUpdateChannels.readUpdateStatus]: (event, input) =>
      handlers.readUpdateStatus(input, access(event))
  })

  const publish = (value: unknown): void => {
    const status = parseUpdateStatusEvent(value)
    if (status === null) return
    const window = options.getWindow()
    if (window === null || window.isDestroyed() || window.webContents.isDestroyed()) return
    window.webContents.send(appUpdateChannels.status, status)
  }
  const unsubscribe = options.service.subscribe(publish)

  return () => {
    detachHandlers()
    unsubscribe()
  }
}
