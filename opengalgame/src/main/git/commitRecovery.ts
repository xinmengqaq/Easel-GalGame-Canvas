import * as fs from 'node:fs'
import * as git from 'isomorphic-git'

import { asGitException } from './gitErrors'
import type { GitEffects } from '@infrastructure/git/gitEffects'
import { digestBytes } from './gitContent'
import { isReachableFromHead, readCommitFile, resolveRefIfExists } from './gitTree'
import { operationRef, readOperationRecord, type OperationRecord } from './operationRecord'
import {
  provePublishedOperation,
  type PublishedCommitProof
} from './operationQuery'
import { readHead } from './repositoryGuard'
import { restoreRecordedFiles } from './commitCompensation'
import type { LoadedChange } from './commitApply'
import { AppException } from '@common/errors/AppException'
import { ErrorCodes } from '@common/errors/ErrorCodes'
import { ProjectVersioningErrorCodes } from '@common/errors/ProjectVersioningErrorCodes'

type PublishedMetadataWriteResult = 'repaired' | 'write-failed' | 'conflict'

export async function repairPublishedMetadata(
  projectRoot: string,
  operationId: string,
  effects: GitEffects
): Promise<PublishedMetadataWriteResult> {
  const proof = await provePublishedOperation(projectRoot, operationId).catch(() => null)
  if (!proof || proof.state !== 'committed') return 'conflict'
  const read = await readOperationRecord(projectRoot, operationId).catch(() => null)
  if (!read || read.kind !== 'ok') return 'conflict'
  const current = read.record
  if (current.forwardCommitId !== null && current.forwardCommitId !== proof.commitId) {
    return 'conflict'
  }
  if (current.phase === 'rolled-back' || current.phase === 'rollback-required') {
    return 'conflict'
  }
  let ref: string | null = null
  try {
    ref = await resolveRefIfExists({ dir: projectRoot }, operationRef(operationId))
  } catch {
    return 'conflict'
  }
  if (ref !== null && ref !== proof.commitId) return 'conflict'
  try {
    if (ref === null) {
      await effects.writeOperationRef(projectRoot, operationId, proof.commitId)
    }
    if (current.phase !== 'published' || current.forwardCommitId !== proof.commitId) {
      await effects.writeRecord(projectRoot, {
        ...current,
        phase: 'published',
        forwardCommitId: proof.commitId
      })
    }
  } catch {
    return 'write-failed'
  }
  return 'repaired'
}

export async function provePublishedFromHistory(
  projectRoot: string,
  operationId: string,
  baselineCommitId: string,
  loaded: readonly LoadedChange[]
): Promise<PublishedCommitProof> {
  const head = await readHead(projectRoot)
  const entries = await git.log({ fs, dir: projectRoot }).catch((error: unknown) => {
    throw asGitException(error, ProjectVersioningErrorCodes.gitQueryFailed, '提交历史无法读取')
  })
  let sawOperation = false
  let matched: string | null = null
  for (const entry of entries) {
    if (!entry.commit.message.includes(`Operation-Id: ${operationId}`)) continue
    sawOperation = true
    if (!entry.commit.parent.includes(baselineCommitId)) continue
    if (!(await commitMatchesLoaded(projectRoot, entry.oid, loaded))) continue
    matched = entry.oid
    break
  }
  if (!matched) {
    if (sawOperation) {
      return { state: 'conflict', detail: '提交记录与本次基线或内容不一致' }
    }
    return head.commitId === baselineCommitId
      ? { state: 'notCommitted' }
      : { state: 'conflict', detail: '当前提交已前进，无法证明本次操作未发布' }
  }
  const rolledBack = entries.some((entry) =>
    entry.commit.message.includes(`Rollback-Of: ${matched}`)
  )
  return rolledBack
    ? { state: 'conflict', detail: '本次提交已存在回退提交，不能认领为已发布' }
    : { state: 'committed', commitId: matched }
}

async function commitMatchesLoaded(
  projectRoot: string,
  commitId: string,
  loaded: readonly LoadedChange[]
): Promise<boolean> {
  for (const change of loaded) {
    const bytes = await readCommitFile({ dir: projectRoot }, commitId, change.relativePath)
    const digest = bytes ? digestBytes(bytes) : null
    if (digest !== change.intendedDigest) return false
  }
  return true
}

export async function persistPublishedEvidence(
  projectRoot: string,
  record: OperationRecord,
  commitId: string,
  effects: GitEffects
): Promise<PublishedMetadataWriteResult> {
  const current = await readOperationRecord(projectRoot, record.operationId).catch(() => null)
  if (!current || current.kind === 'damaged') return 'conflict'
  let ref: string | null = null
  try {
    ref = await resolveRefIfExists({ dir: projectRoot }, operationRef(record.operationId))
  } catch {
    return 'conflict'
  }
  if (ref !== null && ref !== commitId) return 'conflict'
  let next: OperationRecord
  let shouldWriteRecord = false
  if (current.kind === 'missing') {
    next = { ...record, phase: 'published', forwardCommitId: commitId }
    shouldWriteRecord = true
  } else {
    const existing = current.record
    if (
      existing.operationId !== record.operationId ||
      existing.baselineCommitId !== record.baselineCommitId ||
      existing.fingerprint !== record.fingerprint ||
      (existing.forwardCommitId !== null && existing.forwardCommitId !== commitId)
    ) {
      return 'conflict'
    }
    if (existing.phase === 'rolled-back' || existing.phase === 'rollback-required') {
      return 'conflict'
    }
    next = { ...existing, phase: 'published', forwardCommitId: commitId }
    shouldWriteRecord =
      existing.phase !== 'published' || existing.forwardCommitId !== commitId
  }
  if (shouldWriteRecord) {
    try {
      await effects.writeRecord(projectRoot, next)
    } catch {
      return 'write-failed'
    }
  }
  if (ref !== null) return 'repaired'
  try {
    await effects.writeOperationRef(projectRoot, record.operationId, commitId)
  } catch {
    return 'write-failed'
  }
  return 'repaired'
}

export async function forwardCommitOrphaned(
  projectRoot: string,
  record: OperationRecord
): Promise<boolean> {
  const commitId = record.forwardCommitId
  if (!commitId) return false
  try {
    await git.readCommit({ fs, dir: projectRoot, oid: commitId })
    return !(await isReachableFromHead(projectRoot, commitId))
  } catch {
    return false
  }
}

export async function compensateIfUnpublished(
  projectRoot: string,
  record: OperationRecord,
  effects: GitEffects,
  appliedStageOids: ReadonlyMap<string, string | null>,
  error: unknown,
  backupBeforeRestore: boolean
): Promise<void> {
  try {
    await restoreRecordedFiles(projectRoot, record, effects, appliedStageOids, {
      backupBeforeRestore
    })
  } catch (compensationError) {
    throw new AppException({
      code: ErrorCodes.internalError,
      msg: '作品提交失败，且恢复正式文件也失败',
      cause: new AggregateError([error, compensationError], '提交与补偿失败')
    })
  }
}
