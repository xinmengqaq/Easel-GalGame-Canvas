import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import * as fs from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import * as git from 'isomorphic-git'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { ProjectFileDialogGateway } from '@main/projects/ports/ProjectFileDialogGateway'
import type { ProjectProgress } from '@shared/projects'
import { createBrowserDesktopBridge } from '@dev/browser/BrowserDesktopBridge'
import { createDevFileBackend } from '@dev/server/backend'
import { createProjectServices } from '@main/projects/create'
import { ErrorCodes } from '@common/errors/ErrorCodes'
import type { LoggerGateway } from '@main/logging/LoggerGateway'
import { IpcExceptionHandler } from '@main/ipc'
import { ProjectHandlers } from '@main/projects/ipc'
import { createDesktopBridge } from '@preload/DesktopBridge'
import { writeProjectRegistrations } from '@infrastructure/projects/projectRegistrations'

const directories: string[] = []
const author = {
  name: 'opengalgame',
  email: 'opengalgame@localhost',
  timestamp: 1,
  timezoneOffset: 0
}

afterEach(async () => {
  vi.unstubAllGlobals()
  for (const directory of directories.splice(0)) {
    await rm(directory, { recursive: true, force: true })
  }
})

function logger(): LoggerGateway {
  return { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() }
}

function dialogs(): ProjectFileDialogGateway {
  let pending: string | null = null
  return {
    selectDirectory: async () => null,
    chooseSaveLocation: async () => null,
    takeSaveLocation: async () => {
      const current = pending
      pending = null
      return current === null ? null : { directory: current }
    },
    clearSaveLocation: () => {
      pending = null
    }
  }
}

async function createProjectRoot(root: string, id: string, name: string): Promise<void> {
  await mkdir(join(root, '.opengalgame'), { recursive: true })
  await mkdir(join(root, 'game/scene'), { recursive: true })
  await writeFile(
    join(root, '.opengalgame/manifest.json'),
    `${JSON.stringify({ formatVersion: 2, projectId: id, operationId: `op-${id}` }, null, 2)}\n`
  )
  await writeFile(
    join(root, '.opengalgame/project.json'),
    `${JSON.stringify(
      { id, name, synopsis: '', sceneId: 'scene-1', canvasId: 'canvas-1' },
      null,
      2
    )}\n`
  )
  await writeFile(join(root, 'game/scene/start.txt'), '')
  await writeFile(
    join(root, '.opengalgame/scene-locks.json'),
    `${JSON.stringify({ scenes: [{ sceneId: 'scene-1', lockState: 'unlocked' }] }, null, 2)}\n`
  )
  await git.init({ fs, dir: root, defaultBranch: 'main' })
  for (const file of [
    '.opengalgame/manifest.json',
    '.opengalgame/project.json',
    '.opengalgame/scene-locks.json',
    'game/scene/start.txt'
  ]) {
    await git.add({ fs, dir: root, filepath: file })
  }
  await git.commit({ fs, dir: root, message: '建立工程', author, committer: author })
}

function installBrowserGlobals(): void {
  const inputs: Array<Record<string, unknown>> = []
  vi.stubGlobal('window', { location: { search: '' } })
  vi.stubGlobal('document', {
    createElement: () => {
      const listeners = new Map<string, () => void>()
      const input = {
        type: '',
        multiple: false,
        hidden: false,
        accept: '',
        value: '',
        files: [] as Array<{ webkitRelativePath?: string; name?: string }>,
        setAttribute: () => undefined,
        addEventListener: (type: string, listener: () => void) => {
          listeners.set(type, listener)
        },
        removeEventListener: (type: string) => {
          listeners.delete(type)
        },
        click: () => {
          input.files = [{ webkitRelativePath: '浏览器选择/文件', name: '文件' }]
          listeners.get('change')?.()
        }
      }
      inputs.push(input)
      return input
    },
    body: { append: () => undefined }
  })
}

describe('开发与桌面工程桥对照', () => {
  it('listProjects 对相同输入返回相同值、错误码和分页', async () => {
    const userDirectory = await mkdtemp(join(tmpdir(), 'opengalgame-parity-user-'))
    const firstRoot = await mkdtemp(join(tmpdir(), 'opengalgame-parity-project-'))
    const secondRoot = await mkdtemp(join(tmpdir(), 'opengalgame-parity-project-'))
    directories.push(userDirectory, firstRoot, secondRoot)
    await createProjectRoot(firstRoot, 'project-1', '第一封')
    await createProjectRoot(secondRoot, 'project-2', '第二封')
    await writeProjectRegistrations(userDirectory, [
      { id: 'project-1', directory: firstRoot, operationId: 'op-1' },
      { id: 'project-2', directory: secondRoot, operationId: 'op-2' }
    ])

    const backend = await createDevFileBackend(userDirectory)
    const services = createProjectServices({ userDirectory, dialogs: dialogs(), logger: logger() })
    const controller = new ProjectHandlers(
      services.projects,
      new IpcExceptionHandler(logger())
    )
    const access = { trusted: true, requestId: 'parity' }
    try {
      for (const request of [
        { offset: 0, limit: 24 },
        { offset: 0, limit: 1 },
        { offset: 1, limit: 1 }
      ]) {
        const development = await backend.call('listProjects', request)
        const desktop = await controller.listProjects(request, access)
        expect(development).toEqual(desktop)
      }
      for (const request of [
        { offset: -1, limit: 24 },
        { offset: 0, limit: 0 },
        { offset: 0, limit: 25 },
        { offset: 0, limit: 24, extra: true }
      ]) {
        const development = await backend.call('listProjects', request)
        const desktop = await controller.listProjects(request, access)
        expect(development.code).toBe(ErrorCodes.invalidRequest)
        expect(desktop.code).toBe(ErrorCodes.invalidRequest)
        expect(development).toEqual(desktop)
      }
    } finally {
      await backend.close()
      await services.close()
    }
  })

  it('工程进度订阅按注册顺序投递，退订后不再投递', async () => {
    const transportListeners = new Set<(value: unknown) => void>()
    const desktop = createDesktopBridge({
      invoke: vi.fn(),
      subscribe: (_channel, listener) => {
        transportListeners.add(listener)
        return () => transportListeners.delete(listener)
      }
    })
    const desktopOrder: string[] = []
    const offDesktopFirst = desktop.onProjectProgress(() => desktopOrder.push('first'))
    const offDesktopSecond = desktop.onProjectProgress(() => desktopOrder.push('second'))
    for (const listener of [...transportListeners]) {
      listener({ operationId: 'op', stage: 'selecting' } satisfies ProjectProgress)
    }
    expect(desktopOrder).toEqual(['first', 'second'])
    offDesktopFirst()
    for (const listener of [...transportListeners]) {
      listener({ operationId: 'op', stage: 'completed' } satisfies ProjectProgress)
    }
    expect(desktopOrder).toEqual(['first', 'second', 'second'])
    offDesktopSecond()

    installBrowserGlobals()
    const browser = createBrowserDesktopBridge()
    const browserCounts = { first: 0, second: 0 }
    const offBrowserFirst = browser.onProjectProgress(() => {
      browserCounts.first += 1
    })
    browser.onProjectProgress(() => {
      browserCounts.second += 1
    })
    await browser.chooseSaveLocation()
    await browser.createProject({ operationId: 'browser-1', name: '浏览器作品一' })
    expect(browserCounts).toEqual({ first: 4, second: 4 })
    offBrowserFirst()
    await browser.chooseSaveLocation()
    await browser.createProject({ operationId: 'browser-2', name: '浏览器作品二' })
    expect(browserCounts).toEqual({ first: 4, second: 8 })
  })
})
