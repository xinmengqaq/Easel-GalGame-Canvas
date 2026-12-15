import { describe, expect, it } from 'vitest'

import { ProjectFileErrorCodes } from '@shared/project-files'
import { LocalDesktopFileOpenGateway } from '@main/project-files/adapters/LocalDesktopFileOpenGateway'

describe('系统打开', () => {
  it('空字符串表示系统接受请求，非空字符串是明确失败', async () => {
    const opened: string[] = []
    const gateway = new LocalDesktopFileOpenGateway(async (absolutePath) => {
      opened.push(absolutePath)
      return ''
    })
    await gateway.open('D:/works/project-1/notes.md')
    expect(opened).toEqual(['D:/works/project-1/notes.md'])
    const rejected = new LocalDesktopFileOpenGateway(async () => '找不到程序')
    await expect(rejected.open('D:/works/project-1/notes.md')).rejects.toMatchObject({
      code: ProjectFileErrorCodes.fileOpenFailed
    })
  })
})
