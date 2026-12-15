import { afterEach, describe, expect, it, vi } from 'vitest'

import { createBrowserDesktopBridge } from '@dev/browser/BrowserDesktopBridge'
import { ErrorCodes } from '@common/errors/ErrorCodes'
import type { LoggerGateway } from '@main/logging/LoggerGateway'
import { IpcExceptionHandler } from '@main/ipc'
import { createDesktopBridge } from '@preload/DesktopBridge'
import { AppearanceSettingsClient } from '@client/AppearanceSettingsClient'
import { createAppearanceHandlers, type AppearanceHandlers } from '@main/appearance/handlers'
import { registerAppearanceIpc } from '@main/appearance/ipc'
import {
  createDefaultAppearanceSettings,
  readAppearance,
  saveAppearance
} from '@main/appearance/appearance'
import { appearanceFontPresets } from '@main/appearance/fonts'
import type { AppearanceSettings, AppearanceSettingsView } from '@shared/appearance'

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

const validRequest: AppearanceSettings = {
  fontPresetId: 'source-han-sans',
  bodyTextSize: 16,
  glassOpacity: 75,
  highContrast: true,
  reducedMotion: 'off',
  themePreset: 'default'
}

const defaultView: AppearanceSettingsView = {
  ...createDefaultAppearanceSettings(),
  fontPresets: appearanceFontPresets
}

function loggerOf(): LoggerGateway {
  return { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() }
}

function appearanceFixture(): {
  handlers: AppearanceHandlers
  storage: { read: ReturnType<typeof vi.fn>; save: ReturnType<typeof vi.fn> }
  logger: LoggerGateway
} {
  const storage = {
    read: vi.fn(async (): Promise<AppearanceSettings | null> => null),
    save: vi.fn<(settings: AppearanceSettings) => Promise<void>>(async () => undefined)
  }
  const logger = loggerOf()
  const handlers = createAppearanceHandlers(
    {
      read: () => readAppearance(storage, logger),
      save: (request) => saveAppearance(storage, request)
    },
    new IpcExceptionHandler(logger)
  )
  return { handlers, storage, logger }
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

function installBrowserGlobals(search: string): void {
  vi.stubGlobal('window', { location: { search } })
  vi.stubGlobal('document', {
    createElement: () => ({ setAttribute: () => undefined, hidden: false }),
    body: { append: () => undefined }
  })
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  ipc.handlers.clear()
})

describe('外观设置请求绑定', () => {
  it('读取无入参返回默认值和五项字体目录，不写盘也不告警', async () => {
    const { handlers, storage, logger } = appearanceFixture()

    expect(await handlers.readAppearance({}, access)).toMatchObject({
      code: ErrorCodes.invalidRequest
    })
    expect(
      await handlers.readAppearance(undefined, { trusted: false, requestId: 'r' })
    ).toMatchObject({ code: ErrorCodes.forbidden })

    const result = await handlers.readAppearance(undefined, access)
    expect(result).toMatchObject({
      code: ErrorCodes.success,
      msg: '外观设置已读取',
      data: defaultView
    })
    expect(result.data?.fontPresets).toHaveLength(5)
    expect(result.data?.fontPresets[0]).toEqual({
      id: 'system',
      label: '系统字体',
      family: 'system-ui',
      fallback: expect.any(String),
      bundled: true,
      roles: ['body', 'dialogue', 'title']
    })
    expect(storage.read).toHaveBeenCalledTimes(1)
    expect(storage.save).not.toHaveBeenCalled()
    expect(logger.warn).not.toHaveBeenCalled()
  })

  it('保存拒绝缺字段、多余字段、类型错误和非三态动效，均在写入前返回 4101', async () => {
    const { handlers, storage } = appearanceFixture()
    const missingHighContrast = { ...validRequest }
    delete (missingHighContrast as Partial<AppearanceSettings>).highContrast

    for (const input of [
      { ...validRequest, extra: true },
      missingHighContrast,
      { ...validRequest, reducedMotion: 'auto' },
      { ...validRequest, bodyTextSize: '16' }
    ]) {
      expect(await handlers.saveAppearance(input, access)).toMatchObject({
        code: ErrorCodes.invalidRequest
      })
    }
    expect(storage.save).not.toHaveBeenCalled()
  })

  it('形状合法但领域越界时返回 1501，且不写入', async () => {
    const { handlers, storage } = appearanceFixture()

    for (const input of [
      { ...validRequest, bodyTextSize: 25 },
      { ...validRequest, glassOpacity: 72 },
      { ...validRequest, fontPresetId: 'unknown-font' },
      { ...validRequest, themePreset: 'dark' }
    ]) {
      expect(await handlers.saveAppearance(input, access)).toMatchObject({ code: 1501 })
    }
    expect(storage.save).not.toHaveBeenCalled()
  })

  it('保存一次写入完整六项，并直接返回同值视图', async () => {
    const { handlers, storage } = appearanceFixture()

    const result = await handlers.saveAppearance(validRequest, access)
    expect(result).toMatchObject({
      code: ErrorCodes.success,
      msg: '外观设置已保存',
      data: validRequest
    })
    expect(result.data?.fontPresets).toHaveLength(5)
    expect(storage.save).toHaveBeenCalledTimes(1)
    expect(storage.save).toHaveBeenCalledWith(validRequest)
  })
})

describe('外观客户端与 preload 通道', () => {
  const view: AppearanceSettingsView = { ...defaultView, fontPresets: [] }

  it('读取不传第二参数，保存映射六项请求，传输异常返回 5102', async () => {
    const invoke = vi.fn(async () => ({
      code: ErrorCodes.success,
      msg: '外观设置已读取',
      data: view
    }))
    const bridge = createDesktopBridge({ invoke, subscribe: vi.fn(() => vi.fn()) })
    const client = new AppearanceSettingsClient(bridge)

    expect(await client.readAppearance()).toEqual({
      code: ErrorCodes.success,
      msg: '外观设置已读取',
      data: view
    })
    expect(invoke.mock.calls[0]).toEqual(['settings:read-appearance'])

    invoke.mockResolvedValueOnce({ code: ErrorCodes.success, msg: '外观设置已保存', data: view })
    expect(await client.saveAppearance(validRequest)).toEqual({
      code: ErrorCodes.success,
      msg: '外观设置已保存',
      data: view
    })
    expect(invoke).toHaveBeenLastCalledWith('settings:save-appearance', validRequest)

    invoke.mockRejectedValueOnce(new Error('C:/secret/appearance.json'))
    const offline = await client.saveAppearance(validRequest)
    expect(offline).toEqual({
      code: ErrorCodes.communicationFailed,
      msg: '与主进程通信失败，操作结果待确认'
    })
    expect(offline.msg).not.toContain('C:/secret')
  })
})

describe('外观 IPC 注册器', () => {
  it('只注册两条外观通道，来源不符和非法请求被拒绝，注销不影响连接通道', async () => {
    const { window, frame, webContents } = windowFixture()
    const binding = { getWindow: () => window as never, rendererUrl }
    const { handlers } = appearanceFixture()

    const detach = registerAppearanceIpc({ ...binding, handlers })
    expect([...ipc.handlers.keys()].sort()).toEqual([
      'settings:read-appearance',
      'settings:save-appearance'
    ])

    const call = (
      channel: string,
      input: unknown,
      event: unknown = { sender: webContents, senderFrame: frame }
    ): Promise<unknown> => {
      const handler = ipc.handlers.get(channel)
      if (handler === undefined) throw new Error(`missing channel ${channel}`)
      return handler(event, input)
    }

    await expect(call('settings:read-appearance', undefined)).resolves.toMatchObject({
      code: ErrorCodes.success,
      msg: '外观设置已读取',
      data: defaultView
    })
    await expect(call('settings:read-appearance', {})).resolves.toMatchObject({
      code: ErrorCodes.invalidRequest
    })
    await expect(
      call('settings:read-appearance', undefined, { sender: {}, senderFrame: frame })
    ).resolves.toMatchObject({ code: ErrorCodes.forbidden })
    await expect(
      call('settings:save-appearance', { ...validRequest, extra: true })
    ).resolves.toMatchObject({ code: ErrorCodes.invalidRequest })
    await expect(call('settings:save-appearance', validRequest)).resolves.toMatchObject({
      code: ErrorCodes.success,
      msg: '外观设置已保存',
      data: validRequest
    })

    detach()
    expect(ipc.handlers.size).toBe(0)
  })

  it('注销后可再次注册同一批通道并恢复处理', async () => {
    const { window, frame, webContents } = windowFixture()
    const binding = { getWindow: () => window as never, rendererUrl }

    const first = registerAppearanceIpc({ ...binding, handlers: appearanceFixture().handlers })
    expect(ipc.handlers.size).toBe(2)
    first()
    expect(ipc.handlers.size).toBe(0)

    const second = registerAppearanceIpc({ ...binding, handlers: appearanceFixture().handlers })
    expect(ipc.handlers.size).toBe(2)
    const handler = ipc.handlers.get('settings:read-appearance')
    if (handler === undefined) throw new Error('missing channel')
    await expect(
      handler({ sender: webContents, senderFrame: frame }, undefined)
    ).resolves.toMatchObject({
      code: ErrorCodes.success,
      data: defaultView
    })
    second()
    expect(ipc.handlers.size).toBe(0)
  })
})

describe('浏览器开发桥外观替身', () => {
  it('非文件模式默认读、坏 payload 与合法读写都走同一请求绑定', async () => {
    vi.stubEnv('VITE_OPENGALGAME_BROWSER_FILES', 'fixture')
    installBrowserGlobals('')
    const bridge = createBrowserDesktopBridge()

    await expect(bridge.readAppearance()).resolves.toMatchObject({
      code: ErrorCodes.success,
      msg: '外观设置已读取',
      data: defaultView
    })

    await expect(
      bridge.saveAppearance({ ...validRequest, extra: true } as never)
    ).resolves.toMatchObject({ code: ErrorCodes.invalidRequest })
    await expect(
      bridge.saveAppearance({ ...validRequest, glassOpacity: 72 } as never)
    ).resolves.toMatchObject({ code: 1501 })

    const saved = await bridge.saveAppearance(validRequest)
    expect(saved).toMatchObject({
      code: ErrorCodes.success,
      msg: '外观设置已保存',
      data: validRequest
    })
    expect(saved.data?.fontPresets).toHaveLength(5)

    const reread = await bridge.readAppearance()
    expect(reread).toMatchObject({
      code: ErrorCodes.success,
      msg: '外观设置已读取',
      data: validRequest
    })
    expect(reread.data?.fontPresets).toHaveLength(5)
  })

  it('文件模式把无参数读取和六项保存转给同一开发后端', async () => {
    vi.stubEnv('VITE_OPENGALGAME_BROWSER_FILES', 'real')
    installBrowserGlobals('?workbench=filled')
    const view: AppearanceSettingsView = { ...defaultView, fontPresets: [] }
    const fetchMock = vi.fn(async () => ({
      ok: true,
      json: async () => ({ code: ErrorCodes.success, msg: '外观设置已读取', data: view })
    }))
    vi.stubGlobal('fetch', fetchMock)
    const bridge = createBrowserDesktopBridge()

    await bridge.readAppearance()
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [readUrl, readInit] = fetchMock.mock.calls[0]!
    expect(readUrl).toBe('/__opengalgame/dev/call')
    expect(readInit.body).toBe(JSON.stringify({ method: 'readAppearance' }))

    fetchMock.mockResolvedValueOnce({
      ok: true,
      json: async () => ({ code: ErrorCodes.success, msg: '外观设置已保存', data: view })
    })
    await bridge.saveAppearance(validRequest)
    const [, saveInit] = fetchMock.mock.calls[1]!
    expect(JSON.parse(saveInit.body)).toEqual({
      method: 'saveAppearance',
      input: validRequest
    })

    fetchMock.mockResolvedValueOnce({
      ok: true,
      json: async () => ({ code: ErrorCodes.invalidRequest, msg: '请求参数格式不正确' })
    })
    await expect(
      bridge.saveAppearance({ ...validRequest, extra: true } as never)
    ).resolves.toMatchObject({ code: ErrorCodes.invalidRequest })
    const [, rejectedInit] = fetchMock.mock.calls[2]!
    expect(JSON.parse(rejectedInit.body).input).toMatchObject({ extra: true })
  })
})
