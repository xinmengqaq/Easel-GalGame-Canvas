import { commitLimited } from '../../main/git/limitedCommit'
import { realGitEffects, type GitEffects } from './gitEffects'
import type {
  GitRepository,
  LimitedCommitRequest,
  OperationCommitState,
  WorkBaseline
} from './GitRepository'
import { rollbackLimited } from '../../main/git/operationRollback'
import { assessOperation } from '../../main/git/operationQuery'
import { readWorkBaseline } from '../../main/git/workBaseline'
import { enqueueWorkWrite } from '../../main/git/workWriteBoundary'

export class LocalGitRepository implements GitRepository {
  constructor(private readonly effects: GitEffects = realGitEffects) {}

  readBaseline(projectRoot: string, relativePaths: readonly string[]): Promise<WorkBaseline> {
    return readWorkBaseline(projectRoot, relativePaths)
  }

  commitChanges(request: LimitedCommitRequest): Promise<{ commitId: string }> {
    return enqueueWorkWrite(request.projectRoot, () => commitLimited(request, this.effects))
  }

  readOperation(projectRoot: string, operationId: string): Promise<OperationCommitState> {
    return assessOperation(projectRoot, operationId)
  }

  rollbackOperation(
    projectRoot: string,
    operationId: string
  ): Promise<{ rollbackCommitId: string }> {
    return enqueueWorkWrite(projectRoot, () =>
      rollbackLimited(projectRoot, operationId, this.effects)
    )
  }
}
