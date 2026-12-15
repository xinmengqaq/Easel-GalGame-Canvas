import { ErrorCodes } from '@common/errors/ErrorCodes'
import { ProjectVersioningErrorCodes } from '@common/errors/ProjectVersioningErrorCodes'

import type { ProjectVersioningDependencies } from './contracts'
import { maintainQuietly } from './history'
import { requireRecord } from './recordLookup'
import { fail, resolveRollbackTransition, toVersionRollback, toRollbackFact } from './rules'
import type {
  RollbackVersionOperation,
  VersionRollbackExecution,
  VersionRollback,
  VersionTransactionView
} from './types'

export async function rollbackOperation(
  deps: ProjectVersioningDependencies,
  request: RollbackVersionOperation
): Promise<VersionRollback> {
  const record = await requireRecord(deps, request.projectId, request.operationId)
  const backupBeforeRestore = record.sourceModule === 'project-files'
  const snapshot = await readRollbackSnapshot(deps, request.projectId, request.operationId)
  const transition = resolveRollbackTransition({
    operationId: request.operationId,
    requestedPaths: record.changePaths,
    ownedPaths: record.changePaths,
    fact: toRollbackFact(snapshot)
  })
  if (transition.kind === 'existing') {
    const existing = toVersionRollback(request.operationId, snapshot)
    await maintainQuietly(deps, request.projectId)
    return existing
  }

  let execution: VersionRollbackExecution
  try {
    execution = await deps.transactions.rollback({
      projectId: request.projectId,
      operationId: request.operationId,
      ownedPaths: [...record.changePaths],
      backupBeforeRestore,
      verify: async (observation) => {
        if (!backupBeforeRestore && observation.subsequentPaths.length > 0) {
          fail(ErrorCodes.operationConflict, '目标路径已有后续修改，已拒绝回退')
        }
        const again = resolveRollbackTransition({
          operationId: request.operationId,
          requestedPaths: record.changePaths,
          ownedPaths: record.changePaths,
          fact: toRollbackFact(observation.transaction)
        })
        if (again.kind === 'existing') return { action: 'reuse' }
        return { action: 'publish' }
      }
    })
  } catch (error) {
    const recovered = await recoverRollback(deps, request.projectId, request.operationId, error)
    if (!recovered) throw error
    await maintainQuietly(deps, request.projectId)
    return recovered
  }
  if (execution.state === '待核对') {
    fail(ProjectVersioningErrorCodes.insufficientEvidence, '回退结果不明，不能再次回退')
  }
  await maintainQuietly(deps, request.projectId)
  return {
    operationId: request.operationId,
    state: '已回退',
    revisionRef: execution.revisionRef
  }
}

async function readRollbackSnapshot(
  deps: ProjectVersioningDependencies,
  projectId: string,
  operationId: string
): Promise<VersionTransactionView | null> {
  try {
    return await deps.transactions.readTransaction(projectId, operationId)
  } catch (error) {
    fail(ProjectVersioningErrorCodes.insufficientEvidence, '回退结果不明，不能再次回退', error)
  }
}

async function recoverRollback(
  deps: ProjectVersioningDependencies,
  projectId: string,
  operationId: string,
  original: unknown
): Promise<VersionRollback | null> {
  let snapshot: VersionTransactionView | null
  try {
    snapshot = await deps.transactions.readTransaction(projectId, operationId)
  } catch (error) {
    fail(ProjectVersioningErrorCodes.insufficientEvidence, '回退结果不明，不能再次回退', error)
  }
  if (snapshot?.outcome.state === '已回退') return toVersionRollback(operationId, snapshot)
  if (
    !snapshot ||
    snapshot.outcome.state === '已提交' ||
    snapshot.outcome.state === '待回退' ||
    snapshot.outcome.state === '未提交' ||
    snapshot.outcome.state === '无变更'
  ) {
    return null
  }
  fail(ProjectVersioningErrorCodes.insufficientEvidence, '回退结果不明，不能再次回退', original)
}
