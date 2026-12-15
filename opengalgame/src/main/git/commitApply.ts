import { resolveContained } from '@infrastructure/git/containedPath'
import { decodeBytes, digestBytes, encodeBytes, sameContent } from './gitContent'
import type { GitEffects } from '@infrastructure/git/gitEffects'
import { readCommitFile, resolveRefIfExists } from './gitTree'
import { indexEvidence, type OperationRecord } from './operationRecord'
import { readIndexBytes, readStageOids, readWorktreeBytes } from './workBaseline'
import type {
  LimitedCommitRequest,
  WorkBaseline,
  WorkPathChange
} from '@infrastructure/git/GitRepository'
import { AppException } from '@common/errors/AppException'
import { ErrorCodes } from '@common/errors/ErrorCodes'
import { ProjectVersioningErrorCodes } from '@common/errors/ProjectVersioningErrorCodes'

export interface LoadedChange extends WorkPathChange {
  readonly bytes?: Uint8Array
  readonly intendedDigest: string | null
}

export async function loadCandidate(request: LimitedCommitRequest): Promise<LoadedChange[]> {
  const ref = `refs/opengalgame/revisions/${request.candidate.revisionId}`
  const resolved = await resolveRefIfExists({ gitdir: request.candidate.gitDir }, ref)
  if (resolved !== request.candidate.revisionId) {
    throw new AppException({
      code: ProjectVersioningErrorCodes.gitQueryFailed,
      msg: '候选修订不存在或已损坏'
    })
  }
  const loaded: LoadedChange[] = []
  for (const change of request.changes) {
    if (change.action === 'delete') {
      loaded.push({ ...change, intendedDigest: null })
      continue
    }
    const bytes = await readCommitFile(
      { gitdir: request.candidate.gitDir },
      request.candidate.revisionId,
      change.relativePath
    )
    if (!bytes) {
      throw new AppException({
        code: ProjectVersioningErrorCodes.gitQueryFailed,
        msg: '候选修订缺少要提交的文件'
      })
    }
    loaded.push({ ...change, bytes, intendedDigest: digestBytes(bytes) })
  }
  return loaded
}

export async function beginRecord(
  request: LimitedCommitRequest,
  loaded: readonly LoadedChange[],
  fingerprint: string,
  effects: GitEffects
): Promise<OperationRecord> {
  const stageOids = await readStageOids(
    request.projectRoot,
    loaded.map((change) => change.relativePath)
  )
  const paths: OperationRecord['paths'] = []
  for (const change of loaded) {
    const current = await readWorktreeBytes(request.projectRoot, change.relativePath)
    paths.push({
      relativePath: change.relativePath,
      action: change.action,
      originalBytesBase64: current ? encodeBytes(current) : null,
      intendedDigest: change.intendedDigest,
      originalStageOid: stageOids.get(change.relativePath) ?? null,
      intendedStageOid: null
    })
  }
  const record: OperationRecord = {
    formatVersion: 1,
    operationId: request.operationId,
    sourceModule: request.sourceModule,
    phase: 'prepared',
    baselineCommitId: request.expectedBaseline.headCommitId,
    branch: request.expectedBaseline.branch,
    fingerprint,
    candidateRevisionId: request.candidate.revisionId,
    forwardCommitId: null,
    rollbackCommitId: null,
    paths,
    ...indexEvidence(await readIndexBytes(request.projectRoot))
  }
  await effects.writeRecord(request.projectRoot, record)
  return record
}

export async function applyWorktree(
  projectRoot: string,
  record: OperationRecord,
  loaded: readonly LoadedChange[],
  effects: GitEffects
): Promise<void> {
  for (const path of record.paths) {
    const current = await readWorktreeBytes(projectRoot, path.relativePath)
    const original =
      path.originalBytesBase64 === null ? null : decodeBytes(path.originalBytesBase64)
    if (path.originalBytesBase64 !== null && !original) {
      throw new AppException({
        code: ProjectVersioningErrorCodes.gitQueryFailed,
        msg: '提交前的原始字节无法还原'
      })
    }
    if (!sameContent(current, original)) {
      throw new AppException({
        code: ErrorCodes.operationConflict,
        msg: '作品基线或目标文件已变化，已拒绝写入'
      })
    }
    const absolute = await resolveContained(projectRoot, path.relativePath)
    if (path.action === 'delete') {
      await effects.removeFile(absolute)
      continue
    }
    const change = loaded.find((item) => item.relativePath === path.relativePath)
    if (!change?.bytes) {
      throw new AppException({
        code: ProjectVersioningErrorCodes.gitQueryFailed,
        msg: '候选修订缺少要提交的文件'
      })
    }
    await effects.writeBytes(absolute, change.bytes)
  }
}

export async function markOperationRecord(
  projectRoot: string,
  record: OperationRecord,
  patch: Partial<OperationRecord>,
  effects: GitEffects
): Promise<OperationRecord> {
  const next = { ...record, ...patch }
  await effects.writeRecord(projectRoot, next)
  return next
}

export function assertChanges(changes: readonly WorkPathChange[]): void {
  if (changes.length === 0) {
    throw new AppException({ code: ErrorCodes.invalidRequest, msg: '没有可提交的路径' })
  }
  const paths = changes.map((change) => change.relativePath)
  if (new Set(paths).size !== paths.length) {
    throw new AppException({ code: ErrorCodes.invalidRequest, msg: '提交路径重复' })
  }
}

export function assertActions(
  fresh: WorkBaseline,
  changes: readonly LoadedChange[]
): void {
  for (const change of changes) {
    const state = fresh.paths.find((path) => path.relativePath === change.relativePath)
    if (!state) {
      throw new AppException({ code: ErrorCodes.invalidRequest, msg: '提交路径缺少基线核对' })
    }
    if (change.action === 'add' && state.head.exists) {
      throw new AppException({
        code: ProjectVersioningErrorCodes.gitQueryFailed,
        msg: '新增路径已在当前提交中'
      })
    }
    if (change.action !== 'add' && !state.head.exists) {
      throw new AppException({
        code: ProjectVersioningErrorCodes.gitQueryFailed,
        msg: '修改路径不在当前提交中'
      })
    }
  }
}

export function commitAuthor(): {
  name: string
  email: string
  timestamp: number
  timezoneOffset: number
} {
  return {
    name: 'opengalgame',
    email: 'opengalgame@localhost',
    timestamp: Math.floor(Date.now() / 1000),
    timezoneOffset: new Date().getTimezoneOffset()
  }
}
