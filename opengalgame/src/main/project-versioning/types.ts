import type {
  VersionContentSource,
  VersionSaveMode,
  VersionTarget
} from '@shared/project-versioning'

export type InitializeWorkBaseline = {
  projectId: string
  initialPaths: readonly string[]
}

export type PrepareVersionOperation = {
  projectId: string
  sourceModule: string
  targets: readonly VersionTarget[]
  changePaths: readonly string[]
  watchedPaths: readonly string[]
}

export type PrepareCallerVersionOperation = PrepareVersionOperation & {
  callerOperationId: string
}

export type BindCallerVersionOperation = {
  projectId: string
  sourceModule: string
  callerOperationId: string
  operationId: string
  targets: readonly VersionTarget[]
  changePaths: readonly string[]
  watchedPaths: readonly string[]
}

export type ReadCallerVersionOperation = {
  projectId: string
  sourceModule: string
  callerOperationId: string
}

export type FindCallerVersionOperation = {
  sourceModule: string
  callerOperationId: string
}

export type VersionScopeBaselineInput = {
  revisionRef: string
  paths: readonly {
    relativePath: string
    worktree: string | null
    stage: string | null
  }[]
}

export type CommitVersionOperation = {
  projectId: string
  operationId: string
  callerOperationId?: string
  baselineRef: string
  input: FileChangesInput | ImmutableCandidateInput
  scopeBaseline?: VersionScopeBaselineInput
  saveMode: VersionSaveMode
  contentSource: VersionContentSource
  title: string
  summary: string
}

export type ReadVersionOperation = {
  projectId: string
  operationId: string
}

export type RollbackVersionOperation = {
  projectId: string
  operationId: string
}

export type PruneVersionRecords = {
  projectId: string
}

export type FileChangesInput = {
  kind: 'files'
  changes: readonly VersionFileChange[]
}

export type ImmutableCandidateInput = {
  kind: 'candidate'
  candidateRef: string
  changes: readonly VersionPathChange[]
}

export type VersionPathChange = {
  relativePath: string
  action: 'add' | 'modify' | 'delete'
}

export type VersionFileChange =
  | {
      relativePath: string
      action: 'add' | 'modify'
      content: VersionContentInput
    }
  | {
      relativePath: string
      action: 'delete'
    }

export type VersionContentInput =
  { kind: 'bytes'; bytes: Uint8Array } | { kind: 'prepared'; contentRef: string }

export type WorkBaselineRef = {
  baselineRef: string
  revisionRef: string
}

export type PreparedVersionOperation = {
  operationId: string
  baselineRef: string
  revisionRef: string
}

export type CallerVersionOperation = {
  projectId: string
  sourceModule: string
  callerOperationId: string
  operationId: string
  state: 'pending' | 'notStarted' | 'committed' | 'notCommitted'
}

export type VersionCommit = {
  operationId: string
  state: '已提交' | '无变更'
  revisionRef: string
}

export type CallerOperationState = 'pending' | 'notStarted' | 'committed' | 'notCommitted'

export type VersionSettlementResult = { operationId: string } & (
  | { state: '已提交'; revisionRef: string }
  | { state: '无变更'; revisionRef: string }
  | { state: '未提交' }
  | { state: '待回退'; revisionRef: string }
  | { state: '已回退'; originalRevisionRef: string; revisionRef: string }
  | { state: '待核对' }
)

export type VersionRollback = {
  operationId: string
  state: '已回退'
  revisionRef: string
}

export type VersionProtocolState = '已提交' | '无变更' | '未提交' | '待回退' | '已回退' | '待核对'

export type VersionTransactionFact = {
  readonly operationId: string
  readonly contentFingerprint: string
  readonly state: VersionProtocolState
}

export type VersionBoundRetention = {
  readonly relativePath: string
  readonly action: 'add' | 'modify' | 'delete'
  readonly retentionRef: string | null
}

export type VersionRetainRequest = {
  readonly projectId: string
  readonly operationId: string
  readonly fingerprint: string
  readonly input: FileChangesInput | ImmutableCandidateInput
}

export type VersionReleaseRequest = {
  readonly projectId: string
  readonly operationId: string
  readonly retentionRefs: readonly string[]
}

export type VersionHistoryFact = {
  readonly historyId: string
  readonly projectId: string
  readonly operationId: string
  readonly sourceModule: string
  readonly targets: readonly VersionTarget[]
  readonly saveMode: VersionSaveMode
  readonly contentSource: VersionContentSource
  readonly title: string
  readonly summary: string
  readonly createdAt: string
  readonly state: '已提交' | '已回退'
  readonly canUndo: boolean
  readonly canClear: boolean
}

export type VersionHistoryProjection = {
  readonly complete: boolean
  readonly entries: readonly VersionHistoryFact[]
}

export type VersionClearMarker = {
  readonly projectId: string
  readonly historyId: string
}

export type VersionHistoryBinding = {
  readonly operationId: string
}

export type VersionCallerOperationState = 'pending' | 'notStarted' | 'committed' | 'notCommitted'

export type VersionPreparedRecord = {
  readonly projectId: string
  readonly operationId: string
  readonly sourceModule: string
  readonly targets: readonly VersionTarget[]
  readonly changePaths: readonly string[]
  readonly watchedPaths: readonly string[]
  readonly baselineRef: string
  readonly revisionRef: string
}

export type VersionCommitIntent = {
  readonly contentFingerprint: string
  readonly historyId: string
  readonly saveMode: VersionSaveMode
  readonly contentSource: VersionContentSource
  readonly title: string
  readonly summary: string
  readonly retentions: readonly VersionBoundRetention[]
}

export type VersionOperationRecord = VersionPreparedRecord & {
  readonly commitIntent: VersionCommitIntent | null
  readonly callerOperationId?: string
}

export type VersionCallerOperationBinding = {
  readonly projectId: string
  readonly sourceModule: string
  readonly callerOperationId: string
  readonly operationId: string
  readonly targets: readonly VersionTarget[]
  readonly changePaths: readonly string[]
  readonly watchedPaths: readonly string[]
}

export type VersionCallerOperationLink = {
  readonly projectId: string
  readonly sourceModule: string
  readonly callerOperationId: string
  readonly operationId: string
  readonly state: VersionCallerOperationState
}

export type VersionBaselineFact = {
  readonly baselineRef: string
  readonly revisionRef: string
}

export type VersionTransactionView = {
  readonly operationId: string
  readonly contentFingerprint: string
  readonly outcome: VersionTransactionOutcome
}

export type VersionTransactionOutcome =
  | {
      readonly state: '已提交'
      readonly revisionRef: string
      readonly changedAt: string
    }
  | {
      readonly state: '无变更'
      readonly revisionRef: string
      readonly changedAt: string
    }
  | { readonly state: '未提交' }
  | {
      readonly state: '待回退'
      readonly revisionRef: string
      readonly changedAt: string
    }
  | {
      readonly state: '已回退'
      readonly originalRevisionRef: string
      readonly revisionRef: string
      readonly changedAt: string
    }
  | { readonly state: '待核对' }

export type VersionCommitObservation = {
  readonly baseline: VersionBaselineFact
  readonly subsequentPaths: readonly string[]
  readonly transaction: VersionTransactionView | null
}

export type VersionRollbackObservation = {
  readonly subsequentPaths: readonly string[]
  readonly transaction: VersionTransactionView | null
}

export type VersionBoundaryDecision = { readonly action: 'publish' } | { readonly action: 'reuse' }

export type VersionLimitedChange = {
  readonly relativePath: string
  readonly action: 'add' | 'modify' | 'delete'
  readonly retentionRef: string | null
}

export type InitializeBaselineRequest = {
  readonly projectId: string
  readonly initialPaths: readonly string[]
}

export type EnsureDeclaredPathsRequest = {
  readonly projectId: string
  readonly paths: readonly string[]
}

export type VersionCommitRequest = {
  readonly projectId: string
  readonly operationId: string
  readonly callerOperationId?: string
  readonly sourceModule: string
  readonly baselineRef: string
  readonly contentFingerprint: string
  readonly changes: readonly VersionLimitedChange[]
  readonly scopeBaseline?: VersionScopeBaseline
  readonly verify: (observation: VersionCommitObservation) => Promise<VersionBoundaryDecision>
  readonly backupBeforeRestore?: boolean
}

export type VersionScopeBaseline = {
  readonly revisionRef: string
  readonly paths: readonly {
    readonly relativePath: string
    readonly worktree: string | null
    readonly stage: string | null
  }[]
}

export type VersionCommitExecution =
  | {
      readonly state: '已提交'
      readonly revisionRef: string
      readonly changedAt: string
    }
  | {
      readonly state: '无变更'
      readonly revisionRef: string
      readonly changedAt: string
    }
  | { readonly state: '待核对' }

export type VersionRollbackRequest = {
  readonly projectId: string
  readonly operationId: string
  readonly ownedPaths: readonly string[]
  readonly verify: (observation: VersionRollbackObservation) => Promise<VersionBoundaryDecision>
  readonly backupBeforeRestore?: boolean
}

export type VersionRollbackExecution =
  | {
      readonly state: '已回退'
      readonly originalRevisionRef: string
      readonly revisionRef: string
      readonly changedAt: string
    }
  | { readonly state: '待核对' }
