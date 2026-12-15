import { afterEach, describe, expect, it, vi } from 'vitest'

import { createBrowserDesktopBridge } from '@dev/browser/BrowserDesktopBridge'
import { ErrorCodes } from '@common/errors/ErrorCodes'
import type { LoggerGateway } from '@main/logging/LoggerGateway'
import { IpcExceptionHandler } from '@main/ipc'
import { createDesktopBridge } from '@preload/DesktopBridge'
import { SystemPathClient } from '@client/SystemPathClient'
import { registerSystemPathIpc } from '@main/system-path/ipc'
import { createSystemPathHandlers } from '@main/system-path/system-path'
import { SystemPathErrorCodes } from '@shared/system-path'

const ipc = vi.hoisted(() => ({
  handlers: new Map<string, (event: unknown, input: unknown) => Promise<unknown>>()
}))

vi.mock('electron', () => ({
  ipcMain: {
    handle: (channel: string, handler: (event: unknown, input: unknown) => Promise<unknown>) => {
      ipc.handlers.set(channel, handler)
    },
    removeHandler: (channel: string) => {
      ipc.handlers.delete(channel)
    }
  },
  webUtils: { getPathForFile: () => '' }
}))

const rendererUrl = 'http://127.0.0.1:5173/'
const access = { trusted: true, requestId: 'r' }
const denied = { trusted: false, requestId: 'r' }

function loggerOf(): LoggerGateway {
  return { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() }
}

interface WindowFixture {
  window: { isDestroyed: () => boolean; webContents: unknown }
  frame: { url: string }
  webContents: { isDestroyed: () => boolean; mainFrame: { url: string } }
}

function windowFixture(): WindowFixture {
  const frame = { url: rendererUrl }
  const webContents = { isDestroyed: () => false, mainFrame: frame }
  return { window: { isDestroyed: () => false, webContents }, frame, webContents }
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  ipc.handlers.clear()
})

describe('打开本机目录请求绑定', () => {
  it('只注册打开目录通道，校验请求并原样返回路径拒绝', async () => {
    const openPath = vi.fn(async () => '')
    const handlers = createSystemPathHandlers(
      openPath,
      new IpcExceptionHandler(loggerOf())
    )
    const { window, frame, webContents } = windowFixture()
    const detach = registerSystemPathIpc({
      getWindow: () => window as never,
      rendererUrl,
      handlers
    })

    expect([...ipc.handlers.keys()]).toEqual(['system:open-directory'])
    const handler = ipc.handlers.get('system:open-directory')
    if (handler === undefined) throw new Error('missing channel')
    const call = (
      input: unknown,
      event: unknown = { sender: webContents, senderFrame: frame }
    ): Promise<unknown> => handler(event, input)

    await expect(call({ path: process.cwd() })).resolves.toEqual({
      code: ErrorCodes.success,
      msg: '目录已交给系统打开',
      data: null
    })
    expect(openPath).toHaveBeenCalledWith(process.cwd())

    await expect(call(null)).resolves.toMatchObject({ code: ErrorCodes.invalidRequest })
    await expect(call({})).resolves.toMatchObject({ code: ErrorCodes.invalidRequest })
    await expect(call({ path: '   ' })).resolves.toMatchObject({ code: ErrorCodes.invalidRequest })
    await expect(call({ path: process.cwd(), args: ['/c'] })).resolves.toMatchObject({
      code: ErrorCodes.invalidRequest
    })
    await expect(
      call({ path: process.cwd() }, { sender: {}, senderFrame: frame })
    ).resolves.toMatchObject({ code: ErrorCodes.forbidden })
    expect(openPath).toHaveBeenCalledTimes(1)

    await expect(call({ path: 'relative/path' })).resolves.toEqual({
      code: SystemPathErrorCodes.pathRejected,
      msg: '只能打开本机已有的目录'
    })
    expect(openPath).toHaveBeenCalledTimes(1)

    const failing = createSystemPathHandlers(
      async () => '系统无法打开该目录',
      new IpcExceptionHandler(loggerOf())
    )
    await expect(failing.openDirectory({ path: process.cwd() }, access)).resolves.toEqual({
      code: SystemPathErrorCodes.openFailed,
      msg: '系统无法打开该目录'
    })

    await expect(handlers.openDirectory({ path: process.cwd() }, denied)).resolves.toMatchObject({
      code: ErrorCodes.forbidden
    })
    detach()
    expect(ipc.handlers.size).toBe(0)
  })
})

describe('打开本机目录客户端与浏览器替身', () => {
  it('客户端只接受安全结果，浏览器桥固定返回不支持', async () => {
    const bridge = createDesktopBridge({
      invoke: async (channel) => {
        if (channel !== 'system:open-directory') {
          return { code: ErrorCodes.invalidRequest, msg: '错误通道' }
        }
        return { code: ErrorCodes.success, msg: '目录已交给系统打开', data: null }
      },
      subscribe: () => () => undefined
    })
    const client = new SystemPathClient(bridge)
    await expect(client.openDirectory({ path: 'D:/project/exports/scene-1' })).resolves.toEqual({
      code: ErrorCodes.success,
      msg: '目录已交给系统打开',
      data: null
    })

    const malformed = createDesktopBridge({
      invoke: async () => ({
        code: ErrorCodes.success,
        msg: '目录已交给系统打开',
        data: { path: 'D:/secret' }
      }),
      subscribe: () => () => undefined
    })
    const rejected = await new SystemPathClient(malformed).openDirectory({
      path: 'D:/project/exports/scene-1'
    })
    expect(rejected.code).toBe(ErrorCodes.communicationFailed)
    expect(JSON.stringify(rejected)).not.toContain('secret')

    vi.stubGlobal('window', { location: { search: '' } })
    vi.stubGlobal('document', {
      createElement: () => ({ setAttribute: () => undefined, hidden: false }),
      body: { append: () => undefined }
    })
    const browser = createBrowserDesktopBridge()
    await expect(
      browser.openDirectory({ path: 'D:/project/exports/scene-1' })
    ).resolves.toMatchObject({
      code: ErrorCodes.forbidden,
      msg: '当前环境不能打开本机目录'
    })
  })
})
