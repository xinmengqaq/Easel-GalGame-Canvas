import { randomUUID } from 'node:crypto'
import { lstat, mkdir, open, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'

import { digestBytes } from '@main/project-files/projectFileStorage'

import {
  assertCanvasMigrationManifest,
  createCanvasMigrationManifest,
  type CanvasMigrationManifest
} from './canvasArrangementBackupManifest'
import type {
  CanvasMigrationDefaultedField,
  CanvasMigrationNormalizedField
} from './canvasArrangementMigrationPlan'
import type { CanvasMigrationTrigger } from './canvasArrangementMigrationOutcomes'
import { isPathInside, pathKey, resolveInsideRealRoot } from './canvasMigrationPaths'

export type CanvasArrangementMigrationReport = {
  formatVersion: 1
  kind: 'canvas-arrangement-migration-report'
  batchId: string
  toolVersion: string
  createdAt: string
  trigger: CanvasMigrationTrigger
  projectId: string
  sceneId: string
  canvasId: string
  sourceVersion: 3 | 4
  targetVersion: 5
  sourceSha256: string
  writtenSha256: string
  preserved: string[]
  defaulted: CanvasMigrationDefaultedField[]
  normalized: CanvasMigrationNormalizedField[]
  unsupported: string[]
}

export type SourceRead = {
  absolutePath: string
  bytes: Buffer
  digest: string
  modifiedAt: string
}

export async function ensureBatch(input: {
  backupRoot: string
  batchDir: string
  batchId: string
  backupPath: string
  projectDirectory: string
  originalPath: string
  relativePath: string
  source: SourceRead
  createdAt: string
}): Promise<CanvasMigrationManifest> {
  if (await pathExists(input.batchDir)) {
    return reuseBatch(input)
  }
  await mkdir(input.backupRoot, { recursive: true })
  const staging = join(input.backupRoot, `.staging-${input.batchId}-${randomUUID()}`)
  await mkdir(staging, { recursive: true })
  let stagingReal: string
  try {
    stagingReal = await realpath(staging)
    if (!isPathInside(input.backupRoot, stagingReal)) {
      throw new Error('暂存目录经链接越出备份根')
    }
  } catch (error) {
    await rm(staging, { recursive: true, force: true }).catch(() => undefined)
    throw error
  }
  try {
    const stagingBackup = await resolveInsideRealRoot(stagingReal, input.backupPath)
    await mkdir(dirname(stagingBackup), { recursive: true })
    await writeFile(stagingBackup, input.source.bytes, { flag: 'wx', flush: true })
    if (digestBytes(await readFile(stagingBackup)) !== input.source.digest) {
      throw new Error('备份摘要校验失败')
    }
    const manifest = createCanvasMigrationManifest({
      batchId: input.batchId,
      batchRoot: input.batchDir,
      projectRoot: input.projectDirectory,
      originalPath: input.originalPath,
      relativePath: input.relativePath,
      sizeBytes: input.source.bytes.byteLength,
      sha256: input.source.digest,
      modifiedAt: input.source.modifiedAt,
      backedUpAt: input.createdAt,
      createdAt: input.createdAt
    })
    await writeFile(join(stagingReal, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`, {
      flag: 'wx',
      flush: true
    })
    await rename(stagingReal, input.batchDir)
    return manifest
  } catch (error) {
    await rm(staging, { recursive: true, force: true }).catch(() => undefined)
    await rm(stagingReal, { recursive: true, force: true }).catch(() => undefined)
    if (await pathExists(input.batchDir)) return reuseBatch(input)
    throw error
  }
}

export async function writeReport(
  reportPath: string,
  report: CanvasArrangementMigrationReport
): Promise<void> {
  const temporary = join(dirname(reportPath), `.opengalgame-tmp-${randomUUID()}`)
  try {
    await writeFile(temporary, `${JSON.stringify(report, null, 2)}\n`, {
      flag: 'wx',
      flush: true
    })
    await rename(temporary, reportPath)
  } catch (error) {
    await rm(temporary, { force: true }).catch(() => undefined)
    throw error
  }
}

export async function pathExists(path: string): Promise<boolean> {
  try {
    await lstat(path)
    return true
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false
    throw error
  }
}

export async function writeBytesAtomically(target: string, bytes: Uint8Array): Promise<void> {
  const temporary = join(dirname(target), `.opengalgame-tmp-${randomUUID()}`)
  const handle = await open(temporary, 'wx')
  try {
    try {
      await handle.writeFile(bytes)
      await handle.sync()
    } finally {
      await handle.close()
    }
    await rename(temporary, target)
  } catch (error) {
    await rm(temporary, { force: true }).catch(() => undefined)
    throw error
  }
}

async function reuseBatch(input: {
  batchDir: string
  batchId: string
  backupPath: string
  originalPath: string
  source: SourceRead
}): Promise<CanvasMigrationManifest> {
  const manifestPath = await resolveInsideRealRoot(input.batchDir, 'manifest.json')
  const raw = JSON.parse(await readFile(manifestPath, 'utf8'))
  const manifest = assertCanvasMigrationManifest(raw)
  if (manifest.batchId !== input.batchId) throw new Error('批次标识与目录不一致')
  if (pathKey(resolve(manifest.backupRoot)) !== pathKey(resolve(input.batchDir))) {
    throw new Error('批次备份根与 manifest 不一致')
  }
  const entry = manifest.entries.find(
    (item) => pathKey(resolve(item.originalPath)) === pathKey(resolve(input.originalPath))
  )
  if (
    entry === undefined ||
    entry.backupPath !== input.backupPath ||
    entry.sizeBytes !== input.source.bytes.byteLength ||
    entry.sha256 !== input.source.digest
  ) {
    throw new Error('同批次备份条目与当前来源不一致，拒绝覆盖')
  }
  const bytes = await readFile(await resolveInsideRealRoot(input.batchDir, input.backupPath))
  if (digestBytes(bytes) !== input.source.digest) {
    throw new Error('同批次备份字节与 manifest 不一致，拒绝覆盖')
  }
  return manifest
}
