import { ErrorCodes } from '@common/errors/ErrorCodes'
import type { ProjectVersioningDependencies } from '@main/project-versioning/contracts'
import { commitOperation } from '@main/project-versioning/commitOperation'
import {
  bindCallerOperation,
  findCallerOperation,
  initializeBaseline,
  prepareOperation,
  prepareOrClaimCallerOperation,
  readCallerIdentity,
  readCallerOperation,
  readPreparedOperation,
  readWorkBaseline,
  recoverProject,
  resolveCallerOperations
} from '@main/project-versioning/operations'
import {
  clearHistory,
  listHistory,
  pruneOperationRecords,
  undoHistoryEntry
} from '@main/project-versioning/history'
import { rollbackOperation } from '@main/project-versioning/rollbackOperation'
import {
  copyTarget,
  fail,
  requireCommitScope,
  requireContentSource,
  requireFileChange,
  requireOperationId,
  requireSaveMode,
  requireText
} from '@main/project-versioning/rules'
import { readOperationSettlement } from '@main/project-versioning/settlement'
import type {
  BindCallerVersionOperation,
  CallerOperationState,
  CallerVersionOperation,
  CommitVersionOperation,
  FindCallerVersionOperation,
  InitializeWorkBaseline,
  PrepareCallerVersionOperation,
  PrepareVersionOperation,
  PreparedVersionOperation,
  PruneVersionRecords,
  ReadCallerVersionOperation,
  ReadVersionOperation,
  RollbackVersionOperation,
  VersionCommit,
  VersionRollback,
  VersionSettlementResult,
  WorkBaselineRef
} from '@main/project-versioning/types'
import type {
  ClearVersionHistory,
  ListVersionHistory,
  UndoVersionHistory,
  VersionHistoryClear,
  VersionHistoryPage,
  VersionHistoryUndo
} from '@shared/project-versioning'

export class ManageProjectVersioning {
  constructor(private readonly deps: ProjectVersioningDependencies) {}

  async initializeBaseline(request: InitializeWorkBaseline): Promise<WorkBaselineRef> {
    requireText(request.projectId, '工程身份不正确')
    return initializeBaseline(this.deps, request)
  }

  async readWorkBaseline(projectId: string): Promise<WorkBaselineRef | null> {
    requireText(projectId, '工程身份不正确')
    return readWorkBaseline(this.deps, projectId)
  }

  async prepareOperation(request: PrepareVersionOperation): Promise<PreparedVersionOperation> {
    requireText(request.projectId, '工程身份不正确')
    requireText(request.sourceModule, '来源模块不正确')
    return prepareOperation(this.deps, request)
  }

  async bindCallerOperation(request: BindCallerVersionOperation): Promise<void> {
    requireText(request.projectId, '工程身份不正确')
    requireText(request.sourceModule, '来源模块不正确')
    requireOperationId(request.callerOperationId)
    requireOperationId(request.operationId)
    return bindCallerOperation(this.deps, request)
  }

  async readCallerOperation(
    request: ReadCallerVersionOperation
  ): Promise<CallerVersionOperation | null> {
    requireText(request.projectId, '工程身份不正确')
    requireText(request.sourceModule, '来源模块不正确')
    return readCallerOperation(this.deps, request)
  }

  async findCallerOperation(
    request: FindCallerVersionOperation
  ): Promise<CallerVersionOperation | null> {
    requireText(request.sourceModule, '来源模块不正确')
    return findCallerOperation(this.deps, request)
  }

  async prepareOrClaimCallerOperation(
    request: PrepareCallerVersionOperation
  ): Promise<PreparedVersionOperation> {
    requireText(request.projectId, '工程身份不正确')
    requireText(request.sourceModule, '来源模块不正确')
    requireOperationId(request.callerOperationId)
    return prepareOrClaimCallerOperation(this.deps, request)
  }

  async readPreparedOperation(
    request: ReadVersionOperation
  ): Promise<PreparedVersionOperation> {
    requireText(request.projectId, '工程身份不正确')
    return readPreparedOperation(this.deps, request)
  }

  async commitOperation(
    request: CommitVersionOperation,
    requirePreconditions: () => void | Promise<void>
  ): Promise<VersionCommit> {
    this.requireCommitRequest(request)
    return commitOperation(this.deps, request, requirePreconditions)
  }

  recoverProject(projectId: string, sourceModule: string): Promise<void> {
    requireText(projectId, '工程身份不正确')
    requireText(sourceModule, '来源模块不正确')
    return recoverProject(this.deps, projectId, sourceModule)
  }

  async readCallerIdentity(
    projectId: string,
    sourceModule: string,
    callerOperationId: string
  ): Promise<{
    operationId: string
    state: CallerOperationState
    contentFingerprint: string | null
  } | null> {
    requireText(projectId, '工程身份不正确')
    requireText(sourceModule, '来源模块不正确')
    requireOperationId(callerOperationId)
    return readCallerIdentity(this.deps, projectId, sourceModule, callerOperationId)
  }

  async resolveCallerOperations(
    projectId: string,
    sourceModule: string,
    callerOperationIds: readonly string[]
  ): Promise<readonly { callerOperationId: string; state: CallerOperationState }[]> {
    requireText(projectId, '工程身份不正确')
    requireText(sourceModule, '来源模块不正确')
    for (const callerOperationId of callerOperationIds) requireOperationId(callerOperationId)
    return resolveCallerOperations(this.deps, projectId, sourceModule, callerOperationIds)
  }

  async readOperationSettlement(request: ReadVersionOperation): Promise<VersionSettlementResult> {
    requireText(request.projectId, '工程身份不正确')
    return readOperationSettlement(this.deps, request)
  }

  async rollbackOperation(request: RollbackVersionOperation): Promise<VersionRollback> {
    requireText(request.projectId, '工程身份不正确')
    return rollbackOperation(this.deps, request)
  }

  async listHistory(request: ListVersionHistory): Promise<VersionHistoryPage> {
    requireText(request.projectId, '工程身份不正确')
    if (!Number.isInteger(request.pageSize) || request.pageSize < 1) {
      fail(ErrorCodes.invalidRequest, '历史分页不正确')
    }
    if (request.cursor !== undefined) requireText(request.cursor, '历史游标不正确')
    if (request.sourceModule !== undefined) requireText(request.sourceModule, '来源模块不正确')
    if (request.target !== undefined) copyTarget(request.target)
    if (request.saveMode !== undefined) requireSaveMode(request.saveMode)
    if (request.contentSource !== undefined) requireContentSource(request.contentSource)
    return listHistory(this.deps, request)
  }

  async undoHistoryEntry(request: UndoVersionHistory): Promise<VersionHistoryUndo> {
    requireText(request.projectId, '工程身份不正确')
    requireText(request.historyId, '历史条目不正确')
    return undoHistoryEntry(this.deps, request)
  }

  async clearHistory(request: ClearVersionHistory): Promise<VersionHistoryClear> {
    requireText(request.projectId, '工程身份不正确')
    return clearHistory(this.deps, request)
  }

  async pruneOperationRecords(request: PruneVersionRecords): Promise<void> {
    requireText(request.projectId, '工程身份不正确')
    return pruneOperationRecords(this.deps, request.projectId)
  }

  private requireCommitRequest(request: CommitVersionOperation): void {
    requireText(request.projectId, '工程身份不正确')
    requireOperationId(request.operationId)
    requireText(request.baselineRef, '基线身份不正确')
    requireText(request.title, '操作名称不正确')
    requireText(request.summary, '操作摘要不正确')
    requireSaveMode(request.saveMode)
    requireContentSource(request.contentSource)
    if (request.input.kind === 'files') {
      if (request.scopeBaseline !== undefined) {
        fail(ErrorCodes.invalidRequest, '合并提交只用于不可变候选')
      }
      for (const change of request.input.changes) requireFileChange(change)
      return
    }
    if (request.input.kind === 'candidate') {
      requireText(request.input.candidateRef, '候选引用不正确')
      requireCommitScope(
        request.scopeBaseline,
        request.input.changes.map((change) => change.relativePath)
      )
      return
    }
    fail(ErrorCodes.invalidRequest, '提交内容不正确')
  }
}
