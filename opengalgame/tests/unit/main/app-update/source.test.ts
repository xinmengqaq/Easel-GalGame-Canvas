import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({
  app: { isPackaged: true, getVersion: () => '0.3.0' }
}))

const { createAppUpdate, createUpdateRelease } = await import('@main/app-update/create')

const resourcesDirectory = join(tmpdir(), 'opengalgame-app-update-resources')
;(globalThis as { process: NodeJS.Process }).process.resourcesPath = resourcesDirectory

const logger = {
  debug: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined
}

describe('更新来源装配', () => {
  it('默认拿到多源来源并提供释放动作', () => {
    const release = createUpdateRelease(logger)
    expect(release.supportsAutoUpdate).toBeTypeOf('function')
    expect(release.dispose).toBeTypeOf('function')
    release.dispose()
  })

  it('装配更新业务时读取隔离目录的安装记录并返回可释放服务', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'opengalgame-app-update-create-'))
    try {
      const appUpdate = await createAppUpdate({
        installAttemptPath: join(directory, 'app-update', 'install-attempt.json'),
        logger,
        now: () => 0
      })
      await expect(appUpdate.service.readStatus({})).resolves.toMatchObject({
        phase: 'idle',
        currentVersion: '0.3.0',
        supported: false
      })
      appUpdate.dispose()
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  })
})
