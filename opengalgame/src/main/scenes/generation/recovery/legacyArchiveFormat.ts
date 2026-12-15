import { createHash } from 'node:crypto'
import { isAbsolute, relative, resolve, sep } from 'node:path'
import { AppException } from '@common/errors/AppException'
import { ErrorCodes } from '@common/errors/ErrorCodes'
import {
  legacyOperationFactSchema,
  LEGACY_EXECUTION_RECORD_REASONS,
  type LegacyExecutionRecordReason
} from './legacyDocument'
const failure = { code: ErrorCodes.internalError, msg: '场景生成执行记录读写失败' }
const SHA256_PATTERN = /^[0-9a-f]{64}$/
const PROJECT_SEGMENT = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/
const RESERVED_PROJECTS = new Set(['con', 'prn', 'aux', 'nul', 'com1', 'com2', 'lpt1', 'lpt2'])
const POLLUTED_PROJECTS = new Set(['__proto__', 'constructor', 'prototype'])
export const BATCH_ID_PATTERN = /^[A-Za-z0-9._-]{1,128}$/
export const EXECUTION_RELATIVE_PATTERN =
  /^scene-generation\/projects\/([A-Za-z0-9][A-Za-z0-9_-]{0,127})\/executions\.json$/
const LEGACY_RECORD_KEYS = [
  'projectId',
  'sceneId',
  'operationId',
  'threadId',
  'branchId',
  'fingerprint',
  'state',
  'hasCreatedAt',
  'hasUpdatedAt',
  'hasTimeline',
  'rawSha256',
  'reason'
] as const
export const LEGACY_IDENTITY_KEYS = [
  'projectId',
  'sceneId',
  'operationId',
  'threadId',
  'branchId',
  'fingerprint',
  'state'
] as const

export const EXECUTION_ARCHIVE_FORMAT_VERSION = 1
export const EXECUTION_ARCHIVE_KIND = 'execution-record-legacy-archive'
export const EXECUTION_ARCHIVE_TOOL_VERSION = '1'
export const EXECUTION_ARCHIVE_SOURCE_FILE = 'source.json'
export const EXECUTION_ARCHIVE_MANIFEST_FILE = 'manifest.json'
export const EXECUTION_ARCHIVE_READ_RESPONSIBILITY = 'migration-and-restore-tools-only'

export interface ExecutionArchiveLegacyRecord {
  readonly projectId: string
  readonly sceneId: string
  readonly operationId: string
  readonly threadId: string
  readonly branchId: string
  readonly fingerprint: string
  readonly state: string
  readonly hasCreatedAt: boolean
  readonly hasUpdatedAt: boolean
  readonly hasTimeline: boolean
  readonly rawSha256: string
  readonly reason: LegacyExecutionRecordReason
}

export interface ExecutionArchiveManifest {
  readonly formatVersion: number
  readonly kind: string
  readonly toolVersion: string
  readonly batchId: string
  readonly createdAt: string
  readonly reason: 'pre-migration-backup'
  readonly source: {
    readonly projectId: string
    readonly relativePath: string
    readonly envelopeVersion: number
    readonly sizeBytes: number
    readonly sha256: string
    readonly modifiedAt: string
  }
  readonly target: {
    readonly envelopeVersion: number
    readonly sha256: string
  }
  readonly counts: {
    readonly total: number
    readonly current: number
    readonly legacy: number
  }
  readonly legacyRecords: readonly ExecutionArchiveLegacyRecord[]
  readonly coverage: {
    readonly stateRoot: string
    readonly visitedProjects: readonly string[]
    readonly unvisitedProjects: {
      readonly known: boolean
      readonly count: number | null
      readonly note: string
    }
  }
  readonly readResponsibility: string
  readonly productDataSource: boolean
}

export interface WriteExecutionRecordArchiveInput {
  readonly stateRoot: string
  readonly projectId: string
  readonly relativePath: string
  readonly sourceBytes: Buffer
  readonly sourceSha256: string
  readonly envelopeVersion: number
  readonly modifiedAt: string
  readonly targetSha256: string
  readonly counts: ExecutionArchiveManifest['counts']
  readonly legacyRecords: readonly ExecutionArchiveLegacyRecord[]
}

export interface ExecutionRecordArchiveResult {
  readonly directory: string
  readonly manifest: ExecutionArchiveManifest
  readonly reused: boolean
}

export interface ReadExecutionRecordArchiveExpectation {
  readonly projectId: string
  readonly relativePath: string
  readonly sourceSha256: string
  readonly targetSha256?: string
  readonly stateRoot?: string
}

export function archiveFailure(message: string, cause?: unknown): AppException {
  return new AppException({ ...failure, msg: message, cause })
}

export function sha256Hex(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex')
}

export function serializeJsonDocument(value: unknown): Buffer {
  return Buffer.from(`${JSON.stringify(value, null, 2)}\n`, 'utf8')
}

export function executionRecordRelativePath(projectId: string): string {
  return `scene-generation/projects/${assertProjectSegment(projectId)}/executions.json`
}

export function assertProjectSegment(projectId: string): string {
  if (
    typeof projectId !== 'string' ||
    !PROJECT_SEGMENT.test(projectId) ||
    projectId === '.' ||
    projectId === '..' ||
    RESERVED_PROJECTS.has(projectId.toLowerCase()) ||
    POLLUTED_PROJECTS.has(projectId)
  )
    throw archiveFailure('执行记录工程标识无效')
  return projectId
}

export function pathKey(value: string): string {
  return process.platform === 'win32' ? value.toLowerCase() : value
}

export function samePath(left: string, right: string): boolean {
  return pathKey(resolve(left)) === pathKey(resolve(right))
}

export function isInside(root: string, candidate: string): boolean {
  const rel = relative(root, candidate)
  if (rel === '') return true
  if (isAbsolute(rel)) return false
  return rel !== '..' && !rel.startsWith(`..${sep}`)
}

export function assertExactKeys(
  value: unknown,
  keys: readonly string[],
  label: string
): Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value))
    throw archiveFailure(`${label}必须是对象`)
  const record = value as Record<string, unknown>
  const actual = Object.keys(record)
  if (actual.length !== keys.length || keys.some((key) => !Object.hasOwn(record, key)))
    throw archiveFailure(`${label}字段不符合执行记录归档格式`)
  return record
}

export function assertIso(value: unknown, label: string): string {
  if (typeof value !== 'string' || Number.isNaN(Date.parse(value)))
    throw archiveFailure(`${label}必须是 ISO-8601 时间`)
  return value
}

export function assertNonNegativeInteger(value: unknown, label: string): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0)
    throw archiveFailure(`${label}必须是非负整数`)
  return value
}

export function assertSha256(value: unknown, label: string): string {
  if (typeof value !== 'string' || !SHA256_PATTERN.test(value))
    throw archiveFailure(`${label}必须是 64 位小写十六进制摘要`)
  return value
}

export function assertText(value: unknown, label: string): string {
  if (typeof value !== 'string' || value.length === 0)
    throw archiveFailure(`${label}必须是非空字符串`)
  return value
}

export function assertLegacyReason(value: unknown): LegacyExecutionRecordReason {
  if (
    typeof value !== 'string' ||
    !(LEGACY_EXECUTION_RECORD_REASONS as readonly string[]).includes(value)
  )
    throw archiveFailure('归档记录原因不在约定枚举内')
  return value as LegacyExecutionRecordReason
}

export function assertLegacyRecord(
  value: unknown,
  manifestSource: ExecutionArchiveManifest['source']
): ExecutionArchiveLegacyRecord {
  const record = assertExactKeys(value, LEGACY_RECORD_KEYS, 'manifest.legacyRecords[]')
  const fact = legacyOperationFactSchema.safeParse({
    projectId: record.projectId,
    sceneId: record.sceneId,
    operationId: record.operationId,
    threadId: record.threadId,
    branchId: record.branchId,
    fingerprint: record.fingerprint,
    state: record.state
  })
  if (!fact.success || fact.data.projectId !== manifestSource.projectId)
    throw archiveFailure('归档记录身份与工程不一致')
  for (const key of ['hasCreatedAt', 'hasUpdatedAt', 'hasTimeline'] as const) {
    if (typeof record[key] !== 'boolean') throw archiveFailure('归档记录时间事实必须是布尔值')
  }
  const hasCreatedAt = record.hasCreatedAt as boolean
  const hasUpdatedAt = record.hasUpdatedAt as boolean
  const hasTimeline = record.hasTimeline as boolean
  const rawSha256 = assertSha256(record.rawSha256, 'manifest.legacyRecords[].rawSha256')
  const reason = assertLegacyReason(record.reason)
  const expectedReason =
    hasCreatedAt || hasUpdatedAt || hasTimeline
      ? 'current-schema-incomplete'
      : 'missing-record-time'
  if (reason !== expectedReason) throw archiveFailure('归档记录原因与已有时间事实不一致')
  return {
    ...fact.data,
    hasCreatedAt,
    hasUpdatedAt,
    hasTimeline,
    rawSha256,
    reason
  }
}
