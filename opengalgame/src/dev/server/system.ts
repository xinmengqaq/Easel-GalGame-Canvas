import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import { spawn } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { realpath } from 'node:fs/promises'
import { basename, join } from 'node:path'

import { AppException } from '@common/errors/AppException'
import { ErrorCodes } from '@common/errors/ErrorCodes'
import type { SecretCipher } from '@main/security/SecretCipher'
import type { ProjectLocation } from '@main/projects/models/ProjectLocation'
import type { ProjectFileDialogGateway } from '@main/projects/ports/ProjectFileDialogGateway'

export function openPathWithSystem(absolutePath: string): Promise<string> {
  const command =
    process.platform === 'win32'
      ? { file: 'cmd.exe', args: ['/c', 'start', '', absolutePath] }
      : process.platform === 'darwin'
        ? { file: 'open', args: [absolutePath] }
        : { file: 'xdg-open', args: [absolutePath] }
  return new Promise((resolve) => {
    const child = spawn(command.file, command.args, {
      detached: true,
      stdio: 'ignore',
      windowsHide: true
    })
    child.once('error', () => resolve('系统无法打开该文件'))
    child.once('spawn', () => {
      child.unref()
      resolve('')
    })
  })
}

export class NodeProjectFileDialogGateway implements ProjectFileDialogGateway {
  private pendingCreate: string | null = null

  selectDirectory(): Promise<ProjectLocation | null> {
    return this.pickDirectory()
  }

  async chooseSaveLocation(): Promise<ProjectLocation | null> {
    const preset = process.env.OPENGALGAME_DEV_SAVE_LOCATION?.trim()
    if (preset) {
      const directory = await realpath(preset)
      this.pendingCreate = directory
      return { directory }
    }
    const location = await this.pickDirectory()
    if (location) this.pendingCreate = location.directory
    return location
  }

  takeSaveLocation(): Promise<ProjectLocation | null> {
    if (this.pendingCreate) return Promise.resolve({ directory: this.pendingCreate })
    return this.pickDirectory()
  }

  clearSaveLocation(): void {
    this.pendingCreate = null
  }

  private async pickDirectory(): Promise<ProjectLocation | null> {
    const selected = await pickDirectoryWithSystem()
    if (!selected) return null
    return { directory: await realpath(selected) }
  }
}

export function pickDirectoryWithSystem(): Promise<string | null> {
  const command =
    process.platform === 'win32'
      ? {
          file: 'powershell.exe',
          args: [
            '-STA',
            '-NoProfile',
            '-Command',
            [
              'Add-Type -AssemblyName System.Windows.Forms',
              '$dialog = New-Object System.Windows.Forms.FolderBrowserDialog',
              "$dialog.Description = '选择目录'",
              '$dialog.ShowNewFolderButton = $true',
              '$result = $dialog.ShowDialog()',
              'if ($result -eq [System.Windows.Forms.DialogResult]::OK) { Write-Output $dialog.SelectedPath }'
            ].join('; ')
          ]
        }
      : process.platform === 'darwin'
        ? {
            file: 'osascript',
            args: ['-e', 'POSIX path of (choose folder)']
          }
        : { file: 'zenity', args: ['--file-selection', '--directory'] }
  return new Promise((resolve, reject) => {
    const child = spawn(command.file, command.args, { windowsHide: false })
    let output = ''
    child.stdout.on('data', (chunk: Buffer) => {
      output += chunk.toString('utf8')
    })
    child.once('error', () => {
      reject(new AppException({ code: ErrorCodes.internalError, msg: '系统目录选择失败' }))
    })
    child.once('close', (code) => {
      const directory = output.trim()
      if (directory) {
        resolve(directory)
        return
      }
      if (code === 0 || process.platform === 'win32') {
        resolve(null)
        return
      }
      reject(new AppException({ code: ErrorCodes.internalError, msg: '系统目录选择失败' }))
    })
  })
}

export class BrowserDevSecretCipher implements SecretCipher {
  constructor(private readonly key: Buffer) {}

  encrypt(value: string): Buffer {
    const iv = randomBytes(12)
    const cipher = createCipheriv('aes-256-gcm', this.key, iv)
    const encrypted = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()])
    return Buffer.concat([Buffer.from('OG1'), iv, cipher.getAuthTag(), encrypted])
  }

  decrypt(value: Buffer): string {
    const iv = value.subarray(3, 15)
    const tag = value.subarray(15, 31)
    const encrypted = value.subarray(31)
    const decipher = createDecipheriv('aes-256-gcm', this.key, iv)
    decipher.setAuthTag(tag)
    return Buffer.concat([decipher.update(encrypted), decipher.final()]).toString('utf8')
  }
}

export function browserCipherKey(userDirectory: string): Buffer {
  const path = join(userDirectory, 'browser-dev-key')
  if (existsSync(path)) {
    const existing = readFileSync(path)
    if (existing.length === 32) return existing
  }
  const key = randomBytes(32)
  writeFileSync(path, key, { mode: 0o600 })
  return key
}

export function safeUploadName(fileName: string): string | null {
  const name = basename(fileName)
  if (!name || name === '.' || name === '..' || name !== fileName.trim()) return null
  if (name.includes('\\') || name.includes('/') || name.includes('\u0000')) return null
  return name
}
