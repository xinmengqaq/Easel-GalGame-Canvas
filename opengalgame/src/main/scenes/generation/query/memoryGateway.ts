import type { SceneGenerationMemoryGateway } from '@main/scenes/generation/contracts'
import type { SceneGenerationThread } from '@shared/sceneGenerationRequest'
import { isTerminal } from '@main/scenes/generation/query/viewMapping'
import { AppException } from '@common/errors/AppException'
import { ErrorCodes } from '@common/errors/ErrorCodes'
import { cleanupWorkflowState } from '@main/scenes/generation/workflow/cleanupWorkflowState'
import { recordOperationPhase } from '@main/scenes/generation/workflow/checkpoints/checkpointPath'
import type { FileSceneGenerationExecutionRepository } from '@main/scenes/generation/run/executionRepository'
export class FileSceneGenerationMemoryGateway implements SceneGenerationMemoryGateway {
  constructor(
    private readonly stateRoot: string,
    private readonly executions: FileSceneGenerationExecutionRepository
  ) {}

  async clearMemory(scope: SceneGenerationThread): Promise<void> {
    const operations = await this.executions.listThread(scope)
    if (operations.some((item) => !isTerminal(item) || item.workspaceCleanupPending))
      throw new AppException({
        code: ErrorCodes.operationConflict,
        msg: '线程仍有活动操作或待清理候选'
      })
    for (const operation of operations)
      await recordOperationPhase(
        this.stateRoot,
        operation,
        operation.state === 'succeeded'
          ? 'finished'
          : operation.state === 'cancelled'
            ? 'cancelled'
            : 'failed'
      )
    await cleanupWorkflowState({
      stateRoot: this.stateRoot,
      ...scope,
      branchIds: [...new Set(operations.map((item) => item.branchId))],
      projectRoot: operations[0]?.source.projectRoot
    })
  }
}
