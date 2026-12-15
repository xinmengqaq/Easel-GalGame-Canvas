import { randomUUID } from 'node:crypto'
import path from 'node:path'

import { SceneExportErrorCodes, foreignFilesError, sceneExportException } from '../errors'
import type { SavedSceneExportSource } from '../source'
import { exportFs } from './exportFs'
import {
  expectedProductPaths,
  hasEntriesOutside,
  inspectExistingExport,
  writeExportMarker,
  type SourceAssetDigest
} from './manifest'

const { lstat, rename, rm, stat } = exportFs.promises

/** 替换本场景旧产物时的备份前缀；只用于本场景已归属目录。 */
export const EXPORT_BACKUP_PREFIX = '.scene-export-replaced-'

/**
 * 校验 staging 产物并发布到 `<父目录>/<scene-目录名>`。
 * 调用方必须先通过目的地授权与真实路径复核；本函数只在给定父目录内操作。
 * 同身份且完整时复用；同身份不完整或摘要已变化时用备份目录原子替换；无归属同名目录失败。
 * 并发发布者抢到有效产物时返回复用，并清理本次替换产生的备份。
 * @returns 发布或复用结果，供调用方继续核对最终产物。
 */
export async function publishWindowsExport(
  stagingDirectory: string,
  destinationParent: string,
  directoryName: string,
  source: SavedSceneExportSource,
  sourceAssets: readonly SourceAssetDigest[] = [],
  renameFile: (from: string, to: string) => Promise<void> = rename
): Promise<'published' | 'reused'> {
  const finalDirectory = path.join(destinationParent, directoryName)
  const staged = await inspectStagedExport(stagingDirectory)
  if (!staged) throw new Error('staged export incomplete')
  if (source.referencedAssets.length > 0 && sourceAssets.length === 0) {
    throw new Error('source asset digests missing')
  }
  const files = await writeExportMarker(stagingDirectory, source, directoryName, sourceAssets)
  const expected = expectedProductPaths(files)
  let backup: string | null = null
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const existing = await inspectExistingExport(
      finalDirectory,
      source,
      directoryName,
      sourceAssets,
      expected
    )
    if (existing === 'valid') {
      await discardBackup(backup, expected)
      return 'reused'
    }
    if (existing === 'foreign') throw foreignFilesError()
    if (existing === 'conflict') {
      throw sceneExportException(SceneExportErrorCodes.destinationConflict)
    }
    if (existing === 'absent') break
    backup = path.join(destinationParent, `${EXPORT_BACKUP_PREFIX}${randomUUID()}`)
    try {
      await renameFile(finalDirectory, backup)
      break
    } catch (error) {
      await discardBackup(backup, expected)
      backup = null
      const raced = await inspectExistingExport(
        finalDirectory,
        source,
        directoryName,
        sourceAssets,
        expected
      )
      if (raced === 'valid') return 'reused'
      if (raced === 'foreign') throw foreignFilesError()
      if (raced === 'conflict') {
        throw sceneExportException(SceneExportErrorCodes.destinationConflict)
      }
      if (attempt === 2) throw error
    }
  }
  try {
    await renameFile(stagingDirectory, finalDirectory)
  } catch (error) {
    const raced = await inspectExistingExport(
      finalDirectory,
      source,
      directoryName,
      sourceAssets,
      expected
    )
    if (raced === 'valid') {
      await discardBackup(backup, expected)
      return 'reused'
    }
    if (backup !== null) {
      const restored = await renameFile(backup, finalDirectory).then(
        () => true,
        () => false
      )
      if (restored) backup = null
      else await discardBackup(backup, expected)
    }
    throw error
  }
  await discardBackup(backup, expected)
  return 'published'
}

async function discardBackup(backup: string | null, expected: ReadonlySet<string>): Promise<void> {
  if (backup === null) return
  try {
    const info = await lstat(backup)
    if (!info.isDirectory() || info.isSymbolicLink()) return
    if (await hasEntriesOutside(backup, expected)) return
    await rm(backup, { recursive: true, force: true })
  } catch {
    // 备份已不存在或无法确认内容时保留，不冒险删除。
  }
}

async function inspectStagedExport(stagingDirectory: string): Promise<boolean> {
  try {
    const info = await lstat(stagingDirectory)
    if (!info.isDirectory() || info.isSymbolicLink()) return false
    const executable = await stat(path.join(stagingDirectory, 'WebGAL.exe'))
    const asar = await stat(path.join(stagingDirectory, 'resources', 'app.asar'))
    return executable.isFile() && executable.size > 0 && asar.isFile() && asar.size > 0
  } catch {
    return false
  }
}

export type DirectoryIdentity = {
  readonly dev: number
  readonly ino: number
}

export async function directoryIdentity(directory: string): Promise<DirectoryIdentity> {
  const info = await lstat(directory)
  return { dev: info.dev, ino: info.ino }
}

export function sameDirectoryIdentity(
  first: DirectoryIdentity,
  second: DirectoryIdentity
): boolean {
  return first.dev === second.dev && first.ino === second.ino
}

/**
 * 只清理本次在授权父目录内创建的 staging。父目录或 staging 已不是原目录时跳过，
 * 避免在路径被替换后删除错误位置。
 */
export async function cleanupStaging(
  stagingDirectory: string,
  expectedParent: string,
  parentIdentity: DirectoryIdentity,
  stagingIdentity: DirectoryIdentity
): Promise<void> {
  try {
    const parent = await lstat(expectedParent)
    if (
      !parent.isDirectory() ||
      parent.isSymbolicLink() ||
      !sameDirectoryIdentity(parent, parentIdentity)
    ) {
      return
    }
    const staging = await lstat(stagingDirectory)
    if (
      !staging.isDirectory() ||
      staging.isSymbolicLink() ||
      !sameDirectoryIdentity(staging, stagingIdentity)
    ) {
      return
    }
    await rm(stagingDirectory, { recursive: true, force: true })
  } catch {
    // 父目录或 staging 缺失/变化时宁可不清理，也不删除错误位置。
  }
}
