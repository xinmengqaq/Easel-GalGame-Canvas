import { AppException } from '@common/errors/AppException'
import { ProjectVersioningErrorCodes } from '@common/errors/ProjectVersioningErrorCodes'
import type {
  ContentPresence,
  OperationCommitState,
  WorkBaseline
} from '@infrastructure/git/GitRepository'
import { asGitException } from '@main/git/gitErrors'
import { readCommitFile } from '@main/git/gitTree'
import { digestBytes } from '@main/git/gitContent'
import { readWorkBaseline } from '@main/git/workBaseline'
import { assessOperation } from '@main/git/operationQuery'
import { readOperationRecord } from '@main/git/operationRecord'
import { assertWorkRepository } from '@main/git/repositoryGuard'

import { observeCommitScope } from './scope'
import { readSettlement, type VersionSettlement } from './settlementStore'
import { readVersionOperation } from '../records/operationRecords'
import type {
  VersionBaselineFact,
  VersionCommitExecution,
  VersionLimitedChange,
  VersionRollbackExecution,
  VersionScopeBaseline,
  VersionTransactionView
} from '../types'
import { changedAtOf } from './workRepository'

export type CommitObservation = {
  readonly baseline: VersionBaselineFact
  readonly subsequentPaths: readonly string[]
  readonly transaction: VersionTransactionView | null
  readonly work: WorkBaseline
}

export async function readTransactionAt(
  root: string,
  operationId: string
): Promise<VersionTransactionView | null> {
  try {
    await assertWorkRepository(root)
  } catch (error) {
    if (isCode(error, ProjectVersioningErrorCodes.gitNotRepository)) return null
    throw error instanceof AppException
      ? error
      : asGitException(error, ProjectVersioningErrorCodes.gitQueryFailed, '作品版本读取失败')
  }
  const state = await assessOperation(root, operationId)
  const settlement = await readSettlement(root, operationId)
  if (state.state === 'committed')
    return committedView(root, operationId, state.commitId, settlement)
  if (state.state === 'rolledBack') {
    return rolledBackView(root, operationId, state.commitId, state.rollbackCommitId, settlement)
  }
  if (state.state === 'unknown' || state.state === 'rollbackRequired') {
    return pendingView(root, operationId, settlement)
  }
  if (state.state === 'notCommitted' && settlement?.outcome.state === '未提交') {
    return {
      operationId,
      contentFingerprint: settlement.contentFingerprint,
      outcome: { state: '未提交' }
    }
  }
  if (settlement?.outcome.state === '无变更') {
    return {
      operationId,
      contentFingerprint: settlement.contentFingerprint,
      outcome: settlement.outcome
    }
  }
  return null
}

export async function observeCommit(
  root: string,
  operationId: string,
  scope: readonly string[],
  changes: readonly VersionLimitedChange[],
  scopeBaseline: VersionScopeBaseline | undefined
): Promise<CommitObservation> {
  const observed = await observeCommitScope(root, scope, changes, scopeBaseline)
  return {
    baseline: {
      baselineRef: observed.work.headCommitId,
      revisionRef: observed.work.headCommitId
    },
    subsequentPaths: observed.subsequentPaths,
    transaction: await readTransactionAt(root, operationId),
    work: observed.work
  }
}

export async function observeRollback(
  root: string,
  operationId: string,
  ownedPaths: readonly string[]
): Promise<{ subsequentPaths: readonly string[]; transaction: VersionTransactionView | null }> {
  const transaction = await readTransactionAt(root, operationId)
  const forward =
    transaction?.outcome.state === '已提交'
      ? transaction.outcome.revisionRef
      : transaction?.outcome.state === '已回退'
        ? transaction.outcome.originalRevisionRef
        : null
  const subsequentPaths = forward ? await driftedPaths(root, ownedPaths, forward) : []
  return { subsequentPaths, transaction }
}

export async function reuseCommit(
  root: string,
  operationId: string
): Promise<VersionCommitExecution> {
  const current = await readTransactionAt(root, operationId)
  if (current?.outcome.state === '已提交' || current?.outcome.state === '无变更') {
    return {
      state: current.outcome.state,
      revisionRef: current.outcome.revisionRef,
      changedAt: current.outcome.changedAt
    }
  }
  throw new AppException({
    code: ProjectVersioningErrorCodes.insufficientEvidence,
    msg: '提交结果不明，不能重试'
  })
}

export async function reuseRollback(
  root: string,
  operationId: string
): Promise<VersionRollbackExecution> {
  const current = await readTransactionAt(root, operationId)
  if (current?.outcome.state === '已回退') {
    return {
      state: '已回退',
      originalRevisionRef: current.outcome.originalRevisionRef,
      revisionRef: current.outcome.revisionRef,
      changedAt: current.outcome.changedAt
    }
  }
  throw new AppException({
    code: ProjectVersioningErrorCodes.insufficientEvidence,
    msg: '回退结果不明，不能再次回退'
  })
}

export async function assessQuietly(
  root: string,
  operationId: string
): Promise<OperationCommitState | null> {
  try {
    return await assessOperation(root, operationId)
  } catch {
    return null
  }
}

export async function fingerprintFor(root: string, operationId: string): Promise<string | null> {
  const stored = await readVersionOperation(root, operationId)
  return stored?.commitIntent?.contentFingerprint ?? null
}

async function committedView(
  root: string,
  operationId: string,
  revisionRef: string,
  settlement: VersionSettlement | null
): Promise<VersionTransactionView> {
  if (settlement?.outcome.state === '已提交' && settlement.outcome.revisionRef === revisionRef) {
    return {
      operationId,
      contentFingerprint: settlement.contentFingerprint,
      outcome: settlement.outcome
    }
  }
  const fingerprint = await fingerprintFor(root, operationId)
  if (!fingerprint || !(await commitMatchesIntent(root, operationId, revisionRef))) {
    return pendingView(root, operationId, settlement)
  }
  const changedAt = await changedAtOf(root, revisionRef)
  const outcome = { state: '已提交' as const, revisionRef, changedAt }
  return { operationId, contentFingerprint: fingerprint, outcome }
}

async function rolledBackView(
  root: string,
  operationId: string,
  originalRevisionRef: string,
  revisionRef: string,
  settlement: VersionSettlement | null
): Promise<VersionTransactionView> {
  if (
    settlement?.outcome.state === '已回退' &&
    settlement.outcome.originalRevisionRef === originalRevisionRef &&
    settlement.outcome.revisionRef === revisionRef
  ) {
    return {
      operationId,
      contentFingerprint: settlement.contentFingerprint,
      outcome: settlement.outcome
    }
  }
  const fingerprint = await fingerprintFor(root, operationId)
  if (!fingerprint || !(await commitMatchesIntent(root, operationId, originalRevisionRef))) {
    return pendingView(root, operationId, settlement)
  }
  const changedAt = await changedAtOf(root, revisionRef)
  const outcome = { state: '已回退' as const, originalRevisionRef, revisionRef, changedAt }
  return { operationId, contentFingerprint: fingerprint, outcome }
}

async function pendingView(
  root: string,
  operationId: string,
  settlement: VersionSettlement | null
): Promise<VersionTransactionView> {
  const fingerprint = settlement?.contentFingerprint ?? (await fingerprintFor(root, operationId))
  if (!fingerprint) {
    throw new AppException({
      code: ProjectVersioningErrorCodes.gitQueryFailed,
      msg: '作品提交结果尚未查明，已保留证据'
    })
  }
  return { operationId, contentFingerprint: fingerprint, outcome: { state: '待核对' } }
}

async function driftedPaths(
  root: string,
  ownedPaths: readonly string[],
  forwardCommit: string
): Promise<string[]> {
  if (ownedPaths.length === 0) return []
  const baseline = await readWorkBaseline(root, ownedPaths)
  const drifted: string[] = []
  for (const path of baseline.paths) {
    const forward = await readCommitFile({ dir: root }, forwardCommit, path.relativePath)
    const digest = forward ? digestBytes(forward) : null
    const expected = { exists: forward !== null, digest }
    if (
      presenceChanged(expected, path.head) ||
      presenceChanged(expected, path.stage) ||
      presenceChanged(expected, path.worktree)
    ) {
      drifted.push(path.relativePath)
    }
  }
  return drifted
}

async function commitMatchesIntent(
  root: string,
  operationId: string,
  forwardCommitId: string
): Promise<boolean> {
  const technical = await readOperationRecord(root, operationId)
  const stored = await readVersionOperation(root, operationId)
  const retentions = stored?.commitIntent?.retentions
  if (
    technical.kind !== 'ok' ||
    technical.record.forwardCommitId !== forwardCommitId ||
    !retentions
  ) {
    return false
  }
  if (technical.record.paths.length !== retentions.length) return false
  for (const path of technical.record.paths) {
    const retention = retentions.find((item) => item.relativePath === path.relativePath)
    const actionMatches =
      retention?.action === path.action || (retention?.action === 'modify' && path.action === 'add')
    if (!retention || !actionMatches) return false
    if (retention.retentionRef !== null) {
      if (retention.retentionRef !== path.intendedDigest) return false
      continue
    }
    if (path.action === 'delete') {
      if (path.intendedDigest !== null) return false
      continue
    }
    if (!path.intendedDigest) return false
    const published = await readCommitFile({ dir: root }, forwardCommitId, path.relativePath)
    if (!published || digestBytes(published) !== path.intendedDigest) return false
  }
  return true
}

function presenceChanged(left: ContentPresence, right: ContentPresence): boolean {
  return left.exists !== right.exists || left.digest !== right.digest
}

function isCode(error: unknown, code: number): boolean {
  return error instanceof AppException && error.code === code
}
