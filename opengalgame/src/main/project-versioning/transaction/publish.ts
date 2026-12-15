import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { AppException } from '@common/errors/AppException'
import { ErrorCodes } from '@common/errors/ErrorCodes'
import { ProjectVersioningErrorCodes } from '@common/errors/ProjectVersioningErrorCodes'
import { assertRelativePath } from '@infrastructure/git/containedPath'
import type { GitEffects } from '@infrastructure/git/gitEffects'
import type { WorkBaseline } from '@infrastructure/git/GitRepository'
import { asGitException } from '@main/git/gitErrors'
import { bytesEqual } from '@main/git/gitContent'
import { isReachableFromHead, readCommitFile } from '@main/git/gitTree'
import { commitLimited } from '@main/git/limitedCommit'
import { repairPublishedMetadata } from '@main/git/commitRecovery'
import { provePublishedOperation } from '@main/git/operationQuery'
import { readOperationRecord } from '@main/git/operationRecord'
import { writeCandidateRevision } from '@main/git/writeCandidateRevision'

import { readRetainedBlob } from '../content'
import { readVersionOperation } from '../records/operationRecords'
import type {
  VersionCommitExecution,
  VersionCommitRequest,
  VersionLimitedChange,
  VersionRollbackExecution
} from '../types'
import { readSettlement, writeSettlement, type SettlementWriter } from './settlementStore'
import { fingerprintFor, observeCommit, reuseCommit } from './views'
import { assertWorkPath, changedAtOf, uniquePaths } from './workRepository'

interface LoadedChange {
  readonly relativePath: string
  readonly action: 'add' | 'modify' | 'delete'
  readonly bytes?: Uint8Array
}

export async function publishInside(
  root: string,
  input: VersionCommitRequest,
  effects: GitEffects,
  settlementWriter: SettlementWriter
): Promise<VersionCommitExecution> {
  const paths = uniquePaths(input.changes.map((change) => assertRelativePath(change.relativePath)))
  const record = await readVersionOperation(root, input.operationId)
  const scope = uniquePaths([...paths, ...(record?.watchedPaths ?? [])])
  const observation = await observeCommit(
    root,
    input.operationId,
    scope,
    input.changes,
    input.scopeBaseline
  )
  if (
    input.scopeBaseline !== undefined &&
    !(await isReachableFromHead(root, input.scopeBaseline.revisionRef))
  ) {
    throw baselineConflict()
  }
  const decision = await input.verify(observation)
  if (decision.action === 'reuse') return reuseCommit(root, input.operationId)
  const fresh = await observeCommit(
    root,
    input.operationId,
    scope,
    input.changes,
    input.scopeBaseline
  )
  if (fresh.subsequentPaths.length > 0) throw baselineConflict()
  if (input.scopeBaseline === undefined && fresh.baseline.revisionRef !== input.baselineRef) {
    throw baselineConflict()
  }
  const loaded = await loadChanges(root, fresh.baseline.revisionRef, input.changes)
  if (loaded.length === 0) return persistNoChange(root, input, fresh.baseline.revisionRef)
  try {
    return await publishChanges(root, input, loaded, effects, settlementWriter, fresh.work)
  } catch (error) {
    return classifyCommitFailure(root, input, error, effects, settlementWriter)
  }
}

async function publishChanges(
  root: string,
  input: VersionCommitRequest,
  changes: readonly LoadedChange[],
  effects: GitEffects,
  settlementWriter: SettlementWriter,
  observed: WorkBaseline
): Promise<VersionCommitExecution> {
  const parent = await mkdtemp(join(tmpdir(), 'opengalgame-version-'))
  const gitDir = join(parent, 'candidate')
  try {
    const revision = await writeCandidateRevision(
      gitDir,
      changes
        .filter((change) => change.action !== 'delete')
        .map((change) => ({
          relativePath: change.relativePath,
          action: 'upsert' as const,
          bytes: change.bytes
        }))
    )
    const expectedBaseline: WorkBaseline = {
      headCommitId: observed.headCommitId,
      branch: observed.branch,
      paths: observed.paths
    }
    if (input.scopeBaseline === undefined && expectedBaseline.headCommitId !== input.baselineRef) {
      throw baselineConflict()
    }
    const published = await commitLimited(
      {
        projectRoot: root,
        operationId: input.operationId,
        sourceModule: input.sourceModule,
        expectedBaseline,
        changes: changes.map(({ relativePath, action }) => ({ relativePath, action })),
        candidate: { gitDir, revisionId: revision.revisionId },
        advanceBaseline: input.scopeBaseline !== undefined,
        backupBeforeRestore: input.backupBeforeRestore === true,
        recheck: async (fresh) => {
          if (
            fresh.headCommitId !== expectedBaseline.headCommitId ||
            fresh.branch !== expectedBaseline.branch
          ) {
            throw baselineConflict()
          }
        }
      },
      effects
    )
    return rememberCommit(root, input, published.commitId, settlementWriter)
  } finally {
    await rm(parent, { recursive: true, force: true })
  }
}

async function classifyCommitFailure(
  root: string,
  input: VersionCommitRequest,
  error: unknown,
  effects: GitEffects,
  settlementWriter: SettlementWriter
): Promise<VersionCommitExecution> {
  const proof = await provePublishedOperation(root, input.operationId).catch(
    (proofError: unknown) => {
      throw asGitException(
        proofError,
        ProjectVersioningErrorCodes.gitQueryFailed,
        '提交结果无法核对'
      )
    }
  )
  if (proof.state === 'committed') {
    const repaired = await repairPublishedMetadata(root, input.operationId, effects)
    if (repaired === 'conflict') {
      throw new AppException({
        code: ProjectVersioningErrorCodes.gitQueryFailed,
        msg: '提交结果与记录证据冲突'
      })
    }
    return rememberCommit(root, input, proof.commitId, settlementWriter)
  }
  if (proof.state === 'conflict') {
    throw new AppException({
      code: ProjectVersioningErrorCodes.gitQueryFailed,
      msg: proof.detail
    })
  }
  throw error instanceof AppException
    ? error
    : asGitException(error, ProjectVersioningErrorCodes.gitUnavailable, '作品提交失败')
}

async function rememberCommit(
  root: string,
  input: VersionCommitRequest,
  revisionRef: string,
  settlementWriter: SettlementWriter
): Promise<VersionCommitExecution> {
  const changedAt = await changedAtOf(root, revisionRef)
  try {
    await settlementWriter(root, {
      formatVersion: 1,
      operationId: input.operationId,
      contentFingerprint: input.contentFingerprint,
      outcome: { state: '已提交', revisionRef, changedAt }
    })
  } catch {}
  return { state: '已提交', revisionRef, changedAt }
}

async function persistNoChange(
  root: string,
  input: VersionCommitRequest,
  observedRevisionRef: string
): Promise<VersionCommitExecution> {
  const existing = await readSettlement(root, input.operationId)
  if (
    existing?.outcome.state === '无变更' &&
    existing.contentFingerprint === input.contentFingerprint
  ) {
    return {
      state: '无变更',
      revisionRef: existing.outcome.revisionRef,
      changedAt: existing.outcome.changedAt
    }
  }
  if (existing && existing.contentFingerprint !== input.contentFingerprint) {
    throw new AppException({
      code: ProjectVersioningErrorCodes.contentFingerprintConflict,
      msg: '同一操作不能更换内容'
    })
  }
  const changedAt = await changedAtOf(root, observedRevisionRef)
  await writeSettlement(root, {
    formatVersion: 1,
    operationId: input.operationId,
    contentFingerprint: input.contentFingerprint,
    outcome: { state: '无变更', revisionRef: observedRevisionRef, changedAt }
  })
  return { state: '无变更', revisionRef: observedRevisionRef, changedAt }
}

async function loadChanges(
  root: string,
  revisionRef: string,
  changes: readonly VersionLimitedChange[]
): Promise<LoadedChange[]> {
  const loaded: LoadedChange[] = []
  for (const change of changes) {
    await assertWorkPath(root, change.relativePath)
    const current = await readCommitFile({ dir: root }, revisionRef, change.relativePath)
    if (change.action === 'delete') {
      if (change.retentionRef !== null) throw identityUnfixed()
      if (current) loaded.push({ relativePath: change.relativePath, action: 'delete' })
      continue
    }
    if (!change.retentionRef) throw identityUnfixed()
    const bytes = await readRetainedBlob(root, change.retentionRef)
    if (!current || !bytesEqual(current, bytes)) {
      loaded.push({
        relativePath: change.relativePath,
        action: current ? change.action : 'add',
        bytes
      })
    }
  }
  return loaded
}

export async function rememberRollback(
  root: string,
  operationId: string,
  revisionRef: string
): Promise<VersionRollbackExecution> {
  const technical = await readOperationRecord(root, operationId)
  const fingerprint = await fingerprintFor(root, operationId)
  if (technical.kind !== 'ok' || !technical.record.forwardCommitId || !fingerprint) {
    return { state: '待核对' }
  }
  const changedAt = await changedAtOf(root, revisionRef)
  await writeSettlement(root, {
    formatVersion: 1,
    operationId,
    contentFingerprint: fingerprint,
    outcome: {
      state: '已回退',
      originalRevisionRef: technical.record.forwardCommitId,
      revisionRef,
      changedAt
    }
  })
  return {
    state: '已回退',
    originalRevisionRef: technical.record.forwardCommitId,
    revisionRef,
    changedAt
  }
}

function baselineConflict(): AppException {
  return new AppException({
    code: ErrorCodes.operationConflict,
    msg: '作品基线或目标文件已变化，已拒绝写入'
  })
}

function identityUnfixed(): AppException {
  return new AppException({
    code: ProjectVersioningErrorCodes.invalidContentFingerprint,
    msg: '内容身份不能固定'
  })
}
