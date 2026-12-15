import type { CommitProject } from './CommitProject'
import type { ProjectExecutionGateway } from './ports/ProjectExecutionGateway'
import type { ProjectOperationJournalGateway } from './ports/ProjectOperationJournalGateway'
import type { LoggerGateway } from '@main/logging/LoggerGateway'

interface ProjectRecoveryDependencies {
  readonly journal: ProjectOperationJournalGateway
  readonly execution: ProjectExecutionGateway
  readonly commit: CommitProject
  readonly logger: LoggerGateway
}

export class RecoverProjectOperations {
  constructor(private readonly deps: ProjectRecoveryDependencies) {}

  recoverIncompleteOperations(): Promise<number> {
    return this.deps.execution.executeProjectOperation(async () => {
      let failures = 0
      for (const operationId of await this.deps.journal.listIncomplete()) {
        try {
          const operation = await this.deps.journal.find(operationId)
          if (operation) await this.deps.commit.commit(operation)
        } catch {
          failures++
          this.deps.logger.error('项目启动恢复未完成', { operationId })
        }
      }
      return failures
    })
  }
}
