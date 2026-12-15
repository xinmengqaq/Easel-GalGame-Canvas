import type {
  PreviewDialogueDraft,
  ReadDialogueSaveSettlement,
  SaveDialogueChangesInput,
  PreviewDialoguePlayback,
  PreviewSessionRef,
  PreviewSubscriptionRequest,
  ReadCandidatePreview,
  ReadScenePreviewAvailability,
  OpenScenePreview,
  PreparePreviewStage,
  CandidatePreview,
  DialogueSaveSettlement,
  SaveDialogueChangesResult,
  PreviewCommandResult,
  PreviewDraftResult,
  PreviewRuntimeEvent,
  PreviewStageResult,
  ScenePreviewAvailability,
  ScenePreviewSession
} from '@shared/scene-preview'

import type { AjaxResult } from '@shared/result'
import { ErrorCodes } from '@common/errors/ErrorCodes'
import { communicationFailureResult } from './communicationFailure'
import {
  parseCandidatePreviewEvent,
  parseCandidatePreviewEventResult,
  parseCandidatePreviewResult,
  parseDialogueSaveSettlementResult,
  parsePreviewCommandResult,
  parsePreviewDraftResult,
  parsePreviewRuntimeEvent,
  parsePreviewStageResult,
  parseSaveDialogueChangesResult,
  parseScenePreviewAvailabilityResult,
  parseScenePreviewNullResult,
  parseScenePreviewSessionResult,
  type CandidatePreviewEvent
} from './ScenePreviewResponseSchema'

const runtimeSubscriptionFailureMessage = '预览订阅未建立，请重新打开预览。'

async function readPreviewResult<T>(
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

export class ScenePreviewClient {
  constructor(private readonly bridge: DesktopBridge) {}

  readPreviewAvailability(
    request: ReadScenePreviewAvailability
  ): Promise<AjaxResult<ScenePreviewAvailability>> {
    return readPreviewResult(
      () => this.bridge.readScenePreviewAvailability(request),
      parseScenePreviewAvailabilityResult
    )
  }

  openPreview(request: OpenScenePreview): Promise<AjaxResult<ScenePreviewSession>> {
    return readPreviewResult(
      () => this.bridge.openScenePreview(request),
      parseScenePreviewSessionResult
    )
  }

  prepareStage(request: PreparePreviewStage): Promise<AjaxResult<PreviewStageResult>> {
    return readPreviewResult(
      () => this.bridge.preparePreviewStage(request),
      parsePreviewStageResult
    )
  }

  previewDialogueDraft(
    request: PreviewDialogueDraft
  ): Promise<AjaxResult<PreviewDraftResult>> {
    return readPreviewResult(
      () => this.bridge.previewDialogueDraft(request),
      parsePreviewDraftResult
    )
  }

  saveDialogueChanges(request: SaveDialogueChangesInput): Promise<AjaxResult<SaveDialogueChangesResult>> {
    return readPreviewResult(
      () => this.bridge.saveDialogueChanges(request),
      parseSaveDialogueChangesResult
    )
  }

  readDialogueSaveSettlement(
    request: ReadDialogueSaveSettlement
  ): Promise<AjaxResult<DialogueSaveSettlement>> {
    return readPreviewResult(
      () => this.bridge.readDialogueSaveSettlement(request),
      parseDialogueSaveSettlementResult
    )
  }

  selectPreviewDialogue(
    request: PreviewDialoguePlayback
  ): Promise<AjaxResult<PreviewCommandResult>> {
    return readPreviewResult(
      () => this.bridge.selectPreviewDialogue(request),
      parsePreviewCommandResult
    )
  }

  playPreviousDialogue(
    request: PreviewDialoguePlayback
  ): Promise<AjaxResult<PreviewCommandResult>> {
    return readPreviewResult(
      () => this.bridge.playPreviousDialogue(request),
      parsePreviewCommandResult
    )
  }

  playNextDialogue(
    request: PreviewDialoguePlayback
  ): Promise<AjaxResult<PreviewCommandResult>> {
    return readPreviewResult(() => this.bridge.playNextDialogue(request), parsePreviewCommandResult)
  }

  closePreview(request: PreviewSessionRef): Promise<AjaxResult<null>> {
    return readPreviewResult(
      () => this.bridge.closeScenePreview(request),
      parseScenePreviewNullResult
    )
  }

  subscribeRuntime(
    scope: PreviewSubscriptionRequest,
    listener: (event: PreviewRuntimeEvent) => void,
    onError?: (message: string) => void
  ): () => void {
    let active = true
    let lastGeneration = 0
    let lastSequence = 0
    const reportFailure = (): void => {
      if (active) onError?.(runtimeSubscriptionFailureMessage)
    }
    const stopListening = this.bridge.onScenePreviewRuntime((value) => {
      const event = parsePreviewRuntimeEvent(value)
      if (!active || !event || event.previewSessionId !== scope.previewSessionId) return
      if (event.runtimeGeneration < lastGeneration) return
      if (event.runtimeGeneration === lastGeneration && event.sequence <= lastSequence) return
      if (event.sequence <= 0) return
      lastGeneration = event.runtimeGeneration
      lastSequence = event.sequence
      listener(event)
    })
    try {
      void this.bridge
        .subscribeScenePreviewRuntime(scope)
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

  readCandidatePreview(request: ReadCandidatePreview): Promise<AjaxResult<CandidatePreview>> {
    return readPreviewResult(
      () => this.bridge.readCandidatePreview(request),
      parseCandidatePreviewResult
    )
  }

  subscribeCandidatePreview(
    scope: ReadCandidatePreview,
    listener: (event: CandidatePreviewEvent) => void
  ): () => void {
    let active = true
    let lastSequence = 0
    const receive = (value: unknown): void => {
      const event = parseCandidatePreviewEvent(value)
      if (
        !active ||
        !event ||
        event.projectId !== scope.projectId ||
        event.sceneId !== scope.sceneId ||
        event.previewSessionId !== scope.previewSessionId ||
        event.sequence <= lastSequence
      ) {
        return
      }
      lastSequence = event.sequence
      listener(event)
    }
    const stopReady = this.bridge.onCandidatePreviewReady(receive)
    const stopFailed = this.bridge.onCandidatePreviewStageFailed(receive)
    const stopInvalidated = this.bridge.onCandidatePreviewInvalidated(receive)
    void this.bridge
      .readCandidatePreviewEvent(scope)
      .then((result) => {
        if (!active) return
        const parsed = parseCandidatePreviewEventResult(result)
        if (parsed?.code === ErrorCodes.success && parsed.data) receive(parsed.data)
      })
      .catch(() => undefined)
    return () => {
      active = false
      stopReady()
      stopFailed()
      stopInvalidated()
    }
  }
}
