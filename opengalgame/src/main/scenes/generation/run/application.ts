import type {
  ForkSceneGeneration,
  GenerateScene,
  ReplySceneGenerationInteraction,
  RetrySceneGenerationRepair,
  SceneGenerationScope
} from '@shared/sceneGenerationRequest'
import type {
  SceneGenerationForkResult,
  SceneGenerationOperation,
  SceneGenerationReplyReceipt,
  SceneGenerationStatus
} from '@shared/sceneGenerationView'
import { CancelSceneGeneration } from '../interaction/cancel'
import { CreateSceneGenerationFork } from '../recovery/fork'
import { GenerateSceneWorkflow } from '../start/generate'
import { ReplyToSceneGenerationInteraction } from '../interaction/reply'
import { RetryFailedRepair } from '../start/retry'
import type { SceneGenerationCoordinator, SceneGenerationDependencies } from './coordinator'
import { resumeExecution } from '../recovery/resumeExecution'
export interface SceneGenerationContext {
  readonly deps: SceneGenerationDependencies
  readonly coordinator: SceneGenerationCoordinator
}

export class RunSceneGeneration {
  private readonly context: SceneGenerationContext
  private readonly generate: GenerateSceneWorkflow
  private readonly retryFailed: RetryFailedRepair
  private readonly cancel: CancelSceneGeneration
  private readonly reply: ReplyToSceneGenerationInteraction
  private readonly fork: CreateSceneGenerationFork

  constructor(deps: SceneGenerationDependencies, coordinator: SceneGenerationCoordinator) {
    this.context = { deps, coordinator }
    this.generate = new GenerateSceneWorkflow(this.context)
    this.retryFailed = new RetryFailedRepair(this.context)
    this.cancel = new CancelSceneGeneration(this.context)
    this.reply = new ReplyToSceneGenerationInteraction(this.context)
    this.fork = new CreateSceneGenerationFork(this.context)
  }

  generateScene(request: GenerateScene): Promise<SceneGenerationOperation> {
    return this.generate.generateScene(request)
  }

  retryFailedRepair(
    request: RetrySceneGenerationRepair & { operationId: string }
  ): Promise<SceneGenerationOperation> {
    return this.retryFailed.retryFailedRepair(request)
  }

  async cancelSceneGeneration(request: SceneGenerationScope): Promise<SceneGenerationStatus> {
    return this.cancel.cancelSceneGeneration(request)
  }

  async replySceneGenerationInteraction(
    request: ReplySceneGenerationInteraction
  ): Promise<SceneGenerationReplyReceipt> {
    return this.reply.replySceneGenerationInteraction(request)
  }

  resumeSceneGeneration(request: SceneGenerationScope): Promise<SceneGenerationStatus> {
    return resumeExecution(this.context, request, false)
  }

  resumeAuthorizedPause(request: SceneGenerationScope): Promise<SceneGenerationStatus> {
    return resumeExecution(this.context, request, true)
  }

  forkSceneGeneration(request: ForkSceneGeneration): Promise<SceneGenerationForkResult> {
    return this.fork.forkSceneGeneration(request)
  }
}
