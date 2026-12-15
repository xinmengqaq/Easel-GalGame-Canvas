import { OPERATION_ID_PATTERN } from '@shared/operationId'
import { ErrorCodes } from '@common/errors/ErrorCodes'
import { ProjectVersioningErrorCodes } from '@common/errors/ProjectVersioningErrorCodes'

import { fingerprintOf, requireMatchingRetentions } from './commitIntent'
import type { ProjectVersioningDependencies } from './contracts'
import { maintainQuietly } from './history'
import { requireRecord } from './recordLookup'
import {
  assertRepositoryPaths,
  fail,
  resolveCommitTransition,
  toVersionCommit,
  toDomainFact
} from './rules'
import type {
  CommitVersionOperation,
  VersionBoundRetention,
  VersionCommitExecution,
  VersionCommitIntent,
  VersionCommit,
  VersionOperationRecord,
  VersionTransactionView
} from './types'

export async function commitOperation(
  deps: ProjectVersioningDependencies,
  request: CommitVersionOperation,
  requirePreconditions: () => void | Promise<void>
): Promise<VersionCommit> {
  const record = await requireRecord(deps, request.projectId, request.operationId)
  if (request.baselineRef !== record.baselineRef) {
    fail(ErrorCodes.operationConflict, '作品基线与已准备操作不一致')
  }
  const fingerprint = fingerprintOf(request)
  const requestedPaths = request.input.changes.map((change) => change.relativePath)
  const snapshot = await readCommitSnapshot(deps, request.projectId, request.operationId)
  rejectChangedIntent(record, fingerprint, requestedPaths)
  if (
    record.commitIntent &&
    snapshot &&
    record.commitIntent.contentFingerprint !== snapshot.contentFingerprint
  ) {
    fail(ProjectVersioningErrorCodes.insufficientEvidence, '提交结果不明，不能重试')
  }
  const transition = resolveCommitTransition({
    operationId: request.operationId,
    contentFingerprint: fingerprint,
    requestedPaths,
    allowedPaths: record.changePaths,
    watchedPaths: record.watchedPaths,
    fact: snapshot ? toDomainFact(snapshot) : null
  })
  if (transition.kind === 'existing') {
    if (!snapshot) fail(ProjectVersioningErrorCodes.insufficientEvidence, '提交结果不明，不能重试')
    const existing = toVersionCommit(request.operationId, snapshot)
    await maintainQuietly(deps, request.projectId)
    return existing
  }

  assertRepositoryPaths(requestedPaths)
  const retentions = await deps.content.retain({
    projectId: request.projectId,
    operationId: request.operationId,
    fingerprint,
    input: request.input
  })
  requireMatchingRetentions(request.input, retentions)
  const intent = commitIntent(deps, record, fingerprint, request, retentions)
  await deps.records.bindCommitIntent(request.projectId, request.operationId, intent)

  let execution: VersionCommitExecution
  try {
    execution = await deps.transactions.commit({
      projectId: request.projectId,
      operationId: request.operationId,
      callerOperationId: request.callerOperationId,
      sourceModule: record.sourceModule,
      baselineRef: record.baselineRef,
      contentFingerprint: fingerprint,
      changes: retentions,
      scopeBaseline: request.scopeBaseline,
      backupBeforeRestore: record.sourceModule === 'project-files',
      verify: async (observation) => {
        if (
          request.scopeBaseline === undefined &&
          (observation.baseline.baselineRef !== record.baselineRef ||
            observation.baseline.revisionRef !== record.revisionRef)
        ) {
          fail(ErrorCodes.operationConflict, '作品基线或目标文件已变化，已拒绝写入')
        }
        if (
          observation.subsequentPaths.some(
            (path) => record.changePaths.includes(path) || record.watchedPaths.includes(path)
          )
        ) {
          fail(ErrorCodes.operationConflict, '作品基线或目标文件已变化，已拒绝写入')
        }
        const again = resolveCommitTransition({
          operationId: request.operationId,
          contentFingerprint: fingerprint,
          requestedPaths: retentions.map((change) => change.relativePath),
          allowedPaths: record.changePaths,
          watchedPaths: record.watchedPaths,
          fact: observation.transaction ? toDomainFact(observation.transaction) : null
        })
        if (again.kind === 'existing') return { action: 'reuse' }
        await requirePreconditions()
        return { action: 'publish' }
      }
    })
  } catch (error) {
    const recovered = await recoverCommit(
      deps,
      request.projectId,
      request.operationId,
      fingerprint,
      error
    )
    if (!recovered) throw error
    await maintainQuietly(deps, request.projectId)
    return recovered
  }
  if (execution.state === '待核对') {
    fail(ProjectVersioningErrorCodes.insufficientEvidence, '提交结果不明，不能重试')
  }
  await maintainQuietly(deps, request.projectId)
  return {
    operationId: request.operationId,
    state: execution.state,
    revisionRef: execution.revisionRef
  }
}

function rejectChangedIntent(
  record: VersionOperationRecord,
  fingerprint: string,
  requestedPaths: readonly string[]
): void {
  if (!record.commitIntent || record.commitIntent.contentFingerprint === fingerprint) return
  resolveCommitTransition({
    operationId: record.operationId,
    contentFingerprint: fingerprint,
    requestedPaths,
    allowedPaths: record.changePaths,
    watchedPaths: record.watchedPaths,
    fact: {
      operationId: record.operationId,
      contentFingerprint: record.commitIntent.contentFingerprint,
      state: '未提交'
    }
  })
}

function commitIntent(
  deps: ProjectVersioningDependencies,
  record: VersionOperationRecord,
  fingerprint: string,
  request: CommitVersionOperation,
  retentions: readonly VersionBoundRetention[]
): VersionCommitIntent {
  const historyId = record.commitIntent?.historyId ?? deps.nextId()
  if (!OPERATION_ID_PATTERN.test(historyId)) fail(ErrorCodes.invalidRequest, '历史身份不正确')
  return {
    contentFingerprint: fingerprint,
    historyId,
    saveMode: request.saveMode,
    contentSource: request.contentSource,
    title: request.title,
    summary: request.summary,
    retentions
  }
}

async function readCommitSnapshot(
  deps: ProjectVersioningDependencies,
  projectId: string,
  operationId: string
): Promise<VersionTransactionView | null> {
  try {
    return await deps.transactions.readTransaction(projectId, operationId)
  } catch (error) {
    fail(ProjectVersioningErrorCodes.insufficientEvidence, '提交结果不明，不能重试', error)
  }
}

async function recoverCommit(
  deps: ProjectVersioningDependencies,
  projectId: string,
  operationId: string,
  fingerprint: string,
  original: unknown
): Promise<VersionCommit | null> {
  let snapshot: VersionTransactionView | null
  try {
    snapshot = await deps.transactions.readTransaction(projectId, operationId)
  } catch (error) {
    fail(ProjectVersioningErrorCodes.insufficientEvidence, '提交结果不明，不能重试', error)
  }
  if (
    snapshot &&
    snapshot.contentFingerprint === fingerprint &&
    (snapshot.outcome.state === '已提交' || snapshot.outcome.state === '无变更')
  ) {
    return toVersionCommit(operationId, snapshot)
  }
  if (!snapshot || snapshot.outcome.state === '未提交') return null
  fail(ProjectVersioningErrorCodes.insufficientEvidence, '提交结果不明，不能重试', original)
}
