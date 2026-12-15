import type {
  CloseSceneGenerationCandidatePreview,
  ForkSceneGenerationFromHistory,
  ListSceneGenerationHistoryForScene,
  OpenSceneGenerationCandidatePreview,
  ReadSceneGenerationCheckpoint,
  ReplySceneGenerationInteraction,
  ResumeSceneGeneration,
  RetrySceneGenerationRepair,
  SceneGenerationRecoveryScope,
  SceneGenerationScope,
  StartSceneGeneration
} from '@shared/sceneGenerationRequest'
import type {
  SceneGenerationCandidatePreview,
  SceneGenerationFork,
  SceneGenerationHistoryDetail,
  SceneGenerationHistoryPage,
  SceneGenerationRenderProgressEvent,
  SceneGenerationRenderStatus,
  SceneGenerationVerificationResult
} from '@shared/sceneGenerationRender'
import type { AjaxResult } from '@shared/result'
import { ErrorCodes } from '@common/errors/ErrorCodes'
import { communicationFailureResult } from './communicationFailure'
import {
  parseSceneGenerationCheckpointResult,
  parseSceneGenerationForkResult,
  parseSceneGenerationHistoryResult,
  parseSceneGenerationNullResult,
  parseSceneGenerationPreviewResult,
  parseSceneGenerationStatusResult,
  parseSceneGenerationVerificationResult
} from './SceneGenerationResponseSchema'

const progressSubscriptionFailureMessage = '进度订阅未建立，正在用状态刷新。'

function parseLatestSceneGenerationResult(
  value: unknown
): AjaxResult<SceneGenerationRenderStatus | null> | null {
  const empty = parseSceneGenerationNullResult(value)
  if (empty) return empty
  return parseSceneGenerationStatusResult(value)
}

async function readGenerationResult<T>(
  action: () => Promise<unknown>,
  parse: (value: unknown) => AjaxResult<T> | null
): Promise<AjaxResult<T>> {
  try {
    return parse(await action()) ?? communicationFailureResult()
  } catch {
    return communicationFailureResult()
  }
}

import type { DesktopBridge } from './DesktopBridge'

export interface SceneGenerationProgressScope {
  projectId: string
  sceneId: string
  operationId: string
  threadId: string
  branchId: string
}

export class SceneGenerationClient {
  constructor(private readonly bridge: DesktopBridge) {}

  start(request: StartSceneGeneration): Promise<AjaxResult<SceneGenerationRenderStatus>> {
    return readGenerationResult(
      () => this.bridge.startSceneGeneration(request),
      parseSceneGenerationStatusResult
    )
  }

  retryRepair(
    request: RetrySceneGenerationRepair
  ): Promise<AjaxResult<SceneGenerationRenderStatus>> {
    return readGenerationResult(
      () => this.bridge.retrySceneGenerationRepair(request),
      parseSceneGenerationStatusResult
    )
  }

  /**
   * 读取指定操作的安全状态。失败信封只在仓储确认操作不存在时带
   * `FailureReasons.sceneGenerationOperationMissing`；检查点读取失败不带。
   */
  status(request: SceneGenerationScope): Promise<AjaxResult<SceneGenerationRenderStatus>> {
    return readGenerationResult(
      () => this.bridge.getSceneGenerationStatus(request),
      parseSceneGenerationStatusResult
    )
  }

  latest(request: {
    projectId: string
    sceneId: string
  }): Promise<AjaxResult<SceneGenerationRenderStatus | null>> {
    return readGenerationResult(
      () => this.bridge.getLatestSceneGeneration(request),
      parseLatestSceneGenerationResult
    )
  }

  reply(
    request: ReplySceneGenerationInteraction
  ): Promise<AjaxResult<SceneGenerationRenderStatus>> {
    return readGenerationResult(
      () => this.bridge.replySceneGeneration(request),
      parseSceneGenerationStatusResult
    )
  }

  pause(request: SceneGenerationScope): Promise<AjaxResult<SceneGenerationRenderStatus>> {
    return readGenerationResult(
      () => this.bridge.pauseSceneGeneration(request),
      parseSceneGenerationStatusResult
    )
  }

  resume(request: ResumeSceneGeneration): Promise<AjaxResult<SceneGenerationRenderStatus>> {
    return readGenerationResult(
      () => this.bridge.resumeSceneGeneration(request),
      parseSceneGenerationStatusResult
    )
  }

  /**
   * 继续尚未产生检查点的崩溃现场。只提交操作、线程和分支身份；
   * 已有检查点、待核对或仍有活动代次的操作由主进程拒绝。
   */
  resumeUnfinished(
    request: SceneGenerationRecoveryScope
  ): Promise<AjaxResult<SceneGenerationRenderStatus>> {
    return readGenerationResult(
      () => this.bridge.resumeSceneGeneration({ ...request, recovery: 'unfinished' }),
      parseSceneGenerationStatusResult
    )
  }

  /**
   * 已提交但清理未完成时只重试清理；不重开生成、不再次提交。
   */
  retryCleanup(
    request: SceneGenerationRecoveryScope
  ): Promise<AjaxResult<SceneGenerationRenderStatus>> {
    return readGenerationResult(
      () => this.bridge.resumeSceneGeneration({ ...request, recovery: 'cleanup' }),
      parseSceneGenerationStatusResult
    )
  }

  cancel(request: SceneGenerationScope): Promise<AjaxResult<SceneGenerationRenderStatus>> {
    return readGenerationResult(
      () => this.bridge.cancelSceneGeneration(request),
      parseSceneGenerationStatusResult
    )
  }

  /**
   * 按操作五元身份重新核对真实写入/提交事实，不新增提交或模型调用。
   * 证据仍不足时返回 `stillPending`，页面保持待核对现场。
   */
  verifyUnknownResult(
    request: SceneGenerationRecoveryScope
  ): Promise<AjaxResult<SceneGenerationVerificationResult>> {
    return readGenerationResult(
      () => this.bridge.resumeSceneGeneration({ ...request, recovery: 'verify' }),
      parseSceneGenerationVerificationResult
    )
  }

  listHistory(
    request: ListSceneGenerationHistoryForScene
  ): Promise<AjaxResult<SceneGenerationHistoryPage>> {
    return readGenerationResult(
      () => this.bridge.listSceneGenerationHistory(request),
      parseSceneGenerationHistoryResult
    )
  }

  readCheckpoint(
    request: ReadSceneGenerationCheckpoint
  ): Promise<AjaxResult<SceneGenerationHistoryDetail>> {
    return readGenerationResult(
      () => this.bridge.readSceneGenerationCheckpoint(request),
      parseSceneGenerationCheckpointResult
    )
  }

  /**
   * 从 AI 历史创建新分支。只提交来源分支、检查点和已批准策略；
   * 来源资格与新操作身份由主进程重新证明和生成。
   */
  fork(request: ForkSceneGenerationFromHistory): Promise<AjaxResult<SceneGenerationFork>> {
    return readGenerationResult(
      () => this.bridge.forkSceneGeneration(request),
      parseSceneGenerationForkResult
    )
  }

  openPreview(
    request: OpenSceneGenerationCandidatePreview
  ): Promise<AjaxResult<SceneGenerationCandidatePreview>> {
    return readGenerationResult(
      () => this.bridge.openSceneGenerationPreview(request),
      parseSceneGenerationPreviewResult
    )
  }

  closePreview(request: CloseSceneGenerationCandidatePreview): Promise<AjaxResult<null>> {
    return readGenerationResult(
      () => this.bridge.closeSceneGenerationPreview(request),
      parseSceneGenerationNullResult
    )
  }

  subscribeProgress(
    scope: SceneGenerationProgressScope,
    listener: (event: SceneGenerationRenderProgressEvent) => void,
    onError?: (message: string) => void
  ): () => void {
    const seen = new Set<number>()
    let active = true
    const reportFailure = (): void => {
      if (active) onError?.(progressSubscriptionFailureMessage)
    }
    const stopListening = this.bridge.onSceneGenerationProgress((event) => {
      if (
        event.projectId !== scope.projectId ||
        event.sceneId !== scope.sceneId ||
        event.operationId !== scope.operationId ||
        event.threadId !== scope.threadId ||
        event.branchId !== scope.branchId ||
        seen.has(event.sequence)
      ) {
        return
      }
      seen.add(event.sequence)
      listener(event)
    })
    try {
      void this.bridge
        .subscribeSceneGenerationProgress({
          projectId: scope.projectId,
          sceneId: scope.sceneId,
          operationId: scope.operationId,
          threadId: scope.threadId,
          branchId: scope.branchId
        })
        .then((result) => {
          if (result.code !== ErrorCodes.success) reportFailure()
        })
        .catch(reportFailure)
    } catch {
      reportFailure()
    }
    return () => {
      active = false
      stopListening()
    }
  }

  reconnect(request: SceneGenerationScope): Promise<AjaxResult<SceneGenerationRenderStatus>> {
    return this.status(request)
  }
}
