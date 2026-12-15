import { resolveContained } from '@infrastructure/git/containedPath'
import { decodeBytes, digestBytes, sameContent } from './gitContent'
import type { GitEffects } from '@infrastructure/git/gitEffects'
import type { OperationRecord } from './operationRecord'
import { readStageOids, readWorktreeBytes } from './workBaseline'
import { restoreRecordedFilesWithBackup } from './compensationBackup'

export async function restoreRecordedFiles(
  projectRoot: string,
  record: OperationRecord,
  effects: GitEffects,
  appliedStageOids: ReadonlyMap<string, string | null>,
  options?: { readonly backupBeforeRestore?: boolean }
): Promise<void> {
  if (options?.backupBeforeRestore === true) {
    await restoreRecordedFilesWithBackup(projectRoot, record, effects)
    return
  }
  const stageOids = await readStageOids(
    projectRoot,
    record.paths.map((path) => path.relativePath)
  )
  for (const path of record.paths) {
    await restoreFile(projectRoot, path, effects)
    await restoreStage(
      projectRoot,
      path,
      stageOids.get(path.relativePath) ?? null,
      appliedStageOids,
      effects
    )
  }
}

export async function restoreForwardFiles(
  projectRoot: string,
  record: OperationRecord,
  forwardFiles: readonly { relativePath: string; bytes: Uint8Array | null }[],
  stageBefore: ReadonlyMap<string, string | null>,
  appliedStageOids: ReadonlyMap<string, string | null>,
  effects: GitEffects
): Promise<void> {
  const stageOids = await readStageOids(
    projectRoot,
    forwardFiles.map((file) => file.relativePath)
  )
  for (const file of forwardFiles) {
    const absolute = await resolveContained(projectRoot, file.relativePath)
    const current = await readWorktreeBytes(projectRoot, file.relativePath)
    if (!sameContent(current, file.bytes)) {
      const path = record.paths.find((item) => item.relativePath === file.relativePath)
      const original = path?.originalBytesBase64 ? decodeBytes(path.originalBytesBase64) : null
      if (!sameContent(current, original)) throw foreignChange()
      if (file.bytes === null) await effects.removeFile(absolute)
      else await effects.writeBytes(absolute, file.bytes)
    }
    const currentOid = stageOids.get(file.relativePath) ?? null
    const before = stageBefore.get(file.relativePath) ?? null
    const applied = appliedStageOids.get(file.relativePath)
    if (currentOid === before) continue
    if (applied !== undefined && currentOid === applied) {
      await effects.stageBlob(projectRoot, file.relativePath, before)
      continue
    }
    throw foreignChange()
  }
}

async function restoreFile(
  projectRoot: string,
  path: OperationRecord['paths'][number],
  effects: GitEffects
): Promise<void> {
  const absolute = await resolveContained(projectRoot, path.relativePath)
  const original = path.originalBytesBase64 === null ? null : decodeBytes(path.originalBytesBase64)
  if (path.originalBytesBase64 !== null && !original) throw new Error('原始字节无法还原')
  const current = await readWorktreeBytes(projectRoot, path.relativePath)
  if (sameContent(current, original)) return
  const currentDigest = current ? digestBytes(current) : null
  if (currentDigest !== path.intendedDigest) throw foreignChange()
  if (original === null) await effects.removeFile(absolute)
  else await effects.writeBytes(absolute, original)
}

async function restoreStage(
  projectRoot: string,
  path: OperationRecord['paths'][number],
  currentOid: string | null,
  appliedStageOids: ReadonlyMap<string, string | null>,
  effects: GitEffects
): Promise<void> {
  if (currentOid === path.originalStageOid) return
  const applied = appliedStageOids.get(path.relativePath)
  if (applied !== undefined && currentOid === applied) {
    await effects.stageBlob(projectRoot, path.relativePath, path.originalStageOid)
    return
  }
  throw foreignChange()
}

function foreignChange(): Error {
  return new Error('文件或索引已有其他修改，不能恢复')
}
