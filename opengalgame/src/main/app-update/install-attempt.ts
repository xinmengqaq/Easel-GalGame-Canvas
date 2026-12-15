import { z } from 'zod'

import { ErrorCodes } from '@common/errors/ErrorCodes'
import type { LoggerGateway } from '@main/logging/LoggerGateway'
import {
  deleteJsonDocument,
  readJsonDocument,
  writeJsonDocument,
  type StorageFailure
} from '@main/storage/jsonDocument'
import { parseUnknownValue } from '@main/validation/parseUnknownValue'
import { APP_VERSION_PATTERN, didInstallAttemptFail, type UpdateInstallAttempt } from './version'

const INSTALL_ATTEMPT_FILE_FORMAT_VERSION = 1
const failure: StorageFailure = { code: ErrorCodes.internalError, msg: '更新安装记录读写失败' }
const corruptedMessage = '更新安装记录损坏，请重新更新'

const installAttemptDocumentSchema = z.strictObject({
  formatVersion: z.literal(INSTALL_ATTEMPT_FILE_FORMAT_VERSION),
  fromVersion: z.string().regex(APP_VERSION_PATTERN),
  toVersion: z.string().regex(APP_VERSION_PATTERN),
  attemptedAt: z.string().min(1)
})

export interface InstallAttempts {
  read(): Promise<UpdateInstallAttempt | null>
  record(attempt: UpdateInstallAttempt): Promise<void>
  clear(): Promise<void>
}

export class InstallAttemptStore implements InstallAttempts {
  constructor(private readonly filePath: string) {}

  async read(): Promise<UpdateInstallAttempt | null> {
    const value = await readJsonDocument(this.filePath, failure)
    if (value === null) return null
    const document = parseUnknownValue(
      installAttemptDocumentSchema,
      value,
      failure.code,
      corruptedMessage
    )
    return {
      fromVersion: document.fromVersion,
      toVersion: document.toVersion,
      attemptedAt: document.attemptedAt
    }
  }

  async record(attempt: UpdateInstallAttempt): Promise<void> {
    await writeJsonDocument(
      this.filePath,
      {
        formatVersion: INSTALL_ATTEMPT_FILE_FORMAT_VERSION,
        fromVersion: attempt.fromVersion,
        toVersion: attempt.toVersion,
        attemptedAt: attempt.attemptedAt
      },
      failure
    )
  }

  async clear(): Promise<void> {
    await deleteJsonDocument(this.filePath, failure)
  }
}

export async function recoverPreviousInstallFailure(options: {
  attempts: Pick<InstallAttempts, 'read' | 'clear'>
  currentVersion: string
  logger: LoggerGateway
}): Promise<boolean> {
  let previousInstallFailed = false
  try {
    const attempt = await options.attempts.read()
    if (attempt !== null) {
      try {
        previousInstallFailed = didInstallAttemptFail(options.currentVersion, attempt)
      } catch (error) {
        warn(options.logger, '更新安装记录无法判定', error)
      }
      try {
        await options.attempts.clear()
      } catch (error) {
        warn(options.logger, '清理更新安装记录失败', error)
      }
    }
  } catch (error) {
    warn(options.logger, '读取更新安装记录失败', error)
    try {
      await options.attempts.clear()
    } catch (clearError) {
      warn(options.logger, '清理更新安装记录失败', clearError)
    }
  }
  return previousInstallFailed
}

function warn(logger: LoggerGateway, message: string, error: unknown): void {
  const errorName = error instanceof Error ? error.name : undefined
  logger.warn(message, {
    ...(errorName === undefined ? {} : { errorName })
  })
}
