import { z } from 'zod'

import { ErrorCodes } from '@common/errors/ErrorCodes'
import {
  updateCheckSchema,
  updateStatusSchema,
  type UpdateCheck,
  type UpdateStatus
} from '@shared/app-update'
import type { AjaxResult } from '@shared/result'

import { failureResultSchema } from './FailureResultSchema'

const boundedFailureResultSchema = failureResultSchema.extend({ msg: z.string().max(200) })

export function parseUpdateStatusResult(value: unknown): AjaxResult<UpdateStatus> | null {
  const parsed = z
    .union([
      z.strictObject({
        code: z.literal(ErrorCodes.success),
        msg: z.string().max(200),
        data: updateStatusSchema
      }),
      boundedFailureResultSchema
    ])
    .safeParse(value)
  return parsed.success ? parsed.data : null
}

export function parseUpdateCheckResult(value: unknown): AjaxResult<UpdateCheck> | null {
  const parsed = z
    .union([
      z.strictObject({
        code: z.literal(ErrorCodes.success),
        msg: z.string().max(200),
        data: updateCheckSchema
      }),
      boundedFailureResultSchema
    ])
    .safeParse(value)
  return parsed.success ? parsed.data : null
}

export function parseInstallUpdateResult(value: unknown): AjaxResult<null> | null {
  const parsed = z
    .union([
      z.strictObject({
        code: z.literal(ErrorCodes.success),
        msg: z.string().max(200),
        data: z.null()
      }),
      boundedFailureResultSchema
    ])
    .safeParse(value)
  return parsed.success ? parsed.data : null
}
