import { createHash } from 'node:crypto'
import type { Stats } from 'node:fs'
import path from 'node:path'

import { assertRelativePath, resolveContained } from '@infrastructure/git/containedPath'
import type { SceneExportVersionReference } from '@shared/scene-export'

import type { SavedSceneExportSource } from '../source'
import { sameSceneExportVersion } from '../version'
import { exportFs } from './exportFs'

const { lstat, readFile, readdir, writeFile } = exportFs.promises

/** 产物的归属标记；同名目录只有带匹配标记才允许复用或替换。 */
export const EXPORT_MARKER_FILE = '.scene-export.json'

/** 打包时实际写入产物的素材来源摘要，用来判定正式引用素材是否变化。 */
export type SourceAssetDigest = {
  readonly sourcePath: string
  readonly sha256: string
}

/** 产物根内由本次导出分发的文件；相对路径统一使用 `/` 分隔。 */
export type ExportProductFile = {
  readonly relativePath: string
  readonly bytes: number
  readonly sha256: string
}

interface ExportMarker {
  readonly formatVersion: 3
  readonly projectId: string
  readonly sceneId: string
  readonly contentDigest: string
  readonly versionReference: SceneExportVersionReference
  readonly directoryName: string
  readonly files: readonly ExportProductFile[]
  readonly sourceAssets: readonly SourceAssetDigest[]
}

type ProductEntryKind = 'file' | 'directory' | 'symlink' | 'other'

export type ExistingExportState = 'absent' | 'valid' | 'repairable' | 'foreign' | 'conflict'

/**
 * 既有产物判定：不存在、完整且归属本版本、本场景可修复的不完整产物、含用户文件的
 * 待替换产物，或无归属冲突。
 * 归属只认与本次 project/scene/内容摘要/版本引用一致的标记文件；完整要求标记内的
 * 全部产物文件存在且字节、大小一致，并核对打包时实际使用的素材摘要和当前来源。
 * 产物完整时允许目录里有用户新增文件并直接复用；产物不完整时若存在清单外文件，
 * 返回 foreign 拒绝替换，避免删除用户无关内容。
 */
export async function inspectExistingExport(
  directory: string,
  source: SavedSceneExportSource,
  directoryName: string,
  currentAssets: readonly SourceAssetDigest[],
  baseline?: ReadonlySet<string>
): Promise<ExistingExportState> {
  let info: Stats
  try {
    info = await lstat(directory)
  } catch (error) {
    if (isMissing(error)) return 'absent'
    throw error
  }
  if (!info.isDirectory() || info.isSymbolicLink()) return 'conflict'
  let marker: unknown
  try {
    marker = JSON.parse(await readFile(path.join(directory, EXPORT_MARKER_FILE), 'utf8'))
  } catch {
    return 'conflict'
  }
  if (!markerIdentityMatches(marker, source, directoryName)) return 'conflict'
  const stored = marker as Partial<ExportMarker>
  if (stored.formatVersion !== 3) {
    if (baseline === undefined) return 'repairable'
    const entries = await collectProductEntries(directory)
    return hasExtraEntries(entries, baseline) ? 'foreign' : 'repairable'
  }
  const files = parseExportManifest(stored.files)
  if (files === null) {
    if (baseline === undefined) return 'repairable'
    const entries = await collectProductEntries(directory)
    return hasExtraEntries(entries, baseline) ? 'foreign' : 'repairable'
  }
  const expected = baseline ?? expectedProductPaths(files)
  if (!sourceAssetsMatch(stored.sourceAssets, currentAssets)) {
    const entries = await collectProductEntries(directory)
    return hasExtraEntries(entries, expected) ? 'foreign' : 'repairable'
  }
  const verified = await verifyExportManifest(directory, files)
  if (verified.valid) return 'valid'
  return hasExtraEntries(verified.entries, expected) ? 'foreign' : 'repairable'
}

export async function writeExportMarker(
  directory: string,
  source: SavedSceneExportSource,
  directoryName: string,
  sourceAssets: readonly SourceAssetDigest[]
): Promise<readonly ExportProductFile[]> {
  const files = await buildExportManifest(directory)
  const marker: ExportMarker = {
    formatVersion: 3,
    projectId: source.scene.projectId,
    sceneId: source.scene.sceneId,
    contentDigest: source.contentBasis.digest,
    versionReference: source.versionReference,
    directoryName,
    files,
    sourceAssets: normalizeSourceAssets(sourceAssets)
  }
  await writeFile(
    path.join(directory, EXPORT_MARKER_FILE),
    `${JSON.stringify(marker, null, 2)}\n`,
    'utf8'
  )
  return files
}

function markerIdentityMatches(
  value: unknown,
  source: SavedSceneExportSource,
  directoryName: string
): boolean {
  if (typeof value !== 'object' || value === null) return false
  const marker = value as Record<string, unknown>
  if (marker.formatVersion !== 1 && marker.formatVersion !== 2 && marker.formatVersion !== 3) {
    return false
  }
  if (typeof marker.versionReference !== 'object' || marker.versionReference === null) {
    return false
  }
  return (
    marker.projectId === source.scene.projectId &&
    marker.sceneId === source.scene.sceneId &&
    marker.contentDigest === source.contentBasis.digest &&
    marker.directoryName === directoryName &&
    sameSceneExportVersion(
      marker.versionReference as SceneExportVersionReference,
      source.versionReference
    )
  )
}

function sourceAssetsMatch(value: unknown, current: readonly SourceAssetDigest[]): boolean {
  if (!Array.isArray(value)) return false
  const stored = new Map<string, string>()
  for (const entry of value) {
    if (typeof entry !== 'object' || entry === null) return false
    const asset = entry as Partial<SourceAssetDigest>
    if (typeof asset.sourcePath !== 'string' || typeof asset.sha256 !== 'string') return false
    if (stored.has(asset.sourcePath)) return false
    stored.set(asset.sourcePath, asset.sha256)
  }
  if (stored.size !== current.length) return false
  return current.every((asset) => stored.get(asset.sourcePath) === asset.sha256)
}

/** 枚举产物根内所有条目（不含归属标记），只读不跟随链接。 */
async function collectProductEntries(directory: string): Promise<Map<string, ProductEntryKind>> {
  const entries = new Map<string, ProductEntryKind>()
  const walk = async (current: string, prefix: string): Promise<void> => {
    const children = await readdir(current, { withFileTypes: true })
    for (const child of children) {
      const relativePath = prefix === '' ? child.name : `${prefix}/${child.name}`
      if (relativePath === EXPORT_MARKER_FILE) continue
      const fullPath = path.join(current, child.name)
      const info = await lstat(fullPath)
      if (info.isSymbolicLink()) {
        entries.set(relativePath, 'symlink')
      } else if (info.isDirectory()) {
        entries.set(relativePath, 'directory')
        await walk(fullPath, relativePath)
      } else if (info.isFile()) {
        entries.set(relativePath, 'file')
      } else {
        entries.set(relativePath, 'other')
      }
    }
  }
  await walk(directory, '')
  return entries
}

/** 从 staging 实际内容生成完整分发表单；链接、特殊文件和缺少固定入口都拒绝。 */
async function buildExportManifest(directory: string): Promise<readonly ExportProductFile[]> {
  const entries = await collectProductEntries(directory)
  const files: ExportProductFile[] = []
  for (const [relativePath, kind] of entries) {
    if (kind === 'directory') continue
    if (kind !== 'file') throw new Error('export contains unsupported entry')
    const fullPath = path.join(directory, ...relativePath.split('/'))
    const info = await lstat(fullPath)
    if (!info.isFile() || info.isSymbolicLink()) throw new Error('export file changed')
    files.push({
      relativePath,
      bytes: info.size,
      sha256: await sha256File(fullPath)
    })
  }
  const paths = new Set(files.map((file) => file.relativePath))
  if (!paths.has('WebGAL.exe') || !paths.has('resources/app.asar')) {
    throw new Error('export manifest incomplete')
  }
  return files.sort((first, second) =>
    first.relativePath < second.relativePath ? -1 : first.relativePath > second.relativePath ? 1 : 0
  )
}

function parseExportManifest(value: unknown): readonly ExportProductFile[] | null {
  if (!Array.isArray(value) || value.length === 0) return null
  const files: ExportProductFile[] = []
  const seen = new Set<string>()
  for (const item of value) {
    if (typeof item !== 'object' || item === null) return null
    const entry = item as Partial<ExportProductFile>
    if (
      typeof entry.relativePath !== 'string' ||
      !manifestPathIsSafe(entry.relativePath) ||
      typeof entry.bytes !== 'number' ||
      !Number.isInteger(entry.bytes) ||
      entry.bytes < 0 ||
      typeof entry.sha256 !== 'string' ||
      !/^[0-9a-f]{64}$/u.test(entry.sha256) ||
      seen.has(entry.relativePath)
    ) {
      return null
    }
    seen.add(entry.relativePath)
    files.push(entry as ExportProductFile)
  }
  if (!seen.has('WebGAL.exe') || !seen.has('resources/app.asar')) return null
  return files
}

function manifestPathIsSafe(value: string): boolean {
  if (
    value.length === 0 ||
    value.length > 1024 ||
    value.includes('\0') ||
    value.includes('\\') ||
    value.startsWith('/') ||
    /^[A-Za-z]:/u.test(value)
  ) {
    return false
  }
  return value.split('/').every((part) => part !== '' && part !== '.' && part !== '..')
}

/** 清单文件路径及其全部父目录都视为产物命名空间。 */
export function expectedProductPaths(files: readonly ExportProductFile[]): Set<string> {
  const paths = new Set<string>()
  for (const file of files) {
    const parts = file.relativePath.split('/')
    for (let index = 1; index <= parts.length; index += 1) {
      paths.add(parts.slice(0, index).join('/'))
    }
  }
  return paths
}

async function verifyExportManifest(
  directory: string,
  files: readonly ExportProductFile[]
): Promise<{
  readonly valid: boolean
  readonly entries: Map<string, ProductEntryKind>
}> {
  const entries = await collectProductEntries(directory)
  let valid = true
  for (const file of files) {
    if (!valid) break
    if (entries.get(file.relativePath) !== 'file') {
      valid = false
      continue
    }
    try {
      const fullPath = path.join(directory, ...file.relativePath.split('/'))
      const info = await lstat(fullPath)
      if (!info.isFile() || info.isSymbolicLink() || info.size !== file.bytes) {
        valid = false
        continue
      }
      if ((await sha256File(fullPath)) !== file.sha256) valid = false
    } catch {
      valid = false
    }
  }
  return { valid, entries }
}

function hasExtraEntries(
  entries: ReadonlyMap<string, ProductEntryKind>,
  expected: ReadonlySet<string>
): boolean {
  for (const relativePath of entries.keys()) {
    if (!expected.has(relativePath)) return true
  }
  return false
}

/** 目录内是否存在不属于本次产物清单的条目（不含归属标记）。 */
export async function hasEntriesOutside(
  directory: string,
  expected: ReadonlySet<string>
): Promise<boolean> {
  return hasExtraEntries(await collectProductEntries(directory), expected)
}

export function normalizeSourceAssets(
  assets: readonly SourceAssetDigest[]
): readonly SourceAssetDigest[] {
  const byPath = new Map<string, string>()
  for (const asset of assets) byPath.set(asset.sourcePath, asset.sha256)
  return [...byPath]
    .sort(([first], [second]) => (first < second ? -1 : first > second ? 1 : 0))
    .map(([sourcePath, sha256]) => ({ sourcePath, sha256 }))
}

async function sha256File(filePath: string): Promise<string> {
  const hash = createHash('sha256')
  for await (const chunk of exportFs.createReadStream(filePath)) {
    hash.update(chunk)
  }
  return hash.digest('hex')
}

/** 从正式工程读取当前引用素材摘要；缺失或越界会失败，调用方不得把旧产物当作有效缓存。 */
export async function currentSourceAssets(
  source: SavedSceneExportSource,
  projectRoot: string
): Promise<readonly SourceAssetDigest[]> {
  const digests: SourceAssetDigest[] = []
  const seen = new Set<string>()
  for (const asset of source.referencedAssets) {
    const sourcePath = assertRelativePath(asset.sourcePath)
    if (seen.has(sourcePath)) continue
    seen.add(sourcePath)
    const contained = await resolveContained(projectRoot, sourcePath)
    digests.push({ sourcePath, sha256: await sha256File(contained) })
  }
  return normalizeSourceAssets(digests)
}

/**
 * 长时间组装后、发布 rename 紧前重新读取正式场景和引用素材。
 * 与组装时实际复制的摘要不一致就拒绝发布，不能用组装时摘要冒充当前内容。
 * @returns 重新读取的当前素材摘要，供发布后再核对最终产物。
 */
export async function assertSourceUnchanged(
  source: SavedSceneExportSource,
  projectRoot: string,
  packagedAssets: readonly SourceAssetDigest[]
): Promise<readonly SourceAssetDigest[]> {
  const entryPath = await resolveContained(projectRoot, source.entryRelativePath)
  if ((await sha256File(entryPath)) !== source.entrySha256) {
    throw new Error('scene changed during packaging')
  }
  const currentAssets = await currentSourceAssets(source, projectRoot)
  if (!sourceAssetDigestsEqual(currentAssets, packagedAssets)) {
    throw new Error('source assets changed during packaging')
  }
  return currentAssets
}

function sourceAssetDigestsEqual(
  left: readonly SourceAssetDigest[],
  right: readonly SourceAssetDigest[]
): boolean {
  if (left.length !== right.length) return false
  const expected = new Map(left.map((asset) => [asset.sourcePath, asset.sha256]))
  return right.every((asset) => expected.get(asset.sourcePath) === asset.sha256)
}

function isMissing(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as NodeJS.ErrnoException).code === 'ENOENT'
  )
}
