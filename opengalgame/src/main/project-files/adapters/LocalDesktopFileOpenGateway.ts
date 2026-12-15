import type { DesktopFileOpenGateway } from '@main/project-files/ports/DesktopFileOpenGateway'
import { AppException } from '@common/errors/AppException'
import { ProjectFileErrorCodes } from '@shared/project-files'

async function openWithElectron(absolutePath: string): Promise<string> {
  const { shell } = await import('electron')
  return shell.openPath(absolutePath)
}

export class LocalDesktopFileOpenGateway implements DesktopFileOpenGateway {
  constructor(
    private readonly openPath: (absolutePath: string) => Promise<string> = openWithElectron
  ) {}

  async open(absolutePath: string): Promise<void> {
    const result = await this.openPath(absolutePath)
    if (result !== '') {
      throw new AppException({
        code: ProjectFileErrorCodes.fileOpenFailed,
        msg: '系统无法打开该文件'
      })
    }
  }
}
