import type { SceneCandidatePreviewGateway } from '@main/scenes/generation/contracts'
import type { SceneGenerationCandidatePreviewEvent } from '@shared/sceneGenerationRender'
import type {
  CandidatePreview,
  DialogueSaveSettlement,
  PreviewCommandResult,
  PreviewDraftResult,
  PreviewRuntimeListener,
  PreviewStageResult,
  ReadCandidatePreview,
  SaveDialogueChangesResult,
  ScenePreviewAvailability,
  ScenePreviewSession
} from '@shared/scene-preview'
import type { AjaxResult } from '@shared/result'
import { ErrorCodes, errorMessages } from '@common/errors/ErrorCodes'
import {
  type IpcRequestHandler,
  type IpcRequestAccess,
  IpcExceptionHandler,
  createRequestHandler
} from '@main/ipc'
import type { ScenePreviewApplication } from '../application'

import {
  openScenePreviewSchema,
  previewDialogueDraftSchema,
  previewDialoguePlaybackSchema,
  previewSessionSchema,
  subscribePreviewRuntimeSchema,
  readCandidatePreviewSchema,
  readDialogueSaveSettlementSchema,
  readScenePreviewAvailabilitySchema,
  saveDialogueChangesSchema
} from './ScenePreviewRequestSchema'

export class ScenePreviewHandlers {
  private readonly handle: IpcRequestHandler

  constructor(
    private readonly currentScene: ScenePreviewApplication,
    private readonly candidatePreview: (
      request: ReadCandidatePreview
    ) => Promise<CandidatePreview>,
    exceptions: IpcExceptionHandler,
    private readonly candidateEvents: Pick<
      SceneCandidatePreviewGateway,
      'subscribeCandidatePreviewEvents' | 'readCandidatePreviewEvent'
    >
  ) {
    this.handle = createRequestHandler(exceptions)
  }

  readAvailability(
    input: unknown,
    access: IpcRequestAccess
  ): Promise<AjaxResult<ScenePreviewAvailability>> {
    return this.handle(
      readScenePreviewAvailabilitySchema,
      input,
      access,
      '预览可用性已读取',
      (request) => this.currentScene.readScenePreviewAvailability(request)
    )
  }

  open(input: unknown, access: IpcRequestAccess): Promise<AjaxResult<ScenePreviewSession>> {
    return this.handle(openScenePreviewSchema, input, access, '预览已打开', (request) =>
      this.currentScene.openScenePreview(request)
    )
  }

  prepare(input: unknown, access: IpcRequestAccess): Promise<AjaxResult<PreviewStageResult>> {
    return this.handle(previewSessionSchema, input, access, '舞台准备已返回', (request) =>
      this.currentScene.preparePreviewStage(request)
    )
  }

  previewDraft(
    input: unknown,
    access: IpcRequestAccess
  ): Promise<AjaxResult<PreviewDraftResult>> {
    return this.handle(previewDialogueDraftSchema, input, access, '草稿预览已返回', (request) =>
      this.currentScene.previewDialogueDraft(request)
    )
  }

  save(input: unknown, access: IpcRequestAccess): Promise<AjaxResult<SaveDialogueChangesResult>> {
    return this.handle(saveDialogueChangesSchema, input, access, '台词保存已返回', (request) =>
      this.currentScene.saveDialogueChanges(request)
    )
  }

  readSettlement(
    input: unknown,
    access: IpcRequestAccess
  ): Promise<AjaxResult<DialogueSaveSettlement>> {
    return this.handle(
      readDialogueSaveSettlementSchema,
      input,
      access,
      '保存结算已读取',
      (request) => this.currentScene.readDialogueSaveSettlement(request)
    )
  }

  selectDialogue(
    input: unknown,
    access: IpcRequestAccess
  ): Promise<AjaxResult<PreviewCommandResult>> {
    return this.handle(previewDialoguePlaybackSchema, input, access, '选句播放已返回', (request) =>
      this.currentScene.selectPreviewDialogue(request)
    )
  }

  previousDialogue(
    input: unknown,
    access: IpcRequestAccess
  ): Promise<AjaxResult<PreviewCommandResult>> {
    return this.handle(previewDialoguePlaybackSchema, input, access, '上一句已返回', (request) =>
      this.currentScene.playPreviousDialogue(request)
    )
  }

  nextDialogue(
    input: unknown,
    access: IpcRequestAccess
  ): Promise<AjaxResult<PreviewCommandResult>> {
    return this.handle(previewDialoguePlaybackSchema, input, access, '下一句已返回', (request) =>
      this.currentScene.playNextDialogue(request)
    )
  }

  close(input: unknown, access: IpcRequestAccess): Promise<AjaxResult<null>> {
    return this.handle(previewSessionSchema, input, access, '预览已关闭', async (request) => {
      await this.currentScene.closeScenePreview(request)
      return null
    })
  }

  async subscribe(
    input: unknown,
    access: IpcRequestAccess,
    listener: PreviewRuntimeListener
  ): Promise<{ accepted: AjaxResult<null>; unsubscribe?: () => void }> {
    let unsubscribe: (() => void) | undefined
    const accepted = await this.handle(
      subscribePreviewRuntimeSchema,
      input,
      access,
      '预览运行时已订阅',
      (request) => {
        unsubscribe = this.currentScene.subscribePreviewRuntime(request, listener)
        return null
      }
    )
    if (accepted.code !== ErrorCodes.success || !unsubscribe) {
      unsubscribe?.()
      return {
        accepted:
          accepted.code === ErrorCodes.success
            ? { code: ErrorCodes.internalError, msg: errorMessages[ErrorCodes.internalError] }
            : accepted
      }
    }
    return { accepted, unsubscribe }
  }

  readCandidate(input: unknown, access: IpcRequestAccess): Promise<AjaxResult<CandidatePreview>> {
    return this.handle(readCandidatePreviewSchema, input, access, '候选预览已读取', (request) =>
      this.candidatePreview(request)
    )
  }

  subscribeCandidateEvents(
    listener: (event: SceneGenerationCandidatePreviewEvent) => void
  ): () => void {
    return this.candidateEvents.subscribeCandidatePreviewEvents(listener)
  }

  readCandidateEvent(
    input: unknown,
    access: IpcRequestAccess
  ): Promise<AjaxResult<SceneGenerationCandidatePreviewEvent | null>> {
    return this.handle(
      readCandidatePreviewSchema,
      input,
      access,
      '候选预览事件已读取',
      (request) => {
        const event = this.candidateEvents.readCandidatePreviewEvent(request.previewSessionId)
        if (!event || event.projectId !== request.projectId || event.sceneId !== request.sceneId) {
          return null
        }
        return event
      }
    )
  }
}
