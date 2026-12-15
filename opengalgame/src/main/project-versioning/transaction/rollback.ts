import { AppException } from '@common/errors/AppException'
import { ErrorCodes } from '@common/errors/ErrorCodes'
import { ProjectVersioningErrorCodes } from '@common/errors/ProjectVersioningErrorCodes'
import { assertRelativePath } from '@infrastructure/git/containedPath'
import type { GitEffects } from '@infrastructure/git/gitEffects'
import { asGitException } from '@main/git/gitErrors'
import { rollbackLimited } from '@main/git/operationRollback'

import type { VersionRollbackExecution, VersionRollbackRequest } from '../types'
import { rememberRollback } from './publish'
import { observeRollback, reuseRollback, assessQuietly } from './views'
import { uniquePaths } from './workRepository'

export async function rollbackInside(
  root: string,
  input: VersionRollbackRequest,
  effects: GitEffects
): Promise<VersionRollbackExecution> {
  const owned = uniquePaths(input.ownedPaths.map((path) => assertRelativePath(path)))
  const observation = await observeRollback(root, input.operationId, owned)
  const decision = await input.verify(observation)
  if (decision.action === 'reuse') return reuseRollback(root, input.operationId)
  const fresh = await observeRollback(root, input.operationId, owned)
  if (input.backupBeforeRestore !== true && fresh.subsequentPaths.length > 0) {
    throw new AppException({
      code: ErrorCodes.operationConflict,
      msg: '目标路径已有后续修改，已拒绝回退'
    })
  }
  try {
    const published = await rollbackLimited(root, input.operationId, effects, {
      backupBeforeRestore: input.backupBeforeRestore === true
    })
    return await rememberRollback(root, input.operationId, published.rollbackCommitId)
  } catch (error) {
    const state = await assessQuietly(root, input.operationId)
    if (state?.state === 'rolledBack')
      return rememberRollback(root, input.operationId, state.rollbackCommitId)
    if (!state || state.state === 'unknown' || state.state === 'rollbackRequired') {
      return { state: '待核对' }
    }
    throw error instanceof AppException
      ? error
      : asGitException(error, ProjectVersioningErrorCodes.gitUnavailable, '作品回退失败')
  }
}
