import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'

import type { LoggerGateway } from '@main/logging/LoggerGateway'
import {
  InstallAttemptStore,
  recoverPreviousInstallFailure
} from '@main/app-update/install-attempt'
import type { UpdateInstallAttempt } from '@main/app-update/version'

const directories: string[] = []

afterEach(async () => {
  for (const directory of directories.splice(0)) await rm(directory, { recursive: true })
})

async function temporaryPath(): Promise<{ directory: string; filePath: string }> {
  const directory = await mkdtemp(join(tmpdir(), 'opengalgame-app-update-'))
  directories.push(directory)
  return {
    directory,
    filePath: join(directory, 'app-update', 'install-attempt.json')
  }
}

describe('本机更新安装记录', () => {
  it('缺失记录为 null，记录后可跨实例读取且格式版本固定', async () => {
    const { filePath } = await temporaryPath()
    const first = new InstallAttemptStore(filePath)
    expect(await first.read()).toBeNull()

    await first.record({
      fromVersion: '0.1.0',
      toVersion: '0.1.1',
      attemptedAt: '2026-11-12T03:04:05.000Z'
    })

    const second = new InstallAttemptStore(filePath)
    expect(await second.read()).toEqual({
      fromVersion: '0.1.0',
      toVersion: '0.1.1',
      attemptedAt: '2026-11-12T03:04:05.000Z'
    })
    expect(JSON.parse(await readFile(filePath, 'utf8'))).toEqual({
      formatVersion: 1,
      fromVersion: '0.1.0',
      toVersion: '0.1.1',
      attemptedAt: '2026-11-12T03:04:05.000Z'
    })
  })

  it('清理幂等，重复清理不失败', async () => {
    const { filePath } = await temporaryPath()
    const gateway = new InstallAttemptStore(filePath)
    await gateway.record({
      fromVersion: '0.1.0',
      toVersion: '0.1.1',
      attemptedAt: '2026-11-12T03:04:05.000Z'
    })

    await gateway.clear()
    expect(await gateway.read()).toBeNull()
    await gateway.clear()
    expect(await gateway.read()).toBeNull()
  })

  it('内容损坏或形状不符时明确拒绝，不返回假记录', async () => {
    const { directory, filePath } = await temporaryPath()
    await mkdir(join(directory, 'app-update'), { recursive: true })
    await writeFile(filePath, '{broken', 'utf8')
    const gateway = new InstallAttemptStore(filePath)

    await expect(gateway.read()).rejects.toMatchObject({
      code: 5103,
      message: '更新安装记录读写失败'
    })
  })

  it.each([
    { formatVersion: 2, fromVersion: '0.1.0', toVersion: '0.1.1', attemptedAt: 'x' },
    { formatVersion: 1, fromVersion: '0.1', toVersion: '0.1.1', attemptedAt: 'x' },
    { formatVersion: 1, fromVersion: '0.1.0', toVersion: '0.1.1' }
  ])('拒绝不符合固定格式的内容 %j', async (document) => {
    const { directory, filePath } = await temporaryPath()
    await mkdir(join(directory, 'app-update'), { recursive: true })
    await writeFile(filePath, JSON.stringify(document), 'utf8')
    const gateway = new InstallAttemptStore(filePath)

    await expect(gateway.read()).rejects.toMatchObject({ code: 5103 })
  })
})

function loggerWithWarnings(): LoggerGateway & { warnings: string[] } {
  const warnings: string[] = []
  return {
    warnings,
    debug: () => undefined,
    info: () => undefined,
    warn: (message) => {
      warnings.push(message)
    },
    error: () => undefined
  }
}

function attempt(): UpdateInstallAttempt {
  return {
    fromVersion: '0.1.0',
    toVersion: '0.1.1',
    attemptedAt: '2026-11-12T03:04:05.000Z'
  }
}

describe('启动时核对上次安装记录', () => {
  it('当前版本仍是起始版本时返回失败并在判定后清理记录', async () => {
    const cleared: number[] = []
    const logger = loggerWithWarnings()

    await expect(
      recoverPreviousInstallFailure({
        attempts: {
          read: async () => attempt(),
          clear: async () => {
            cleared.push(1)
          }
        },
        currentVersion: '0.1.0',
        logger
      })
    ).resolves.toBe(true)
    expect(cleared).toHaveLength(1)
    expect(logger.warnings).toEqual([])
  })

  it('已经达到目标版本时返回成功并清理记录', async () => {
    const logger = loggerWithWarnings()

    await expect(
      recoverPreviousInstallFailure({
        attempts: { read: async () => attempt(), clear: async () => undefined },
        currentVersion: '0.1.1',
        logger
      })
    ).resolves.toBe(false)
    expect(logger.warnings).toEqual([])
  })

  it('记录版本非法时记录无法判定并继续清理，不阻断启动', async () => {
    const cleared: number[] = []
    const logger = loggerWithWarnings()
    const invalid = { ...attempt(), toVersion: '0.1' }

    await expect(
      recoverPreviousInstallFailure({
        attempts: {
          read: async () => invalid,
          clear: async () => {
            cleared.push(1)
          }
        },
        currentVersion: '0.1.0',
        logger
      })
    ).resolves.toBe(false)
    expect(cleared).toHaveLength(1)
    expect(logger.warnings).toContain('更新安装记录无法判定')
  })

  it('读取记录失败时记录原因并尝试清理', async () => {
    const cleared: number[] = []
    const logger = loggerWithWarnings()

    await expect(
      recoverPreviousInstallFailure({
        attempts: {
          read: async () => {
            throw new Error('read failed')
          },
          clear: async () => {
            cleared.push(1)
          }
        },
        currentVersion: '0.1.0',
        logger
      })
    ).resolves.toBe(false)
    expect(cleared).toHaveLength(1)
    expect(logger.warnings).toContain('读取更新安装记录失败')
  })

  it('清理失败只记录日志，不覆盖已判定的结果', async () => {
    const logger = loggerWithWarnings()

    await expect(
      recoverPreviousInstallFailure({
        attempts: {
          read: async () => attempt(),
          clear: async () => {
            throw new Error('clear failed')
          }
        },
        currentVersion: '0.1.0',
        logger
      })
    ).resolves.toBe(true)
    expect(logger.warnings).toContain('清理更新安装记录失败')
  })
})
