import { randomUUID } from 'node:crypto'
import { isAbsolute } from 'node:path'
import {
  SCENE_GENERATION_EXECUTION_DOCUMENT_VERSION,
  executionDocumentSchema
} from '../run/executionDocument'
import {
  legacyExecutionRecordReason,
  legacyExecutionRecordTimeFacts,
  legacyOperationFactSchema,
  migrateExecutionDocument
} from './legacyDocument'
import {
  EXECUTION_ARCHIVE_FORMAT_VERSION,
  EXECUTION_ARCHIVE_KIND,
  EXECUTION_ARCHIVE_READ_RESPONSIBILITY,
  EXECUTION_ARCHIVE_TOOL_VERSION,
  BATCH_ID_PATTERN,
  EXECUTION_RELATIVE_PATTERN,
  LEGACY_IDENTITY_KEYS,
  archiveFailure,
  assertExactKeys,
  assertIso,
  assertLegacyRecord,
  assertNonNegativeInteger,
  assertProjectSegment,
  assertSha256,
  assertText,
  samePath,
  sha256Hex,
  type ExecutionArchiveManifest,
  type ReadExecutionRecordArchiveExpectation,
  type WriteExecutionRecordArchiveInput
} from './legacyArchiveFormat'
export function validateExecutionArchiveManifest(
  value: unknown,
  expected?: Partial<ReadExecutionRecordArchiveExpectation>
): ExecutionArchiveManifest {
  const manifest = assertExactKeys(
    value,
    [
      'formatVersion',
      'kind',
      'toolVersion',
      'batchId',
      'createdAt',
      'reason',
      'source',
      'target',
      'counts',
      'legacyRecords',
      'coverage',
      'readResponsibility',
      'productDataSource'
    ],
    'manifest'
  )
  if (manifest.formatVersion !== EXECUTION_ARCHIVE_FORMAT_VERSION)
    throw archiveFailure('执行记录归档版本不受支持')
  if (manifest.kind !== EXECUTION_ARCHIVE_KIND) throw archiveFailure('执行记录归档类型不受支持')
  const toolVersion = assertText(manifest.toolVersion, 'manifest.toolVersion')
  if (typeof manifest.batchId !== 'string' || !BATCH_ID_PATTERN.test(manifest.batchId))
    throw archiveFailure('manifest.batchId 格式非法')
  const createdAt = assertIso(manifest.createdAt, 'manifest.createdAt')
  if (manifest.reason !== 'pre-migration-backup') throw archiveFailure('执行记录归档原因不受支持')

  const source = assertExactKeys(
    manifest.source,
    ['projectId', 'relativePath', 'envelopeVersion', 'sizeBytes', 'sha256', 'modifiedAt'],
    'manifest.source'
  )
  const projectId = assertProjectSegment(assertText(source.projectId, 'manifest.source.projectId'))
  const relativePath = assertText(source.relativePath, 'manifest.source.relativePath')
  const relativeMatch = EXECUTION_RELATIVE_PATTERN.exec(relativePath)
  if (!relativeMatch || relativeMatch[1] !== projectId)
    throw archiveFailure('执行记录归档来源路径与工程不一致')
  if (
    typeof source.envelopeVersion !== 'number' ||
    !Number.isInteger(source.envelopeVersion) ||
    source.envelopeVersion < 1 ||
    source.envelopeVersion > SCENE_GENERATION_EXECUTION_DOCUMENT_VERSION
  )
    throw archiveFailure('执行记录归档来源版本不受支持')
  const sizeBytes = assertNonNegativeInteger(source.sizeBytes, 'manifest.source.sizeBytes')
  const sourceSha256 = assertSha256(source.sha256, 'manifest.source.sha256')
  const modifiedAt = assertIso(source.modifiedAt, 'manifest.source.modifiedAt')

  const target = assertExactKeys(manifest.target, ['envelopeVersion', 'sha256'], 'manifest.target')
  if (target.envelopeVersion !== SCENE_GENERATION_EXECUTION_DOCUMENT_VERSION)
    throw archiveFailure('执行记录归档目标版本必须是当前版本')
  const targetSha256 = assertSha256(target.sha256, 'manifest.target.sha256')

  const counts = assertExactKeys(manifest.counts, ['total', 'current', 'legacy'], 'manifest.counts')
  const total = assertNonNegativeInteger(counts.total, 'manifest.counts.total')
  const current = assertNonNegativeInteger(counts.current, 'manifest.counts.current')
  const legacy = assertNonNegativeInteger(counts.legacy, 'manifest.counts.legacy')
  if (total !== current + legacy) throw archiveFailure('执行记录归档计数不自洽')

  if (!Array.isArray(manifest.legacyRecords))
    throw archiveFailure('manifest.legacyRecords 必须是数组')
  if (manifest.legacyRecords.length !== legacy)
    throw archiveFailure('执行记录归档 legacy 计数与记录不一致')
  const legacyRecords = manifest.legacyRecords.map((item) =>
    assertLegacyRecord(item, {
      projectId,
      relativePath,
      envelopeVersion: source.envelopeVersion as number,
      sizeBytes,
      sha256: sourceSha256,
      modifiedAt
    })
  )
  const operationIds = new Set<string>()
  for (const record of legacyRecords) {
    if (operationIds.has(record.operationId))
      throw archiveFailure('执行记录归档 legacy 操作标识重复')
    operationIds.add(record.operationId)
  }

  const coverage = assertExactKeys(
    manifest.coverage,
    ['stateRoot', 'visitedProjects', 'unvisitedProjects'],
    'manifest.coverage'
  )
  if (typeof coverage.stateRoot !== 'string' || !isAbsolute(coverage.stateRoot))
    throw archiveFailure('manifest.coverage.stateRoot 必须是绝对路径')
  if (!Array.isArray(coverage.visitedProjects) || coverage.visitedProjects.length !== 1)
    throw archiveFailure('manifest.coverage.visitedProjects 必须只登记本次迁移工程')
  if (coverage.visitedProjects[0] !== projectId)
    throw archiveFailure('manifest.coverage.visitedProjects 与工程不一致')
  const unvisited = assertExactKeys(
    coverage.unvisitedProjects,
    ['known', 'count', 'note'],
    'manifest.coverage.unvisitedProjects'
  )
  if (unvisited.known !== false || unvisited.count !== null)
    throw archiveFailure('manifest.coverage.unvisitedProjects 不得声称已知未访问工程')
  const note = assertText(unvisited.note, 'manifest.coverage.unvisitedProjects.note')

  if (manifest.readResponsibility !== EXECUTION_ARCHIVE_READ_RESPONSIBILITY)
    throw archiveFailure('manifest.readResponsibility 必须是工具专用')
  if (manifest.productDataSource !== false)
    throw archiveFailure('manifest.productDataSource 必须为 false')

  if (expected?.projectId !== undefined && expected.projectId !== projectId)
    throw archiveFailure('执行记录归档工程与预期不一致')
  if (expected?.relativePath !== undefined && expected.relativePath !== relativePath)
    throw archiveFailure('执行记录归档来源路径与预期不一致')
  if (expected?.sourceSha256 !== undefined && expected.sourceSha256 !== sourceSha256)
    throw archiveFailure('执行记录归档来源摘要与预期不一致')
  if (expected?.targetSha256 !== undefined && expected.targetSha256 !== targetSha256)
    throw archiveFailure('执行记录归档目标摘要与预期不一致')
  if (expected?.stateRoot !== undefined && !samePath(expected.stateRoot, coverage.stateRoot))
    throw archiveFailure('执行记录归档状态根与预期不一致')

  return {
    formatVersion: EXECUTION_ARCHIVE_FORMAT_VERSION,
    kind: EXECUTION_ARCHIVE_KIND,
    toolVersion,
    batchId: manifest.batchId,
    createdAt,
    reason: 'pre-migration-backup',
    source: {
      projectId,
      relativePath,
      envelopeVersion: source.envelopeVersion as number,
      sizeBytes,
      sha256: sourceSha256,
      modifiedAt
    },
    target: {
      envelopeVersion: SCENE_GENERATION_EXECUTION_DOCUMENT_VERSION,
      sha256: targetSha256
    },
    counts: { total, current, legacy },
    legacyRecords,
    coverage: {
      stateRoot: coverage.stateRoot,
      visitedProjects: [projectId],
      unvisitedProjects: { known: false, count: null, note }
    },
    readResponsibility: EXECUTION_ARCHIVE_READ_RESPONSIBILITY,
    productDataSource: false
  }
}

export function validateExecutionArchiveSource(
  manifest: ExecutionArchiveManifest,
  sourceBytes: Uint8Array
): void {
  if (sourceBytes.byteLength !== manifest.source.sizeBytes)
    throw archiveFailure('执行记录归档源文件大小与 manifest 不一致')
  if (sha256Hex(sourceBytes) !== manifest.source.sha256)
    throw archiveFailure('执行记录归档源文件摘要与 manifest 不一致')

  let value: unknown
  try {
    value = JSON.parse(Buffer.from(sourceBytes).toString('utf8'))
  } catch (error) {
    throw archiveFailure('执行记录归档源文件不是合法 JSON', error)
  }
  if (value === null || typeof value !== 'object' || Array.isArray(value))
    throw archiveFailure('执行记录归档源文件缺少信封')
  const envelope = value as Record<string, unknown>
  if (envelope.version !== manifest.source.envelopeVersion)
    throw archiveFailure('执行记录归档源文件版本与 manifest 不一致')
  const executions = envelope.executions
  if (!Array.isArray(executions) || executions.length !== manifest.counts.total)
    throw archiveFailure('执行记录归档源文件记录数或结构不符合 manifest')

  const expectedLegacy = new Map(
    manifest.legacyRecords.map((record) => [record.operationId, record])
  )
  const seen = new Set<string>()
  let current = 0
  for (const raw of executions) {
    const migrated = migrateExecutionDocument(raw)
    const parsed = executionDocumentSchema.safeParse(migrated)
    if (parsed.success) {
      if (parsed.data.projectId !== manifest.source.projectId)
        throw archiveFailure('执行记录归档源文件含其他工程的当前记录')
      current += 1
      continue
    }
    const fact = legacyOperationFactSchema.safeParse(raw)
    if (!fact.success || fact.data.projectId !== manifest.source.projectId)
      throw archiveFailure('执行记录归档源文件含无法归属的旧记录')
    const record = expectedLegacy.get(fact.data.operationId)
    if (!record) throw archiveFailure('执行记录归档源文件旧记录未登记到 manifest')
    if (seen.has(fact.data.operationId)) throw archiveFailure('执行记录归档源文件旧记录标识重复')
    seen.add(fact.data.operationId)
    for (const key of LEGACY_IDENTITY_KEYS) {
      if (record[key] !== fact.data[key]) throw archiveFailure('归档旧记录身份与源文件不一致')
    }
    const timeFacts = legacyExecutionRecordTimeFacts(raw)
    if (
      record.hasCreatedAt !== timeFacts.hasCreatedAt ||
      record.hasUpdatedAt !== timeFacts.hasUpdatedAt ||
      record.hasTimeline !== timeFacts.hasTimeline
    )
      throw archiveFailure('归档旧记录时间事实与源文件不一致')
    if (sha256Hex(Buffer.from(JSON.stringify(raw), 'utf8')) !== record.rawSha256)
      throw archiveFailure('归档旧记录原始摘要与源文件不一致')
    if (legacyExecutionRecordReason(raw) !== record.reason)
      throw archiveFailure('归档旧记录原因与源文件不一致')
  }
  if (current !== manifest.counts.current || seen.size !== manifest.counts.legacy)
    throw archiveFailure('执行记录归档源文件分类计数与 manifest 不一致')
}

export function buildManifest(
  input: WriteExecutionRecordArchiveInput,
  stateRoot: string
): ExecutionArchiveManifest {
  return {
    formatVersion: EXECUTION_ARCHIVE_FORMAT_VERSION,
    kind: EXECUTION_ARCHIVE_KIND,
    toolVersion: EXECUTION_ARCHIVE_TOOL_VERSION,
    batchId: randomUUID(),
    createdAt: new Date().toISOString(),
    reason: 'pre-migration-backup',
    source: {
      projectId: input.projectId,
      relativePath: input.relativePath,
      envelopeVersion: input.envelopeVersion,
      sizeBytes: input.sourceBytes.byteLength,
      sha256: input.sourceSha256,
      modifiedAt: input.modifiedAt
    },
    target: {
      envelopeVersion: SCENE_GENERATION_EXECUTION_DOCUMENT_VERSION,
      sha256: input.targetSha256
    },
    counts: { ...input.counts },
    legacyRecords: input.legacyRecords.map((record) => ({ ...record })),
    coverage: {
      stateRoot,
      visitedProjects: [input.projectId],
      unvisitedProjects: {
        known: false,
        count: null,
        note: '产品只迁移被读取的工程，未扫描其他工程'
      }
    },
    readResponsibility: EXECUTION_ARCHIVE_READ_RESPONSIBILITY,
    productDataSource: false
  }
}
