import * as fs from 'node:fs'
import * as git from 'isomorphic-git'

import { asGitException } from './gitErrors'
import type { GitEffects } from '@infrastructure/git/gitEffects'
import { applyTreeEdits } from './gitTree'
import { fingerprintChanges, readOperationRecord, type OperationRecord } from './operationRecord'
import { assessOperation, provePublishedOperation } from './operationQuery'
import { baselinesMatch, readWorkBaseline } from './workBaseline'
import type { LimitedCommitRequest, WorkBaseline } from '@infrastructure/git/GitRepository'
import { AppException } from '@common/errors/AppException'
import { ErrorCodes } from '@common/errors/ErrorCodes'
import { ProjectVersioningErrorCodes } from '@common/errors/ProjectVersioningErrorCodes'
import {
  applyWorktree,
  assertActions,
  assertChanges,
  beginRecord,
  commitAuthor,
  loadCandidate,
  markOperationRecord
} from './commitApply'
import {
  compensateIfUnpublished,
  forwardCommitOrphaned,
  persistPublishedEvidence,
  provePublishedFromHistory,
  repairPublishedMetadata
} from './commitRecovery'

export async function commitLimited(
  request: LimitedCommitRequest,
  effects: GitEffects
): Promise<{ commitId: string }> {
  assertChanges(request.changes)
  const loaded = await loadCandidate(request)
  const fingerprint = fingerprintChanges(loaded)
  const existing = await readOperationRecord(request.projectRoot, request.operationId)
  if (existing.kind === 'damaged') throw unknownResult()
  if (existing.kind === 'ok' && existing.record.fingerprint !== fingerprint) {
    throw new AppException({
      code: ErrorCodes.operationConflict,
      msg: '同一操作标识对应的请求内容不一致'
    })
  }
  if (existing.kind === 'ok') {
    const state = await assessOperation(request.projectRoot, request.operationId)
    if (state.state === 'committed') return { commitId: state.commitId }
    if (state.state !== 'notCommitted') throw unknownResult()
  }
  const fresh = await readWorkBaseline(
    request.projectRoot,
    request.expectedBaseline.paths.map((path) => path.relativePath)
  )
  if (!baselinesMatch(request.expectedBaseline, fresh)) {
    throw new AppException({
      code: ErrorCodes.operationConflict,
      msg: '作品基线或目标文件已变化，已拒绝写入'
    })
  }
  await runRecheck(request, fresh)
  const confirmed = await readWorkBaseline(
    request.projectRoot,
    request.expectedBaseline.paths.map((path) => path.relativePath)
  )
  if (!baselinesMatch(request.expectedBaseline, confirmed)) {
    throw new AppException({
      code: ErrorCodes.operationConflict,
      msg: '作品基线或目标文件已变化，已拒绝写入'
    })
  }
  if (!confirmed.branch) {
    throw new AppException({
      code: ProjectVersioningErrorCodes.gitQueryFailed,
      msg: '作品仓库处于分离头指针，无法发布提交'
    })
  }
  assertActions(confirmed, loaded)
  const branchRef = `refs/heads/${confirmed.branch}`
  let record =
    existing.kind === 'ok'
      ? existing.record
      : await beginRecord(request, loaded, fingerprint, effects)
  if (record.baselineCommitId !== confirmed.headCommitId) {
    if (request.advanceBaseline !== true || !canAdvanceBaseline(record)) throw baselineConflict()
    record = await markOperationRecord(
      request.projectRoot,
      record,
      { baselineCommitId: confirmed.headCommitId, branch: confirmed.branch },
      effects
    )
  }
  const appliedStageOids = new Map<string, string | null>()
  try {
    await applyWorktree(request.projectRoot, record, loaded, effects)
    record = await markOperationRecord(
      request.projectRoot,
      record,
      { phase: 'files-applied' },
      effects
    )
    const written = await applyTreeEdits(
      { dir: request.projectRoot },
      (await git.readCommit({ fs, dir: request.projectRoot, oid: record.baselineCommitId })).commit
        .tree,
      loaded.map((change) => ({
        relativePath: change.relativePath,
        action: change.action === 'delete' ? 'delete' : 'upsert',
        bytes: change.bytes
      }))
    )
    for (const change of loaded) {
      if (!written.blobs.has(change.relativePath)) {
        throw new AppException({
          code: ProjectVersioningErrorCodes.gitQueryFailed,
          msg: '作品提交树无法生成'
        })
      }
    }
    record = await markOperationRecord(
      request.projectRoot,
      record,
      {
        paths: record.paths.map((path) => ({
          ...path,
          intendedStageOid: written.blobs.get(path.relativePath) ?? null
        }))
      },
      effects
    )
    for (const change of loaded) {
      const oid = written.blobs.get(change.relativePath) ?? null
      appliedStageOids.set(change.relativePath, oid)
      await effects.stageBlob(request.projectRoot, change.relativePath, oid)
    }
    record = await markOperationRecord(
      request.projectRoot,
      record,
      { phase: 'index-updated' },
      effects
    )
    const author = commitAuthor()
    const commitId = await effects.writeCommit(request.projectRoot, {
      message: `更新作品文件\n\nOperation-Id: ${request.operationId}\n`,
      tree: written.treeOid,
      parent: [record.baselineCommitId],
      author,
      committer: author
    })
    record = await markOperationRecord(
      request.projectRoot,
      record,
      { phase: 'object-written', forwardCommitId: commitId },
      effects
    )
    await effects.updateBranch(request.projectRoot, branchRef, commitId, record.baselineCommitId)
    await effects.writeOperationRef(request.projectRoot, request.operationId, commitId)
    await markOperationRecord(request.projectRoot, record, { phase: 'published' }, effects)
    return { commitId }
  } catch (error) {
    const proof = await provePublishedOperation(request.projectRoot, request.operationId).catch(
      (proofError: unknown) => {
        throw asGitException(
          proofError,
          ProjectVersioningErrorCodes.gitQueryFailed,
          '提交结果无法核对'
        )
      }
    )
    if (proof.state === 'committed') {
      const repaired = await repairPublishedMetadata(
        request.projectRoot,
        request.operationId,
        effects
      )
      if (repaired === 'conflict') {
        throw new AppException({
          code: ProjectVersioningErrorCodes.gitQueryFailed,
          msg: '提交结果与记录证据冲突'
        })
      }
      return { commitId: proof.commitId }
    }
    if (proof.state === 'conflict') {
      if (
        request.advanceBaseline === true &&
        (await forwardCommitOrphaned(request.projectRoot, record))
      ) {
        await compensateIfUnpublished(
          request.projectRoot,
          record,
          effects,
          appliedStageOids,
          error,
          request.backupBeforeRestore === true
        )
        await markOperationRecord(
          request.projectRoot,
          record,
          { phase: 'compensated' },
          effects
        )
        throw baselineConflict()
      }
      throw new AppException({
        code: ProjectVersioningErrorCodes.gitQueryFailed,
        msg: proof.detail
      })
    }
    const historyProof = await provePublishedFromHistory(
      request.projectRoot,
      request.operationId,
      record.baselineCommitId,
      loaded
    )
    if (historyProof.state === 'committed') {
      const persisted = await persistPublishedEvidence(
        request.projectRoot,
        record,
        historyProof.commitId,
        effects
      )
      if (persisted === 'conflict') {
        throw new AppException({
          code: ProjectVersioningErrorCodes.gitQueryFailed,
          msg: '提交恢复证据冲突'
        })
      }
      return { commitId: historyProof.commitId }
    }
    if (historyProof.state === 'conflict') {
      throw new AppException({
        code: ProjectVersioningErrorCodes.gitQueryFailed,
        msg: historyProof.detail
      })
    }
    await compensateIfUnpublished(
      request.projectRoot,
      record,
      effects,
      appliedStageOids,
      error,
      request.backupBeforeRestore === true
    )
    if (request.advanceBaseline === true) {
      await markOperationRecord(request.projectRoot, record, { phase: 'compensated' }, effects)
    }
    throw asGitException(error, ProjectVersioningErrorCodes.gitUnavailable, '作品提交失败')
  }
}

async function runRecheck(request: LimitedCommitRequest, fresh: WorkBaseline): Promise<void> {
  try {
    await request.recheck(fresh)
  } catch (error) {
    if (error instanceof AppException) throw error
    throw asGitException(error, ProjectVersioningErrorCodes.gitQueryFailed, '提交前复核失败')
  }
}

function canAdvanceBaseline(record: OperationRecord): boolean {
  return record.phase === 'prepared' || record.phase === 'compensated'
}

function baselineConflict(): AppException {
  return new AppException({
    code: ErrorCodes.operationConflict,
    msg: '作品基线或目标文件已变化，已拒绝写入'
  })
}

function unknownResult(): AppException {
  return new AppException({
    code: ProjectVersioningErrorCodes.gitQueryFailed,
    msg: '作品提交结果尚未查明，已保留证据'
  })
}
