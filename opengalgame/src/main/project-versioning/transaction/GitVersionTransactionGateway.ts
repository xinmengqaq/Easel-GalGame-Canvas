import { AppException } from '@common/errors/AppException'
import { ErrorCodes } from '@common/errors/ErrorCodes'
import { ProjectVersioningErrorCodes } from '@common/errors/ProjectVersioningErrorCodes'
import { assertRelativePath } from '@infrastructure/git/containedPath'
import { realGitEffects, type GitEffects } from '@infrastructure/git/gitEffects'
import { resolveProjectWorkRoot } from '@main/projects/projectWorkRoot'
import { asGitException } from '@main/git/gitErrors'
import { readCommitFile } from '@main/git/gitTree'
import { assertWorkRepository, readHead } from '@main/git/repositoryGuard'
import { enqueueWorkWrite } from '@main/git/workWriteBoundary'
import { readOperationRecord } from '@main/git/operationRecord'

import { readCallerIntentAt, setCallerStateAt } from '../records/callerLinks'
import { requireContentFingerprint, requireOperationId } from '../rules'
import type {
  CallerOperationState,
  EnsureDeclaredPathsRequest,
  InitializeBaselineRequest,
  VersionBaselineFact,
  VersionCommitExecution,
  VersionCommitRequest,
  VersionRollbackExecution,
  VersionRollbackRequest,
  VersionTransactionView
} from '../types'
import { publishInside } from './publish'
import { recoverProjectInside, recoveryFailure, resolveCallerIntentsInside } from './recovery'
import { rollbackInside } from './rollback'
import { assertScopeBaselineInput } from './scope'
import { readSettlement, writeSettlement, type SettlementWriter } from './settlementStore'
import { readTransactionAt } from './views'
import {
  createFirstBaseline,
  ensureDeclaredPathsInside,
  ensureWorkRepository,
  factOf,
  isCode,
  uniquePaths
} from './workRepository'

export class GitVersionTransactionGateway {
  constructor(
    private readonly userDirectory: string,
    private readonly effects: GitEffects = realGitEffects,
    private readonly settlementWriter: SettlementWriter = writeSettlement
  ) {}

  async initializeBaseline(input: InitializeBaselineRequest): Promise<VersionBaselineFact> {
    for (const relativePath of input.initialPaths) assertRelativePath(relativePath)
    const root = await resolveProjectWorkRoot(this.userDirectory, input.projectId)
    return enqueueWorkWrite(root, async () => {
      const created = await ensureWorkRepository(root)
      if (!created) {
        try {
          return factOf(await readHead(root))
        } catch (error) {
          if (!isCode(error, ProjectVersioningErrorCodes.gitNoCommits)) throw error
        }
      }
      await createFirstBaseline(root, input.initialPaths, created)
      return factOf(await readHead(root))
    })
  }

  async ensureDeclaredPaths(input: EnsureDeclaredPathsRequest): Promise<VersionBaselineFact> {
    for (const relativePath of input.paths) assertRelativePath(relativePath)
    const root = await resolveProjectWorkRoot(this.userDirectory, input.projectId)
    return enqueueWorkWrite(root, () => ensureDeclaredPathsInside(root, input.paths, this.effects))
  }

  async readBaseline(projectId: string): Promise<VersionBaselineFact | null> {
    const root = await resolveProjectWorkRoot(this.userDirectory, projectId)
    try {
      await assertWorkRepository(root)
      return factOf(await readHead(root))
    } catch (error) {
      if (
        isCode(error, ProjectVersioningErrorCodes.gitNotRepository) ||
        isCode(error, ProjectVersioningErrorCodes.gitNoCommits)
      ) {
        return null
      }
      throw error instanceof AppException
        ? error
        : asGitException(error, ProjectVersioningErrorCodes.gitQueryFailed, '作品版本读取失败')
    }
  }

  async inspectDeclaredPaths(input: EnsureDeclaredPathsRequest): Promise<boolean> {
    for (const relativePath of input.paths) assertRelativePath(relativePath)
    const root = await resolveProjectWorkRoot(this.userDirectory, input.projectId)
    try {
      await assertWorkRepository(root)
      const head = await readHead(root)
      for (const relativePath of uniquePaths(input.paths)) {
        const committed = await readCommitFile({ dir: root }, head.commitId, relativePath)
        if (committed === null) return false
      }
      return true
    } catch (error) {
      if (
        isCode(error, ProjectVersioningErrorCodes.gitNotRepository) ||
        isCode(error, ProjectVersioningErrorCodes.gitNoCommits) ||
        isCode(error, ProjectVersioningErrorCodes.gitQueryFailed) ||
        isCode(error, ProjectVersioningErrorCodes.gitUnavailable)
      ) {
        return false
      }
      throw error instanceof AppException
        ? error
        : asGitException(error, ProjectVersioningErrorCodes.gitQueryFailed, '作品版本读取失败')
    }
  }

  async readTransaction(
    projectId: string,
    operationId: string
  ): Promise<VersionTransactionView | null> {
    requireOperationId(operationId)
    const root = await resolveProjectWorkRoot(this.userDirectory, projectId)
    return readTransactionAt(root, operationId)
  }

  async commit(input: VersionCommitRequest): Promise<VersionCommitExecution> {
    requireOperationId(input.operationId)
    requireContentFingerprint(input.contentFingerprint)
    if (input.changes.length === 0) {
      throw new AppException({ code: ErrorCodes.invalidRequest, msg: '没有可提交的路径' })
    }
    assertScopeBaselineInput(input)
    const root = await resolveProjectWorkRoot(this.userDirectory, input.projectId)
    return enqueueWorkWrite(root, async () => {
      if (input.sourceModule === 'project-files') {
        await recoverProjectInside(root, input.projectId, 'project-files', this.effects)
        const resolved = await resolveCallerIntentsInside(
          root,
          input.projectId,
          'project-files',
          [],
          input.callerOperationId
        )
        if (
          resolved.some(
            (item) => item.state === 'pending' && item.callerOperationId !== input.callerOperationId
          )
        ) {
          throw recoveryFailure('同工程仍有未核实的 caller 操作')
        }
        if (input.callerOperationId) {
          const caller = await readCallerIntentAt(
            root,
            input.projectId,
            'project-files',
            input.callerOperationId
          )
          if (caller?.state === 'notStarted' || caller?.state === 'notCommitted') {
            throw new AppException({
              code: ErrorCodes.operationConflict,
              msg: '操作已终止，不能重试'
            })
          }
          if (caller) {
            const settlement = await readSettlement(root, caller.operationId)
            if (settlement?.outcome.state === '未提交') {
              await setCallerStateAt(
                root,
                input.projectId,
                'project-files',
                input.callerOperationId,
                caller.operationId,
                'notCommitted'
              )
              throw new AppException({
                code: ErrorCodes.operationConflict,
                msg: '操作未提交，不能重试'
              })
            }
            if (
              caller.state === 'committed' &&
              settlement?.outcome.state !== '已提交' &&
              settlement?.outcome.state !== '无变更'
            ) {
              throw new AppException({
                code: ProjectVersioningErrorCodes.gitQueryFailed,
                msg: '已提交 caller 缺少可靠结算'
              })
            }
          }
        }
      }
      return publishInside(root, input, this.effects, this.settlementWriter)
    })
  }

  async rollback(input: VersionRollbackRequest): Promise<VersionRollbackExecution> {
    requireOperationId(input.operationId)
    const root = await resolveProjectWorkRoot(this.userDirectory, input.projectId)
    return enqueueWorkWrite(root, async () => {
      const read = await readOperationRecord(root, input.operationId)
      if (read.kind === 'ok' && read.record.sourceModule === 'project-files') {
        await recoverProjectInside(root, input.projectId, 'project-files', this.effects)
        const resolved = await resolveCallerIntentsInside(root, input.projectId, 'project-files')
        if (resolved.some((item) => item.state === 'pending')) {
          throw recoveryFailure('同工程仍有未核实的 caller 操作')
        }
      }
      return rollbackInside(root, input, this.effects)
    })
  }

  async recoverProject(projectId: string, sourceModule: string): Promise<void> {
    if (sourceModule.trim().length === 0) {
      throw new AppException({ code: ErrorCodes.invalidRequest, msg: '来源模块不正确' })
    }
    const root = await resolveProjectWorkRoot(this.userDirectory, projectId)
    return enqueueWorkWrite(root, async () => {
      await recoverProjectInside(root, projectId, sourceModule, this.effects)
      const resolved = await resolveCallerIntentsInside(root, projectId, sourceModule)
      if (resolved.some((item) => item.state === 'pending')) {
        throw recoveryFailure('工程仍有未核实的 caller 操作')
      }
    })
  }

  async resolveCallerOperations(
    projectId: string,
    sourceModule: string,
    callerOperationIds: readonly string[]
  ): Promise<readonly { callerOperationId: string; state: CallerOperationState }[]> {
    const root = await resolveProjectWorkRoot(this.userDirectory, projectId)
    return enqueueWorkWrite(root, async () => {
      await recoverProjectInside(root, projectId, sourceModule, this.effects)
      return resolveCallerIntentsInside(root, projectId, sourceModule, callerOperationIds)
    })
  }
}
