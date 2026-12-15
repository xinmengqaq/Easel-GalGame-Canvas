import type {
  CallerOperationState,
  EnsureDeclaredPathsRequest,
  InitializeBaselineRequest,
  VersionBaselineFact,
  VersionBoundRetention,
  VersionCallerOperationBinding,
  VersionCallerOperationLink,
  VersionCommitExecution,
  VersionCommitIntent,
  VersionCommitRequest,
  VersionHistoryBinding,
  VersionHistoryFact,
  VersionHistoryProjection,
  VersionClearMarker,
  VersionOperationRecord,
  VersionPreparedRecord,
  VersionReleaseRequest,
  VersionRetainRequest,
  VersionRollbackExecution,
  VersionRollbackRequest,
  VersionTransactionView
} from './types'

export type VersionTransactionGateway = {
  initializeBaseline(input: InitializeBaselineRequest): Promise<VersionBaselineFact>

  ensureDeclaredPaths(input: EnsureDeclaredPathsRequest): Promise<VersionBaselineFact>

  readBaseline(projectId: string): Promise<VersionBaselineFact | null>

  inspectDeclaredPaths(input: EnsureDeclaredPathsRequest): Promise<boolean>

  readTransaction(projectId: string, operationId: string): Promise<VersionTransactionView | null>

  commit(input: VersionCommitRequest): Promise<VersionCommitExecution>

  rollback(input: VersionRollbackRequest): Promise<VersionRollbackExecution>

  recoverProject(projectId: string, sourceModule: string): Promise<void>

  resolveCallerOperations(
    projectId: string,
    sourceModule: string,
    callerOperationIds: readonly string[]
  ): Promise<readonly { callerOperationId: string; state: CallerOperationState }[]>
}

export type VersionOperationRecordGateway = {
  bindPrepared(record: VersionPreparedRecord): Promise<void>

  read(projectId: string, operationId: string): Promise<VersionOperationRecord | null>

  bindCommitIntent(
    projectId: string,
    operationId: string,
    intent: VersionCommitIntent
  ): Promise<void>

  listByProject(projectId: string): Promise<readonly VersionOperationRecord[]>

  replaceRetentions(
    projectId: string,
    operationId: string,
    retentions: readonly VersionBoundRetention[]
  ): Promise<void>

  prepareOrClaimCaller(
    record: VersionPreparedRecord,
    callerOperationId: string
  ): Promise<VersionOperationRecord>

  bindCallerOperation(binding: VersionCallerOperationBinding): Promise<void>

  readCallerOperation(
    projectId: string,
    sourceModule: string,
    callerOperationId: string
  ): Promise<VersionCallerOperationLink | null>

  findCallerOperation(
    sourceModule: string,
    callerOperationId: string
  ): Promise<VersionCallerOperationLink | null>
}

export type VersionOperationRecordReadPort = {
  read(projectId: string, operationId: string): Promise<VersionOperationRecord | null>

  listCallerOperations(
    projectId: string,
    sourceModule: string
  ): Promise<readonly VersionCallerOperationLink[]>
}

export type VersionContentGateway = {
  retain(input: VersionRetainRequest): Promise<readonly VersionBoundRetention[]>

  release(input: VersionReleaseRequest): Promise<void>
}

export type VersionHistoryGateway = {
  readProjection(projectId: string): Promise<VersionHistoryProjection>

  writeProjection(projectId: string, entries: readonly VersionHistoryFact[]): Promise<void>

  markIncomplete(projectId: string): Promise<void>

  readClearMarkers(projectId: string): Promise<readonly VersionClearMarker[]>

  persistClearMarkers(projectId: string, historyIds: readonly string[]): Promise<void>

  resolveActive(projectId: string, historyId: string): Promise<VersionHistoryBinding | null>
}

export type ProjectVersioningDependencies = {
  readonly transactions: VersionTransactionGateway
  readonly records: VersionOperationRecordGateway
  readonly content: VersionContentGateway
  readonly history: VersionHistoryGateway
  readonly nextId: () => string
}
