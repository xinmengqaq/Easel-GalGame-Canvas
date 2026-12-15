import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { openDirectory } from '@main/system-path/system-path'
import { SystemPathErrorCodes } from '@shared/system-path'

let directory: string

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'scene-open-'))
})

afterEach(async () => {
  await rm(directory, { recursive: true, force: true })
})

describe('打开本机目录', () => {
  it('存在的绝对目录交给系统打开一次', async () => {
    const openPath = vi.fn(async () => '')

    await expect(openDirectory(directory, openPath)).resolves.toBeUndefined()
    expect(openPath).toHaveBeenCalledOnce()
    expect(openPath).toHaveBeenCalledWith(directory)
  })

  it('相对路径、不存在的路径和普通文件都拒绝，且不交给系统', async () => {
    const openPath = vi.fn(async () => '')
    const regularFile = join(directory, 'note.txt')
    await writeFile(regularFile, 'x', 'utf8')

    await expect(openDirectory('relative/dir', openPath)).rejects.toMatchObject({
      code: SystemPathErrorCodes.pathRejected
    })
    await expect(openDirectory(join(directory, 'missing'), openPath)).rejects.toMatchObject({
      code: SystemPathErrorCodes.pathRejected
    })
    await expect(openDirectory(regularFile, openPath)).rejects.toMatchObject({
      code: SystemPathErrorCodes.pathRejected
    })
    expect(openPath).not.toHaveBeenCalled()
  })

  it('系统返回错误文本或抛错时给出明确的打开失败码', async () => {
    await expect(openDirectory(directory, async () => '系统无法打开该目录')).rejects.toMatchObject({
      code: SystemPathErrorCodes.openFailed
    })

    await expect(
      openDirectory(directory, async () => {
        throw new Error('boom')
      })
    ).rejects.toMatchObject({ code: SystemPathErrorCodes.openFailed })
  })
})
