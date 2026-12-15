import { OPERATION_ID_PATTERN } from '@shared/operationId'
import { AppException } from '@common/errors/AppException'
import { ErrorCodes } from '@common/errors/ErrorCodes'
import { ProjectVersioningErrorCodes } from '@common/errors/ProjectVersioningErrorCodes'
import type {
  VersionContentSource,
  VersionSaveMode,
  VersionTarget
} from '@shared/project-versioning'

import type {
  VersionCommitExecution,
  VersionProtocolState,
  VersionRollbackExecution,
  VersionScopeBaselineInput,
  VersionTransactionFact,
  VersionTransactionView,
  VersionCommit,
  VersionFileChange,
  VersionRollback,
  VersionSettlementResult
} from './types'

const FINGERPRINT_PATTERN = /^[^\s]{1,256}$/u
const COMMIT_PATTERN = /^[0-9a-f]{40}$/u
const DIGEST_PATTERN = /^[0-9a-f]{64}$/u

export function requireOperationId(operationId: string): string {
  if (typeof operationId !== 'string' || !OPERATION_ID_PATTERN.test(operationId)) {
    throw new AppException({
      code: ProjectVersioningErrorCodes.invalidOperationIdentity,
      msg: '操作身份不正确'
    })
  }
  return operationId
}

export function requireContentFingerprint(contentFingerprint: string): string {
  if (typeof contentFingerprint !== 'string' || !FINGERPRINT_PATTERN.test(contentFingerprint)) {
    throw new AppException({
      code: ProjectVersioningErrorCodes.invalidContentFingerprint,
      msg: '内容指纹不正确'
    })
  }
  return contentFingerprint
}

export function requireOwnedFact(
  operationId: string,
  fact: VersionTransactionFact
): VersionTransactionFact {
  requireOperationId(fact.operationId)
  if (fact.operationId !== operationId) {
    throw new AppException({
      code: ProjectVersioningErrorCodes.operationOwnershipMismatch,
      msg: '操作事实不属于当前操作'
    })
  }
  requireContentFingerprint(fact.contentFingerprint)
  return fact
}

export function requireOwnedPaths(
  requestedPaths: readonly string[],
  allowedPaths: readonly string[],
  watchedPaths: readonly string[] = []
): void {
  const allowed = uniquePaths(allowedPaths, '声明路径不正确')
  const watched = new Set(uniquePaths(watchedPaths, '观察路径不正确'))
  const requested = uniquePaths(requestedPaths, '请求路径不正确')
  for (const path of requested) {
    if (watched.has(path)) {
      throw new AppException({
        code: ProjectVersioningErrorCodes.watchedPathNotWritable,
        msg: '观察路径不能写入'
      })
    }
    if (!allowed.has(path)) {
      throw new AppException({
        code: ProjectVersioningErrorCodes.pathOutOfScope,
        msg: '请求路径超出本操作范围'
      })
    }
  }
}

export type CommitTransition =
  | { readonly kind: 'continue' }
  | {
      readonly kind: 'existing'
      readonly state: Extract<VersionProtocolState, '已提交' | '无变更'>
    }

export function resolveCommitTransition(input: {
  readonly operationId: string
  readonly contentFingerprint: string
  readonly requestedPaths: readonly string[]
  readonly allowedPaths: readonly string[]
  readonly watchedPaths?: readonly string[]
  readonly fact: VersionTransactionFact | null
}): CommitTransition {
  const operationId = requireOperationId(input.operationId)
  const contentFingerprint = requireContentFingerprint(input.contentFingerprint)
  requireOwnedPaths(input.requestedPaths, input.allowedPaths, input.watchedPaths ?? [])
  if (input.fact === null) return { kind: 'continue' }

  const fact = requireOwnedFact(operationId, input.fact)
  if (fact.contentFingerprint !== contentFingerprint) {
    throw new AppException({
      code: ProjectVersioningErrorCodes.contentFingerprintConflict,
      msg: '同一操作不能更换内容'
    })
  }
  if (fact.state === '已提交' || fact.state === '无变更') {
    return { kind: 'existing', state: fact.state }
  }
  if (fact.state === '未提交') return { kind: 'continue' }
  throw new AppException({
    code: ProjectVersioningErrorCodes.illegalStateTransition,
    msg: fact.state === '待核对' ? '操作证据不足，不能继续提交' : '当前操作状态不能继续提交'
  })
}

export type RollbackTransition =
  { readonly kind: 'continue' } | { readonly kind: 'existing'; readonly state: '已回退' }

export function resolveRollbackTransition(input: {
  readonly operationId: string
  readonly requestedPaths: readonly string[]
  readonly ownedPaths: readonly string[]
  readonly fact: VersionTransactionFact | null
}): RollbackTransition {
  const operationId = requireOperationId(input.operationId)
  requireOwnedPaths(input.requestedPaths, input.ownedPaths)
  if (input.fact === null) {
    throw new AppException({
      code: ProjectVersioningErrorCodes.insufficientEvidence,
      msg: '缺少回退事实，不能回退'
    })
  }
  const fact = requireOwnedFact(operationId, input.fact)
  if (fact.state === '已回退') return { kind: 'existing', state: '已回退' }
  if (fact.state === '待回退') return { kind: 'continue' }
  if (fact.state === '待核对') {
    throw new AppException({
      code: ProjectVersioningErrorCodes.insufficientEvidence,
      msg: '操作证据不足，不能回退'
    })
  }
  throw new AppException({
    code: ProjectVersioningErrorCodes.illegalStateTransition,
    msg: '当前操作状态不能回退'
  })
}

export function resolveVersionSettlement(
  fact: VersionTransactionFact | null,
  operationId?: string
): VersionProtocolState {
  if (fact === null) {
    if (operationId !== undefined) requireOperationId(operationId)
    return '待核对'
  }
  requireOwnedFact(operationId ?? fact.operationId, fact)
  return fact.state
}

export function assertRepositoryPaths(paths: readonly string[]): void {
  for (const path of paths) {
    if (path.startsWith('/') || path.startsWith('\\') || /^[A-Za-z]:/u.test(path)) {
      fail(ProjectVersioningErrorCodes.pathOutOfScope, '路径必须位于工程内')
    }
    if (
      path
        .split('/')
        .some((part) => part === '' || part === '.' || part === '..' || part === '.git')
    ) {
      fail(ProjectVersioningErrorCodes.pathOutOfScope, '路径必须位于工程内')
    }
  }
}

export function requireCommitScope(
  scope: VersionScopeBaselineInput | undefined,
  changePaths: readonly string[]
): void {
  if (scope === undefined) return
  if (!COMMIT_PATTERN.test(scope.revisionRef))
    fail(ErrorCodes.invalidRequest, '候选生成时修订不正确')
  if (scope.paths.length === 0) fail(ErrorCodes.invalidRequest, '候选写集基点为空')
  const declared = new Set(changePaths)
  const seen = new Set<string>()
  for (const path of scope.paths) {
    requireText(path.relativePath, '候选写集基点路径不正确')
    assertRepositoryPaths([path.relativePath])
    if (seen.has(path.relativePath)) fail(ErrorCodes.invalidRequest, '候选写集基点路径重复')
    seen.add(path.relativePath)
    if (!declared.has(path.relativePath))
      fail(ErrorCodes.invalidRequest, '候选写集基点超出声明范围')
    for (const digest of [path.worktree, path.stage]) {
      if (digest !== null && !DIGEST_PATTERN.test(digest)) {
        fail(ErrorCodes.invalidRequest, '候选写集基点摘要不正确')
      }
    }
  }
  if (seen.size !== declared.size) fail(ErrorCodes.invalidRequest, '候选写集基点未覆盖声明范围')
}

export function assertDeclaredPaths(
  operationId: string,
  changePaths: readonly string[],
  watchedPaths: readonly string[]
): void {
  requireOperationId(operationId)
  requireOwnedPaths(changePaths, changePaths, watchedPaths)
  assertRepositoryPaths(changePaths)
  assertRepositoryPaths(watchedPaths)
}

export function copyTarget(target: VersionTarget): VersionTarget {
  requireText(target.kind, '业务目标不正确')
  requireText(target.id, '业务目标不正确')
  return { kind: target.kind, id: target.id }
}

export function requireFileChange(change: VersionFileChange): void {
  if (change.action === 'delete') return
  if (change.content.kind === 'bytes') {
    if (!(change.content.bytes instanceof Uint8Array)) {
      fail(ErrorCodes.invalidRequest, '文件内容不正确')
    }
    return
  }
  if (change.content.kind === 'prepared') {
    requireText(change.content.contentRef, '内容引用不正确')
    return
  }
  fail(ErrorCodes.invalidRequest, '文件内容不正确')
}

export function requireSaveMode(value: string): asserts value is VersionSaveMode {
  if (value !== 'manual' && value !== 'system') fail(ErrorCodes.invalidRequest, '保存方式不正确')
}

export function requireContentSource(value: string): asserts value is VersionContentSource {
  if (value !== 'operation' && value !== 'ai') fail(ErrorCodes.invalidRequest, '内容来源不正确')
}

export function requireText(value: string, message: string): void {
  if (typeof value !== 'string' || value.trim() === '' || value !== value.trim()) {
    fail(ErrorCodes.invalidRequest, message)
  }
}

export function fail(code: number, msg: string, cause?: unknown): never {
  throw new AppException({ code, msg, cause })
}

export function toRollbackFact(view: VersionTransactionView | null): VersionTransactionFact | null {
  if (!view) return null
  return {
    operationId: view.operationId,
    contentFingerprint: view.contentFingerprint,
    state: view.outcome.state === '已提交' ? '待回退' : view.outcome.state
  }
}

export function toDomainFact(view: VersionTransactionView): VersionTransactionFact {
  return {
    operationId: view.operationId,
    contentFingerprint: view.contentFingerprint,
    state: view.outcome.state
  }
}

export function toSettlement(
  operationId: string,
  view: VersionTransactionView | null,
  intentFingerprint: string | null
): VersionSettlementResult {
  if (!view || (intentFingerprint !== null && intentFingerprint !== view.contentFingerprint)) {
    resolveVersionSettlement(null, operationId)
    return { operationId, state: '待核对' }
  }
  const state = resolveVersionSettlement(toDomainFact(view), operationId)
  if (state !== view.outcome.state) return { operationId, state: '待核对' }
  switch (view.outcome.state) {
    case '已提交':
    case '无变更':
    case '待回退':
      return { operationId, state: view.outcome.state, revisionRef: view.outcome.revisionRef }
    case '已回退':
      return {
        operationId,
        state: '已回退',
        originalRevisionRef: view.outcome.originalRevisionRef,
        revisionRef: view.outcome.revisionRef
      }
    case '未提交':
      return { operationId, state: '未提交' }
    case '待核对':
      return { operationId, state: '待核对' }
  }
}

export function toVersionCommit(operationId: string, view: VersionTransactionView): VersionCommit {
  if (view.outcome.state !== '已提交' && view.outcome.state !== '无变更') {
    fail(ProjectVersioningErrorCodes.illegalStateTransition, '当前操作状态不能继续提交')
  }
  return { operationId, state: view.outcome.state, revisionRef: view.outcome.revisionRef }
}

export function toVersionRollback(
  operationId: string,
  view: VersionTransactionView | null
): VersionRollback {
  if (!view || view.outcome.state !== '已回退') {
    fail(ProjectVersioningErrorCodes.insufficientEvidence, '回退结果不明，不能再次回退')
  }
  return { operationId, state: '已回退', revisionRef: view.outcome.revisionRef }
}

export function toCommittedExecution(
  operationId: string,
  execution: VersionCommitExecution
): VersionCommit {
  if (execution.state === '待核对') {
    fail(ProjectVersioningErrorCodes.insufficientEvidence, '提交结果不明，不能重试')
  }
  return {
    operationId,
    state: execution.state,
    revisionRef: execution.revisionRef
  }
}

export function toRolledBackExecution(
  operationId: string,
  execution: VersionRollbackExecution
): VersionRollback {
  if (execution.state === '待核对') {
    fail(ProjectVersioningErrorCodes.insufficientEvidence, '回退结果不明，不能再次回退')
  }
  return { operationId, state: '已回退', revisionRef: execution.revisionRef }
}

function uniquePaths(paths: readonly string[], message: string): Set<string> {
  if (!Array.isArray(paths)) {
    throw new AppException({
      code: ProjectVersioningErrorCodes.pathOutOfScope,
      msg: message
    })
  }
  const unique = new Set<string>()
  for (const path of paths) {
    if (typeof path !== 'string' || path.trim() === '' || path !== path.trim()) {
      throw new AppException({
        code: ProjectVersioningErrorCodes.pathOutOfScope,
        msg: message
      })
    }
    if (unique.has(path)) {
      throw new AppException({
        code: ProjectVersioningErrorCodes.pathOutOfScope,
        msg: '同一操作不能重复声明路径'
      })
    }
    unique.add(path)
  }
  return unique
}
