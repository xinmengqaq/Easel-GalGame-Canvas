import { randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, rm } from 'node:fs/promises'
import { dirname, join } from 'node:path'

import { digestBytes } from './gitContent'
import { asGitException } from './gitErrors'
import { writeExclusiveFile } from './exclusiveFile'
import { ProjectVersioningErrorCodes } from '@common/errors/ProjectVersioningErrorCodes'

export async function writeOperationRecordBytesAtomically(
  path: string,
  bytes: Uint8Array
): Promise<void> {
  const directory = dirname(path)
  const temporary = join(directory, `.r32-record-tmp-${randomUUID()}`)
  await mkdir(directory, { recursive: true })
  try {
    await writeExclusiveFile(temporary, bytes)
    await rename(temporary, path)
  } catch (error) {
    await rm(temporary, { force: true }).catch(() => undefined)
    throw asGitException(
      error,
      ProjectVersioningErrorCodes.gitUnavailable,
      '操作记录原文回填失败'
    )
  }
}

export async function restoreLegacyOperationRecordIfUnchanged(input: {
  readonly operationPath: string
  readonly expectedWrittenSha256: string
  readonly sourceBytes: Uint8Array
}): Promise<boolean> {
  const disk = await readFile(input.operationPath).catch(() => null)
  if (disk === null || digestBytes(disk) !== input.expectedWrittenSha256) return false
  await writeOperationRecordBytesAtomically(input.operationPath, input.sourceBytes)
  return true
}
