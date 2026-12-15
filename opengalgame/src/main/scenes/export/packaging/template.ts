import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import path from 'node:path'
import { promisify } from 'node:util'

import { exportFs } from './exportFs'

const execFileAsync = promisify(execFile)
const { cp, lstat, mkdir, readFile, rm, stat, writeFile } = exportFs.promises

/**
 * Terre 4.6.5 官方 Windows 发布包。
 * 来源：https://github.com/OpenWebGAL/WebGAL_Terre/releases/download/4.6.5/WebGAL_Terre_Windows_4.6.5.zip
 * 许可：MPL-2.0。
 */
export const TERRE_WINDOWS_RELEASE = {
  fileName: 'WebGAL_Terre_Windows_4.6.5.zip',
  bytes: 174_584_841,
  sha256: '3100b12e01f9ec9fabaf893b1f5caf8c18c5ca36f537b3c8055ea48462d57c9d',
  api: 'https://api.github.com/repos/OpenWebGAL/WebGAL_Terre/releases/assets/586152709',
  electronTemplate: 'release/assets/templates/WebGAL_Electron_Template',
  webgalTemplate: 'release/assets/templates/WebGAL_Template'
} as const

/**
 * 查找已校验的官方模板；用户目录和 LOCALAPPDATA 都缺失时按锁定地址下载一次。
 * 只返回大小与 sha256 都匹配的 zip，模板不可用时不生成替代可执行文件。
 */
export async function locateOfficialRelease(userDirectory: string): Promise<string | undefined> {
  const configured = process.env.OPENGALGAME_TERRE_WINDOWS_RELEASE
  if (configured !== undefined) return (await verifiedRelease(configured)) ? configured : undefined
  const localAppData = process.env.LOCALAPPDATA
  const candidates = [
    path.join(userDirectory, 'templates', 'terre-4.6.5', TERRE_WINDOWS_RELEASE.fileName),
    localAppData
      ? path.join(
          localAppData,
          'opengalgame',
          'templates',
          'terre-4.6.5',
          TERRE_WINDOWS_RELEASE.fileName
        )
      : undefined
  ]
  for (const candidate of candidates) {
    if (candidate && (await verifiedRelease(candidate))) return candidate
  }
  const downloaded = path.join(
    userDirectory,
    'templates',
    'terre-4.6.5',
    TERRE_WINDOWS_RELEASE.fileName
  )
  if (!(await downloadOfficialRelease(downloaded))) return undefined
  return downloaded
}

async function verifiedRelease(candidate: string): Promise<boolean> {
  try {
    const info = await stat(candidate)
    if (!info.isFile() || info.size !== TERRE_WINDOWS_RELEASE.bytes) return false
    const hash = createHash('sha256')
    hash.update(await readFile(candidate))
    return hash.digest('hex') === TERRE_WINDOWS_RELEASE.sha256
  } catch {
    return false
  }
}

async function downloadOfficialRelease(destination: string): Promise<boolean> {
  const partial = `${destination}.partial`
  try {
    await mkdir(path.dirname(destination), { recursive: true })
    const response = await fetch(TERRE_WINDOWS_RELEASE.api, {
      headers: {
        Accept: 'application/octet-stream',
        'User-Agent': 'opengalgame-scene-export'
      },
      redirect: 'follow'
    })
    if (!response.ok || !response.body) return false
    await writeFile(partial, Buffer.from(await response.arrayBuffer()))
    if (!(await verifiedRelease(partial))) {
      await rm(partial, { force: true })
      return false
    }
    await rm(destination, { force: true })
    await cp(partial, destination)
    await rm(partial, { force: true })
    return true
  } catch {
    await rm(partial, { force: true }).catch(() => undefined)
    return false
  }
}

/** 只解出两个官方模板目录；压缩包结构或路径权限有问题时由系统 tar 报错。 */
export async function extractOfficialTemplates(
  releaseZip: string,
  destination: string
): Promise<void> {
  await mkdir(destination, { recursive: true })
  const prefixes = [TERRE_WINDOWS_RELEASE.electronTemplate, TERRE_WINDOWS_RELEASE.webgalTemplate]
  await execFileAsync(systemTarExecutable(), ['-xf', releaseZip, '-C', destination, ...prefixes], {
    windowsHide: true
  })
}

function systemTarExecutable(): string {
  if (process.platform !== 'win32') return 'tar'
  const systemRoot = process.env.SystemRoot
  if (!systemRoot) throw new Error('SystemRoot unavailable')
  return path.join(systemRoot, 'System32', 'tar.exe')
}

export async function assertOrdinaryDirectory(root: string, marker: string): Promise<void> {
  const stats = await lstat(root)
  if (!stats.isDirectory() || stats.isSymbolicLink()) throw new Error('template rejected')
  const markerStats = await stat(path.join(root, marker))
  if (!markerStats.isFile() || markerStats.size <= 0) throw new Error('template marker missing')
}
