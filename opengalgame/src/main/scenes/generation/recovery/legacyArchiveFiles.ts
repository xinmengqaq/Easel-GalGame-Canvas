import { randomUUID } from 'node:crypto'
import type { Stats } from 'node:fs'
import {
  copyFile,
  lstat,
  mkdir,
  open,
  readFile,
  realpath,
  rename,
  rm,
  stat
} from 'node:fs/promises'
import { basename, dirname, join, relative, resolve, sep } from 'node:path'
import { AppException } from '@common/errors/AppException'
import { ErrorCodes } from '@common/errors/ErrorCodes'
import { mapStorageFailure } from '@main/storage/jsonDocument'
import {
  EXECUTION_ARCHIVE_MANIFEST_FILE,
  EXECUTION_ARCHIVE_SOURCE_FILE,
  archiveFailure,
  assertProjectSegment,
  executionRecordRelativePath,
  isInside,
  serializeJsonDocument,
  sha256Hex,
  type ExecutionArchiveManifest,
  type ExecutionRecordArchiveResult,
  type ReadExecutionRecordArchiveExpectation,
  type WriteExecutionRecordArchiveInput
} from './legacyArchiveFormat'
import {
  buildManifest,
  validateExecutionArchiveManifest,
  validateExecutionArchiveSource
} from './legacyArchive'
import { isUnfinishedLegacyOperationState } from './legacyDocument'
const failure = { code: ErrorCodes.internalError, msg: '场景生成执行记录读写失败' }

async function lstatIfExists(path: string): Promise<Stats | null> {
  try {
    return await lstat(path)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw mapStorageFailure(error, failure)
  }
}

async function assertNoSymlinkComponents(
  root: string,
  target: string,
  label: string
): Promise<void> {
  if (!isInside(root, target)) throw archiveFailure(`${label}越出状态根`)
  const rel = relative(root, target)
  if (rel === '') return
  let current = root
  for (const part of rel.split(sep)) {
    current = join(current, part)
    const stats = await lstatIfExists(current)
    if (stats === null) return
    if (stats.isSymbolicLink()) throw archiveFailure(`${label}包含符号链接，拒绝执行`)
  }
}

async function readRegularFile(path: string, label: string): Promise<Buffer> {
  const stats = await lstatIfExists(path)
  if (stats === null) throw archiveFailure(`${label}不存在`)
  if (stats.isSymbolicLink() || !stats.isFile()) throw archiveFailure(`${label}不是普通文件`)
  try {
    return await readFile(path)
  } catch (error) {
    throw mapStorageFailure(error, failure)
  }
}

async function readArchiveFiles(
  directory: string,
  expectation: ReadExecutionRecordArchiveExpectation,
  requireDirectoryName: boolean
): Promise<{ manifest: ExecutionArchiveManifest; sourceBytes: Buffer }> {
  const stats = await lstatIfExists(directory)
  if (stats === null) throw archiveFailure('执行记录归档目录不存在')
  if (stats.isSymbolicLink() || !stats.isDirectory())
    throw archiveFailure('执行记录归档目录不是普通目录')
  const sourceBytes = await readRegularFile(
    join(directory, EXECUTION_ARCHIVE_SOURCE_FILE),
    '归档源文件'
  )
  const manifestBytes = await readRegularFile(
    join(directory, EXECUTION_ARCHIVE_MANIFEST_FILE),
    '归档 manifest'
  )
  let value: unknown
  try {
    value = JSON.parse(manifestBytes.toString('utf8'))
  } catch (error) {
    throw archiveFailure('归档 manifest 不是合法 JSON', error)
  }
  const manifest = validateExecutionArchiveManifest(value, expectation)
  if (requireDirectoryName && basename(directory) !== manifest.source.sha256)
    throw archiveFailure('执行记录归档目录名与来源摘要不一致')
  validateExecutionArchiveSource(manifest, sourceBytes)
  return { manifest, sourceBytes }
}

export async function readExecutionRecordArchive(
  directory: string,
  expectation: ReadExecutionRecordArchiveExpectation
): Promise<{ manifest: ExecutionArchiveManifest; sourceBytes: Buffer }> {
  return readArchiveFiles(directory, expectation, true)
}

async function writeExclusiveFile(path: string, bytes: Uint8Array): Promise<void> {
  const handle = await open(path, 'wx')
  try {
    await handle.writeFile(bytes)
    await handle.sync()
  } finally {
    await handle.close()
  }
}

export async function writeBytesAtomically(path: string, bytes: Uint8Array): Promise<void> {
  await mkdir(dirname(path), { recursive: true })
  const temporary = join(dirname(path), `.opengalgame-tmp-${randomUUID()}`)
  try {
    await writeExclusiveFile(temporary, bytes)
    try {
      await rename(temporary, path)
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code
      if (code !== 'EEXIST' && code !== 'EPERM') throw error
      await copyFile(temporary, path)
      await rm(temporary, { force: true })
    }
  } catch (error) {
    await rm(temporary, { force: true }).catch(() => undefined)
    throw mapStorageFailure(error, failure)
  }
}

export async function writeExecutionRecordArchive(
  input: WriteExecutionRecordArchiveInput
): Promise<ExecutionRecordArchiveResult> {
  const projectId = assertProjectSegment(input.projectId)
  const expectedRelative = executionRecordRelativePath(projectId)
  if (input.relativePath !== expectedRelative)
    throw archiveFailure('执行记录归档来源路径与工程不一致')
  if (sha256Hex(input.sourceBytes) !== input.sourceSha256)
    throw archiveFailure('执行记录归档来源摘要与字节不一致')
  if (input.counts.total !== input.counts.current + input.counts.legacy)
    throw archiveFailure('执行记录归档计数不自洽')
  if (input.counts.legacy !== input.legacyRecords.length)
    throw archiveFailure('执行记录归档 legacy 计数与记录不一致')
  const unfinished = input.legacyRecords.filter((record) =>
    isUnfinishedLegacyOperationState(record.state)
  )
  if (unfinished.length > 0)
    throw archiveFailure('未结束的旧记录不能归档升级，请先在旧版完成或取消该操作')

  let stateRoot: string
  try {
    stateRoot = await realpath(input.stateRoot)
  } catch (error) {
    throw mapStorageFailure(error, failure)
  }
  const archiveRoot = join(
    stateRoot,
    'scene-generation',
    'projects',
    projectId,
    'legacy-executions'
  )
  await assertNoSymlinkComponents(stateRoot, archiveRoot, '执行记录归档目录')
  try {
    await mkdir(archiveRoot, { recursive: true })
  } catch (error) {
    throw mapStorageFailure(error, failure)
  }
  await assertNoSymlinkComponents(stateRoot, archiveRoot, '执行记录归档目录')

  const directory = join(archiveRoot, input.sourceSha256)
  const expectation: ReadExecutionRecordArchiveExpectation = {
    projectId,
    relativePath: expectedRelative,
    sourceSha256: input.sourceSha256,
    targetSha256: input.targetSha256,
    stateRoot
  }
  const existing = await lstatIfExists(directory)
  if (existing !== null) {
    if (existing.isSymbolicLink() || !existing.isDirectory())
      throw archiveFailure('执行记录归档路径已被非归档内容占用')
    const archived = await readExecutionRecordArchive(directory, expectation)
    return { directory, manifest: archived.manifest, reused: true }
  }

  const manifest = buildManifest({ ...input, projectId, relativePath: expectedRelative }, stateRoot)
  const validated = validateExecutionArchiveManifest(manifest, expectation)
  validateExecutionArchiveSource(validated, input.sourceBytes)

  const temporary = join(archiveRoot, `.archive-tmp-${randomUUID()}`)
  try {
    await mkdir(temporary)
    await writeExclusiveFile(join(temporary, EXECUTION_ARCHIVE_SOURCE_FILE), input.sourceBytes)
    await writeExclusiveFile(
      join(temporary, EXECUTION_ARCHIVE_MANIFEST_FILE),
      serializeJsonDocument(validated)
    )
    const temporaryCheck = await readArchiveFiles(temporary, expectation, false)
    if (temporaryCheck.manifest.source.sha256 !== input.sourceSha256)
      throw archiveFailure('执行记录归档临时文件校验失败')
    await rename(temporary, directory)
  } catch (error) {
    await rm(temporary, { recursive: true, force: true }).catch(() => undefined)
    const raced = await lstatIfExists(directory).catch(() => null)
    if (raced !== null && raced.isDirectory() && !raced.isSymbolicLink()) {
      const archived = await readExecutionRecordArchive(directory, expectation)
      return { directory, manifest: archived.manifest, reused: true }
    }
    if (error instanceof AppException) throw error
    throw mapStorageFailure(error, failure)
  }

  return { directory, manifest: validated, reused: false }
}

export async function restoreExecutionRecordSource(input: {
  readonly stateRoot: string
  readonly projectId: string
  readonly relativePath: string
  readonly archiveDirectory: string
  readonly writtenTargetSha256: string
}): Promise<boolean> {
  const projectId = assertProjectSegment(input.projectId)
  const relativePath = executionRecordRelativePath(projectId)
  if (input.relativePath !== relativePath) throw archiveFailure('执行记录恢复路径与工程不一致')
  let stateRoot: string
  try {
    stateRoot = await realpath(input.stateRoot)
  } catch (error) {
    throw mapStorageFailure(error, failure)
  }
  if (!isInside(stateRoot, input.archiveDirectory))
    throw archiveFailure('执行记录归档目录越出状态根')
  await assertNoSymlinkComponents(stateRoot, input.archiveDirectory, '执行记录归档目录')
  const archived = await readExecutionRecordArchive(input.archiveDirectory, {
    projectId,
    relativePath,
    sourceSha256: basename(input.archiveDirectory)
  })
  const target = resolve(stateRoot, ...relativePath.split('/'))
  await assertNoSymlinkComponents(stateRoot, target, '执行记录文件')
  let current: Buffer
  try {
    current = await readFile(target)
  } catch (error) {
    throw mapStorageFailure(error, failure)
  }
  if (sha256Hex(current) !== input.writtenTargetSha256) return false
  await writeBytesAtomically(target, archived.sourceBytes)
  let restored: Buffer
  try {
    restored = await readFile(target)
  } catch (error) {
    throw mapStorageFailure(error, failure)
  }
  if (sha256Hex(restored) !== archived.manifest.source.sha256)
    throw archiveFailure('执行记录恢复后摘要不一致')
  return true
}

export async function readExecutionRecordDocumentBytes(path: string): Promise<Buffer | null> {
  try {
    return await readFile(path)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw mapStorageFailure(error, failure)
  }
}

export async function executionRecordDocumentModifiedAt(path: string): Promise<string> {
  try {
    return (await stat(path)).mtime.toISOString()
  } catch (error) {
    throw mapStorageFailure(error, failure)
  }
}
