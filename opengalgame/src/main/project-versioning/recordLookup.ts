import { ErrorCodes } from '@common/errors/ErrorCodes'

import type { ProjectVersioningDependencies } from './contracts'
import { fail } from './rules'
import type { VersionOperationRecord } from './types'

export async function requireRecord(
  deps: ProjectVersioningDependencies,
  projectId: string,
  operationId: string
): Promise<VersionOperationRecord> {
  const record = await deps.records.read(projectId, operationId)
  if (!record || record.projectId !== projectId || record.operationId !== operationId) {
    fail(ErrorCodes.invalidRequest, '操作尚未准备')
  }
  return record
}
