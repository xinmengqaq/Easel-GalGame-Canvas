import { lstat } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'

import { OPERATION_ID_PATTERN } from '@shared/operationId'
import { AppException } from '@common/errors/AppException'
import { ErrorCodes } from '@common/errors/ErrorCodes'
import { ProjectVersioningErrorCodes } from '@common/errors/ProjectVersioningErrorCodes'
import { resolveRepositoryMetadata } from '@infrastructure/git/containedPath'

import type {
  VersionCallerOperationBinding,
  VersionOperationRecord,
  VersionPreparedRecord
} from '../types'

export const retentionSchema = z.strictObject({
  relativePath: z.string().min(1),
  action: z.enum(['add', 'modify', 'delete']),
  retentionRef: z.union([z.string().regex(/^[0-9a-f]{64}$/u), z.null()])
})

export const operationDocumentSchema = z.strictObject({
  formatVersion: z.literal(1),
  projectId: z.string().min(1),
  operationId: z.string().regex(OPERATION_ID_PATTERN),
  sourceModule: z.string().min(1),
  callerOperationId: z.string().regex(OPERATION_ID_PATTERN).optional(),
  targets: z.array(z.strictObject({ kind: z.string().min(1), id: z.string().min(1) })),
  changePaths: z.array(z.string().min(1)),
  watchedPaths: z.array(z.string().min(1)),
  baselineRef: z.string().min(1),
  revisionRef: z.string().min(1),
  commitIntent: z.union([
    z.strictObject({
      contentFingerprint: z.string().regex(/^[^\s]{1,256}$/u),
      historyId: z.string().regex(OPERATION_ID_PATTERN),
      saveMode: z.enum(['manual', 'system']),
      contentSource: z.enum(['operation', 'ai']),
      title: z.string().min(1),
      summary: z.string().min(1),
      retentions: z.array(retentionSchema)
    }),
    z.null()
  ])
})

export const callerLinkSchema = z.strictObject({
  formatVersion: z.literal(1),
  projectId: z.string().min(1),
  sourceModule: z.string().min(1),
  callerOperationId: z.string().regex(OPERATION_ID_PATTERN),
  operationId: z.string().regex(OPERATION_ID_PATTERN),
  targets: z.array(z.strictObject({ kind: z.string().min(1), id: z.string().min(1) })),
  changePaths: z.array(z.string().min(1)),
  watchedPaths: z.array(z.string().min(1)),
  state: z.enum(['pending', 'notStarted', 'committed', 'notCommitted']).optional()
})

export type CallerLinkDocument = z.infer<typeof callerLinkSchema>

export type OperationDocument = z.infer<typeof operationDocumentSchema>

export const OPERATION_DIRECTORY = ['opengalgame', 'version-operations']
export const CALLER_DIRECTORY = ['opengalgame', 'version-caller-links']

export function toRecord(document: OperationDocument): VersionOperationRecord {
  return {
    projectId: document.projectId,
    operationId: document.operationId,
    sourceModule: document.sourceModule,
    ...(document.callerOperationId === undefined
      ? {}
      : { callerOperationId: document.callerOperationId }),
    targets: document.targets,
    changePaths: document.changePaths,
    watchedPaths: document.watchedPaths,
    baselineRef: document.baselineRef,
    revisionRef: document.revisionRef,
    commitIntent: document.commitIntent
  }
}

export function samePrepared(
  existing: VersionOperationRecord,
  record: VersionPreparedRecord
): boolean {
  return (
    existing.projectId === record.projectId &&
    existing.operationId === record.operationId &&
    existing.sourceModule === record.sourceModule &&
    existing.baselineRef === record.baselineRef &&
    existing.revisionRef === record.revisionRef &&
    sameTexts(existing.changePaths, record.changePaths) &&
    sameTexts(existing.watchedPaths, record.watchedPaths) &&
    existing.targets.length === record.targets.length &&
    existing.targets.every(
      (target, index) =>
        target.kind === record.targets[index]?.kind && target.id === record.targets[index]?.id
    )
  )
}

export function sameTexts(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((value, index) => value === right[index])
}

export function conflictingOperation(): AppException {
  return new AppException({
    code: ErrorCodes.operationConflict,
    msg: '同一操作标识对应的请求内容不一致'
  })
}

export function unreadableRecord(): AppException {
  return new AppException({
    code: ProjectVersioningErrorCodes.gitQueryFailed,
    msg: '版本记录无法读取'
  })
}

export function projectLocationMissing(error: unknown): boolean {
  if (!(error instanceof AppException)) return false
  if (error.code !== ProjectVersioningErrorCodes.gitUnavailable) return false
  const code = (error.cause as NodeJS.ErrnoException | undefined)?.code
  return code === 'ENOENT' || code === 'ENOTDIR'
}

export async function repositoryMetadataReadable(projectRoot: string): Promise<boolean> {
  let stats
  try {
    stats = await lstat(join(projectRoot, '.git'))
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    if (code === 'ENOENT') return false
    throw error
  }
  if (stats.isSymbolicLink() || !stats.isDirectory()) return false
  await resolveRepositoryMetadata(projectRoot, [])
  return true
}

export function safeModule(sourceModule: string): string {
  if (!OPERATION_ID_PATTERN.test(sourceModule)) throw unreadableRecord()
  return sourceModule
}

export function sameScope(
  existing: {
    targets: readonly { kind: string; id: string }[]
    changePaths: readonly string[]
    watchedPaths: readonly string[]
  },
  binding: VersionCallerOperationBinding
): boolean {
  return (
    sameTexts(existing.changePaths, binding.changePaths) &&
    sameTexts(existing.watchedPaths, binding.watchedPaths) &&
    existing.targets.length === binding.targets.length &&
    existing.targets.every(
      (target, index) =>
        target.kind === binding.targets[index]?.kind && target.id === binding.targets[index]?.id
    )
  )
}
