import { z } from 'zod'

export type CheckForUpdateRequest = {
  readonly reason: 'manual' | 'background'
}

export type DownloadUpdateRequest = Record<string, never>

export type InstallUpdateRequest = Record<string, never>

export type ReadUpdateStatusRequest = Record<string, never>

export type UpdatePhase =
  'idle' | 'checking' | 'available' | 'downloading' | 'downloaded' | 'installing' | 'failed'

export type UpdateFailureKind =
  'unsupported' | 'source-unavailable' | 'download-failed' | 'install-failed' | 'invalid-state'

export type ReleaseSummary = {
  readonly version: string
  readonly releaseName?: string
  readonly releaseNotes?: string
  readonly releasedAt?: string
}

export type UpdateProgress = {
  readonly percent: number
  readonly transferred: number
  readonly total: number
  readonly bytesPerSecond: number
}

export type UpdateFailure = {
  readonly kind: UpdateFailureKind
  readonly message: string
}

export type UpdateStatus = {
  readonly phase: UpdatePhase
  readonly currentVersion: string
  readonly supported: boolean
  readonly release?: ReleaseSummary
  readonly progress?: UpdateProgress
  readonly failure?: UpdateFailure
}

export type UpdateCheck = {
  readonly phase: 'available' | 'idle'
  readonly currentVersion: string
  readonly release?: ReleaseSummary
}

const appVersionSchema = z.string().regex(/^\d+\.\d+\.\d+$/u)
const releaseSummarySchema = z.strictObject({
  version: appVersionSchema,
  releaseName: z.string().max(500).optional(),
  releaseNotes: z.string().max(1_000_000).optional(),
  releasedAt: z.string().max(100).optional()
})
const updatePhaseSchema = z.enum([
  'idle',
  'checking',
  'available',
  'downloading',
  'downloaded',
  'installing',
  'failed'
])
const updateFailureSchema = z.strictObject({
  kind: z.enum([
    'unsupported',
    'source-unavailable',
    'download-failed',
    'install-failed',
    'invalid-state'
  ]),
  message: z.string().min(1).max(200)
})
const updateProgressSchema = z.strictObject({
  percent: z.number().int().min(0).max(100),
  transferred: z.number().finite().nonnegative().max(2_000_000_000_000),
  total: z.number().finite().nonnegative().max(2_000_000_000_000),
  bytesPerSecond: z.number().finite().nonnegative().max(2_000_000_000_000)
})
export const updateStatusSchema = z
  .strictObject({
    phase: updatePhaseSchema,
    currentVersion: appVersionSchema,
    supported: z.boolean(),
    release: releaseSummarySchema.optional(),
    progress: updateProgressSchema.optional(),
    failure: updateFailureSchema.optional()
  })
  .superRefine((status, context) => {
    if (status.phase === 'available' && status.release === undefined) {
      context.addIssue({ code: 'custom', message: '可更新状态缺少版本信息', path: ['release'] })
    }
    if (
      (status.phase === 'downloading' || status.phase === 'downloaded') &&
      (status.release === undefined || status.progress === undefined)
    ) {
      context.addIssue({ code: 'custom', message: '下载状态缺少版本或进度', path: ['progress'] })
    }
    if (status.phase === 'installing' && status.release === undefined) {
      context.addIssue({ code: 'custom', message: '安装状态缺少版本信息', path: ['release'] })
    }
    if (status.phase === 'failed' && status.failure === undefined) {
      context.addIssue({ code: 'custom', message: '失败状态缺少失败信息', path: ['failure'] })
    }
  })
export const updateCheckSchema = z.discriminatedUnion('phase', [
  z.strictObject({
    phase: z.literal('available'),
    currentVersion: appVersionSchema,
    release: releaseSummarySchema
  }),
  z.strictObject({
    phase: z.literal('idle'),
    currentVersion: appVersionSchema
  })
])

export function parseUpdateStatusEvent(value: unknown): UpdateStatus | null {
  const parsed = updateStatusSchema.safeParse(value)
  return parsed.success ? parsed.data : null
}
