import { afterEach, describe, expect, it, vi } from 'vitest'

import type { ConnectionSettings } from '@shared/connections'
import { ErrorCodes } from '@common/errors/ErrorCodes'
import type { LoggerGateway } from '@main/logging/LoggerGateway'
import { ProjectHandlers, registerProjectIpc } from '@main/projects/ipc'
import { IpcExceptionHandler } from '@main/ipc'
import { createDesktopBridge } from '@preload/DesktopBridge'
import { ConnectionSettingsClient } from '@client/ConnectionSettingsClient'
import { ConnectionSettingsHandlers, registerConnectionSettingsIpc } from '@main/connections/ipc'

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
  ipc.handlers.clear()
})

describe('连接客户端与 preload 通道', () => {
  it('读取、保存和模型列表走静态通道，异常与非法响应归一为通信失败', async () => {
    const invoke = vi.fn(async () => ({
      code: ErrorCodes.success,
      msg: '操作成功',
      data: null
    }))
    const bridge = createDesktopBridge({ invoke, subscribe: vi.fn(() => vi.fn()) })
    const client = new ConnectionSettingsClient(bridge)
    const request = {
      providerId: 'openai-compatible' as const,
      baseUrl: 'https://api.example.test/v1',
      model: 'test-model',
      contextWindow: 8000,
      maxOutputTokens: 256,
      apiKey: { kind: 'replace' as const, value: 'secret-key' },
      extension: { kind: 'keep' as const }
    }

    expect(await client.getSettingsSummary()).toMatchObject({ code: ErrorCodes.success })
    expect(invoke).toHaveBeenLastCalledWith('connection:get-summary')

    await client.saveSettings(request)
    expect(invoke).toHaveBeenLastCalledWith('connection:save', request)

    await client.listModels(request)
    expect(invoke).toHaveBeenLastCalledWith('connection:list-models', request)

    invoke.mockRejectedValueOnce(new Error('C:/secret/settings.json'))
    const failed = await client.getSettingsSummary()
    expect(failed).toMatchObject({ code: ErrorCodes.communicationFailed })
    expect(failed.msg).not.toContain('C:/secret')

    invoke.mockResolvedValueOnce({ unexpected: true } as never)
    expect(await client.getSettingsSummary()).toMatchObject({
      code: ErrorCodes.communicationFailed
    })
  })
})

describe('连接设置 IPC 注册器', () => {
  function connectionController(): ConnectionSettingsHandlers {
    return new ConnectionSettingsHandlers(
      {
        getSettingsSummary: vi.fn(async () => null),
        testConnection: vi.fn(async () => ({ available: true })),
        saveSettings: vi.fn(async () => null),
        listModels: vi.fn(async () => ({ models: [] }))
      } as never,
      new IpcExceptionHandler(loggerOf())
    )
  }

  it('连接只在设置注册器注册，清理不影响首页通道', async () => {
    const { window, frame, webContents } = windowFixture()
    const binding = { getWindow: () => window as never, rendererUrl }

    const detachHome = registerProjectIpc({
      ...binding,
      projects: {} as ProjectHandlers
    })
    expect(ipc.handlers.size).toBe(10)
    expect([...ipc.handlers.keys()].filter((channel) => channel.startsWith('connection:'))).toEqual(
      []
    )

    const detachSettings = registerConnectionSettingsIpc({
      ...binding,
      connections: connectionController()
    })
    expect(ipc.handlers.size).toBe(14)
    expect([...ipc.handlers.keys()].filter((channel) => channel.startsWith('connection:'))).toEqual(
      ['connection:get-summary', 'connection:test', 'connection:save', 'connection:list-models']
    )
    expect([...ipc.handlers.keys()].filter((channel) => channel.startsWith('settings:'))).toEqual(
      []
    )

    const call = (
      channel: string,
      input: unknown,
      event: unknown = { sender: webContents, senderFrame: frame }
    ): Promise<unknown> => {
      const handler = ipc.handlers.get(channel)
      if (handler === undefined) throw new Error(`missing channel ${channel}`)
      return handler(event, input)
    }

    await expect(call('connection:get-summary', undefined)).resolves.toMatchObject({
      code: ErrorCodes.success,
      msg: '操作成功',
      data: null
    })
    await expect(
      call('connection:get-summary', undefined, { sender: {}, senderFrame: frame })
    ).resolves.toMatchObject({ code: ErrorCodes.forbidden })

    detachSettings()
    expect([...ipc.handlers.keys()].filter((channel) => channel.startsWith('connection:'))).toEqual(
      []
    )
    expect(ipc.handlers.size).toBe(10)
    detachHome()
    expect(ipc.handlers.size).toBe(0)
  })

  it('连接保存后回读摘要返回同一连接事实，非法请求在写入前拒绝', async () => {
    const { window, frame, webContents } = windowFixture()
    const saved: ConnectionSettings = {
      providerId: 'openai-compatible',
      baseUrl: 'https://api.example.test/v1',
      model: 'test-model',
      contextWindow: 8000,
      maxOutputTokens: 256,
      hasApiKey: true,
      hasExtension: false
    }
    let current: ConnectionSettings | null = null
    const settings = {
      getSettingsSummary: vi.fn(async () => current),
      testConnection: vi.fn(async () => ({ available: true as const })),
      saveSettings: vi.fn(async () => {
        current = saved
        return saved
      }),
      listModels: vi.fn(async () => ({ models: [] }))
    }
    const connections = new ConnectionSettingsHandlers(
      settings as never,
      new IpcExceptionHandler(loggerOf())
    )
    const detach = registerConnectionSettingsIpc({
      getWindow: () => window as never,
      rendererUrl,
      connections
    })
    const call = (channel: string, input: unknown): Promise<unknown> => {
      const handler = ipc.handlers.get(channel)
      if (handler === undefined) throw new Error(`missing channel ${channel}`)
      return handler({ sender: webContents, senderFrame: frame }, input)
    }
    const request = {
      providerId: 'openai-compatible',
      baseUrl: 'https://api.example.test/v1',
      model: 'test-model',
      contextWindow: 8000,
      maxOutputTokens: 256,
      apiKey: { kind: 'replace', value: 'secret-key' },
      extension: { kind: 'keep' }
    }

    await expect(call('connection:save', { ...request, extra: true })).resolves.toMatchObject({
      code: ErrorCodes.invalidRequest
    })
    expect(settings.saveSettings).not.toHaveBeenCalled()

    await expect(call('connection:save', request)).resolves.toMatchObject({
      code: ErrorCodes.success,
      msg: '设置已保存',
      data: saved
    })
    expect(settings.saveSettings).toHaveBeenCalledWith(request)

    const summary = await call('connection:get-summary', undefined)
    expect(summary).toMatchObject({
      code: ErrorCodes.success,
      msg: '操作成功',
      data: saved
    })
    expect(JSON.stringify(summary)).not.toContain('secret-key')
    detach()
  })

  it('注销后可再次注册同一批通道并恢复处理', async () => {
    const { window, frame, webContents } = windowFixture()
    const binding = { getWindow: () => window as never, rendererUrl }
    const first = registerConnectionSettingsIpc({
      ...binding,
      connections: connectionController()
    })
    expect(ipc.handlers.size).toBe(4)
    first()
    expect(ipc.handlers.size).toBe(0)

    const second = registerConnectionSettingsIpc({
      ...binding,
      connections: connectionController()
    })
    expect(ipc.handlers.size).toBe(4)
    const handler = ipc.handlers.get('connection:get-summary')
    if (handler === undefined) throw new Error('missing channel')
    await expect(
      handler({ sender: webContents, senderFrame: frame }, undefined)
    ).resolves.toMatchObject({
      code: ErrorCodes.success,
      msg: '操作成功',
      data: null
    })
    second()
    expect(ipc.handlers.size).toBe(0)
  })
})
