import { ProjectVersioningErrorCodes } from '@common/errors/ProjectVersioningErrorCodes'

import type { ProjectVersioningDependencies } from './contracts'
import { assertDeclaredPaths, copyTarget, fail, requireOperationId } from './rules'
import { requireRecord } from './recordLookup'
import { readOperationSettlement } from './settlement'
import type {
  BindCallerVersionOperation,
  CallerOperationState,
  CallerVersionOperation,
  FindCallerVersionOperation,
  InitializeWorkBaseline,
  PrepareCallerVersionOperation,
  PrepareVersionOperation,
  PreparedVersionOperation,
  ReadCallerVersionOperation,
  ReadVersionOperation,
  WorkBaselineRef
} from './types'

export async function initializeBaseline(
  deps: ProjectVersioningDependencies,
  request: InitializeWorkBaseline
): Promise<WorkBaselineRef> {
  assertDeclaredPaths('baseline-scope', request.initialPaths, [])
  return deps.transactions.initializeBaseline({
    projectId: request.projectId,
    initialPaths: [...request.initialPaths]
  })
}

export function readWorkBaseline(
  deps: ProjectVersioningDependencies,
  projectId: string
): Promise<WorkBaselineRef | null> {
  return deps.transactions.readBaseline(projectId)
}

export async function prepareOperation(
  deps: ProjectVersioningDependencies,
  request: PrepareVersionOperation
): Promise<PreparedVersionOperation> {
  const targets = request.targets.map((target) => copyTarget(target))
  const operationId = deps.nextId()
  assertDeclaredPaths(operationId, request.changePaths, request.watchedPaths)
  const baseline = await deps.transactions.readBaseline(request.projectId)
  if (!baseline) {
    fail(ProjectVersioningErrorCodes.gitNoCommits, '工程还没有可靠作品基线')
  }
  await deps.records.bindPrepared({
    projectId: request.projectId,
    operationId,
    sourceModule: request.sourceModule,
    targets,
    changePaths: [...request.changePaths],
    watchedPaths: [...request.watchedPaths],
    baselineRef: baseline.baselineRef,
    revisionRef: baseline.revisionRef
  })
  return {
    operationId,
    baselineRef: baseline.baselineRef,
    revisionRef: baseline.revisionRef
  }
}

export async function bindCallerOperation(
  deps: ProjectVersioningDependencies,
  request: BindCallerVersionOperation
): Promise<void> {
  requireOperationId(request.callerOperationId)
  requireOperationId(request.operationId)
  await deps.records.bindCallerOperation({
    projectId: request.projectId,
    sourceModule: request.sourceModule,
    callerOperationId: request.callerOperationId,
    operationId: request.operationId,
    targets: request.targets.map((target) => copyTarget(target)),
    changePaths: [...request.changePaths],
    watchedPaths: [...request.watchedPaths]
  })
}

export function readCallerOperation(
  deps: ProjectVersioningDependencies,
  request: ReadCallerVersionOperation
): Promise<CallerVersionOperation | null> {
  return deps.records.readCallerOperation(
    request.projectId,
    request.sourceModule,
    request.callerOperationId
  )
}

export function findCallerOperation(
  deps: ProjectVersioningDependencies,
  request: FindCallerVersionOperation
): Promise<CallerVersionOperation | null> {
  return deps.records.findCallerOperation(request.sourceModule, request.callerOperationId)
}

export async function prepareOrClaimCallerOperation(
  deps: ProjectVersioningDependencies,
  request: PrepareCallerVersionOperation
): Promise<PreparedVersionOperation> {
  requireOperationId(request.callerOperationId)
  const targets = request.targets.map((target) => copyTarget(target))
  const operationId = deps.nextId()
  assertDeclaredPaths(operationId, request.changePaths, request.watchedPaths)
  const baseline = await deps.transactions.readBaseline(request.projectId)
  if (!baseline) {
    fail(ProjectVersioningErrorCodes.gitNoCommits, '工程还没有可靠作品基线')
  }
  const record = await deps.records.prepareOrClaimCaller(
    {
      projectId: request.projectId,
      operationId,
      sourceModule: request.sourceModule,
      targets,
      changePaths: [...request.changePaths],
      watchedPaths: [...request.watchedPaths],
      baselineRef: baseline.baselineRef,
      revisionRef: baseline.revisionRef
    },
    request.callerOperationId
  )
  return {
    operationId: record.operationId,
    baselineRef: record.baselineRef,
    revisionRef: record.revisionRef
  }
}

export async function readPreparedOperation(
  deps: ProjectVersioningDependencies,
  request: ReadVersionOperation
): Promise<PreparedVersionOperation> {
  const record = await requireRecord(deps, request.projectId, request.operationId)
  return {
    operationId: record.operationId,
    baselineRef: record.baselineRef,
    revisionRef: record.revisionRef
  }
}

export function recoverProject(
  deps: ProjectVersioningDependencies,
  projectId: string,
  sourceModule: string
): Promise<void> {
  return deps.transactions.recoverProject(projectId, sourceModule)
}

export async function readCallerIdentity(
  deps: ProjectVersioningDependencies,
  projectId: string,
  sourceModule: string,
  callerOperationId: string
): Promise<{
  operationId: string
  state: CallerOperationState
  contentFingerprint: string | null
} | null> {
  requireOperationId(callerOperationId)
  const records = (await deps.records.listByProject(projectId)).filter(
    (record) =>
      record.sourceModule === sourceModule && record.callerOperationId === callerOperationId
  )
  if (records.length > 1) {
    fail(ProjectVersioningErrorCodes.gitQueryFailed, '同一 caller 对应多个版本意图')
  }
  const record = records[0]
  if (!record) return null
  let state: CallerOperationState = 'pending'
  try {
    const settlement = await readOperationSettlement(deps, {
      projectId,
      operationId: record.operationId
    })
    if (settlement.state === '已提交' || settlement.state === '无变更') state = 'committed'
    else if (settlement.state === '未提交') state = 'notCommitted'
  } catch {
    state = 'pending'
  }
  return {
    operationId: record.operationId,
    state,
    contentFingerprint: record.commitIntent?.contentFingerprint ?? null
  }
}

export async function resolveCallerOperations(
  deps: ProjectVersioningDependencies,
  projectId: string,
  sourceModule: string,
  callerOperationIds: readonly string[]
): Promise<readonly { callerOperationId: string; state: CallerOperationState }[]> {
  for (const callerOperationId of callerOperationIds) requireOperationId(callerOperationId)
  return deps.transactions.resolveCallerOperations(projectId, sourceModule, [
    ...new Set(callerOperationIds)
  ])
}
