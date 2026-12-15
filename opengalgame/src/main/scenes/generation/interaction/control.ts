import type {
  ResumeSceneGeneration,
  SceneGenerationRecoveryScope,
  SceneGenerationScope
} from '@shared/sceneGenerationRequest'
import type {
  SceneGenerationRenderStatus,
  SceneGenerationVerificationResult
} from '@shared/sceneGenerationRender'
import type {
  SceneGenerationContext,
  RunSceneGeneration
} from '@main/scenes/generation/run/application'
import { CancelSceneGenerationWithStatus } from './cancel'
import {
  ResumeSceneGenerationFromCheckpoint,
  type SceneGenerationResumeGateway
} from '@main/scenes/generation/recovery/resume'
import type {
  SceneGenerationCoordinator,
  SceneGenerationDependencies
} from '@main/scenes/generation/run/coordinator'
import { AppException } from '@common/errors/AppException'
import { ErrorCodes } from '@common/errors/ErrorCodes'
import { canRequestSceneGenerationPause } from '@main/scenes/generation/interaction/replyRules'
import { operationKey, threadKey } from '@main/scenes/generation/policies'
import { toRenderStatus } from '@main/scenes/generation/query/renderProjection'
export class ControlSceneGeneration {
  private readonly pause: PauseSceneGeneration
  private readonly resume: ResumeSceneGenerationFromCheckpoint
  private readonly cancel: CancelSceneGenerationWithStatus

  constructor(
    deps: SceneGenerationDependencies,
    coordinator: SceneGenerationCoordinator,
    generation: RunSceneGeneration & SceneGenerationResumeGateway
  ) {
    const context: SceneGenerationContext = { deps, coordinator }
    this.pause = new PauseSceneGeneration(context)
    this.resume = new ResumeSceneGenerationFromCheckpoint(context, generation)
    this.cancel = new CancelSceneGenerationWithStatus(context, generation)
  }

  async pauseSceneGeneration(
    request: SceneGenerationScope
  ): Promise<SceneGenerationRenderStatus> {
    return this.pause.pauseSceneGeneration(request)
  }

  async resumeSceneGeneration(
    request: ResumeSceneGeneration
  ): Promise<SceneGenerationRenderStatus> {
    return this.resume.resumeSceneGeneration(request)
  }

  async resumeUnfinishedSceneGeneration(
    request: SceneGenerationRecoveryScope
  ): Promise<SceneGenerationRenderStatus> {
    return this.resume.resumeUnfinishedSceneGeneration(request)
  }

  async retrySceneGenerationCleanup(
    request: SceneGenerationRecoveryScope
  ): Promise<SceneGenerationRenderStatus> {
    return this.resume.retrySceneGenerationCleanup(request)
  }

  async verifyUnknownResult(
    request: SceneGenerationRecoveryScope
  ): Promise<SceneGenerationVerificationResult> {
    return this.resume.verifyUnknownResult(request)
  }

  async cancelSceneGeneration(
    request: SceneGenerationScope
  ): Promise<SceneGenerationRenderStatus> {
    return this.cancel.cancelSceneGeneration(request)
  }
}


export class PauseSceneGeneration {
  constructor(private readonly context: SceneGenerationContext) {}

  async pauseSceneGeneration(
    request: SceneGenerationScope
  ): Promise<SceneGenerationRenderStatus> {
    const execution = await this.context.coordinator.requireExecution(request)
    return this.context.coordinator.serialize(threadKey(execution), async () => {
      const current = await this.context.coordinator.requireExecution(request)
      const active = this.context.coordinator.activeExecutions.get(operationKey(request))
      if (!active || !canRequestSceneGenerationPause(current)) {
        throw new AppException({
          code: ErrorCodes.operationConflict,
          msg: '当前没有可安全暂停的生成运行'
        })
      }
      if (!this.context.deps.workflow.capabilities().pause) {
        throw new AppException({
          code: ErrorCodes.operationConflict,
          msg: '当前构建尚未启用暂停恢复，未写入暂停意图'
        })
      }
      const updated = { ...current, pauseRequested: true, sequence: current.sequence + 1 }
      const written = await this.context.coordinator.writeExecution(updated)
      active.execution = written.execution
      await this.context.coordinator.requestPause(written.execution)
      return toRenderStatus(
        written.execution,
        written.canContinue ?? false,
        this.context.deps.workflow.capabilities(),
        true
      )
    })
  }
}
