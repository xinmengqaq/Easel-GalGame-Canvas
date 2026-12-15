import { stat } from 'node:fs/promises'
import { isAbsolute } from 'node:path'
import { z } from 'zod'

import type { AjaxResult } from '@shared/result'
import { AppException } from '@common/errors/AppException'
import {
  type IpcRequestHandler,
  type IpcRequestAccess,
  IpcExceptionHandler,
  createRequestHandler
} from '@main/ipc'
import {
  SystemPathErrorCodes,
  systemPathErrorMessages,
  type SystemPathErrorCode
} from '@shared/system-path'

export type OpenPathWithSystem = (absolutePath: string) => Promise<string>

export const openDirectorySchema = z.strictObject({
  path: z
    .string()
    .trim()
    .min(1)
    .max(1024)
    .refine((value) => !value.includes('\u0000'))
})

export interface SystemPathHandlers {
  openDirectory(input: unknown, access: IpcRequestAccess): Promise<AjaxResult<null>>
}

export async function openDirectory(
  absolutePath: string,
  openPath: OpenPathWithSystem
): Promise<void> {
  if (!isAbsolute(absolutePath)) throw pathError(SystemPathErrorCodes.pathRejected)
  let metadata
  try {
    metadata = await stat(absolutePath)
  } catch (error) {
    throw new AppException({
      code: SystemPathErrorCodes.pathRejected,
      msg: systemPathErrorMessages[SystemPathErrorCodes.pathRejected],
      cause: error
    })
  }
  if (!metadata.isDirectory()) throw pathError(SystemPathErrorCodes.pathRejected)
  let failure: string
  try {
    failure = await openPath(absolutePath)
  } catch (error) {
    throw new AppException({
      code: SystemPathErrorCodes.openFailed,
      msg: systemPathErrorMessages[SystemPathErrorCodes.openFailed],
      cause: error
    })
  }
  if (failure !== '') throw pathError(SystemPathErrorCodes.openFailed)
}

export function createSystemPathHandlers(
  openPath: OpenPathWithSystem,
  exceptions: IpcExceptionHandler
): SystemPathHandlers {
  const handle: IpcRequestHandler = createRequestHandler(exceptions)
  return {
    openDirectory: (input, access) =>
      handle(openDirectorySchema, input, access, '目录已交给系统打开', async (request) => {
        await openDirectory(request.path, openPath)
        return null
      })
  }
}

function pathError(code: SystemPathErrorCode): AppException {
  return new AppException({ code, msg: systemPathErrorMessages[code] })
}
