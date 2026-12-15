import { ProjectVersioningErrorCodes } from '@common/errors/ProjectVersioningErrorCodes'

import type { ProjectVersioningDependencies } from './contracts'
import { fail, resolveVersionSettlement, toSettlement } from './rules'
import type { ReadVersionOperation, VersionSettlementResult, VersionTransactionView } from './types'

export async function readOperationSettlement(
  deps: ProjectVersioningDependencies,
  request: ReadVersionOperation
): Promise<VersionSettlementResult> {
  resolveVersionSettlement(null, request.operationId)
  const record = await deps.records.read(request.projectId, request.operationId)
  let snapshot: VersionTransactionView | null
  try {
    snapshot = await deps.transactions.readTransaction(request.projectId, request.operationId)
  } catch (error) {
    fail(ProjectVersioningErrorCodes.insufficientEvidence, '操作结果暂时无法核对', error)
  }
  if (snapshot && snapshot.operationId !== request.operationId) {
    fail(ProjectVersioningErrorCodes.operationOwnershipMismatch, '操作不属于当前工程')
  }
  return toSettlement(
    request.operationId,
    snapshot,
    record?.commitIntent?.contentFingerprint ?? null
  )
}
