export type SceneContentBasis = {
  readonly digest: string
  readonly parserVersion: string
  readonly engineVersion: string
}

export type PreviewSessionRef = {
  readonly previewSessionId: string
}

export type PreviewSubscriptionRequest = PreviewSessionRef & {
  readonly projectId: string
  readonly sceneId: string
}

export type ReadScenePreviewAvailability = {
  readonly projectId: string
  readonly sceneId: string
}

export type OpenScenePreview = {
  readonly projectId: string
  readonly sceneId: string
}

export type PreparePreviewStage = {
  readonly previewSessionId: string
}

export type PreviewDialoguePlayback = {
  readonly previewSessionId: string
  readonly expectedRuntimeGeneration: number
  readonly dialogueId: string
}

export type DialogueTextEdit = {
  readonly dialogueId: string
  readonly text: string
}

export type PreviewDialogueDraft = {
  readonly previewSessionId: string
  readonly expectedRuntimeGeneration: number
  readonly dialogueId: string
  readonly editRevision: number
  readonly text: string
}

export type SaveDialogueChangesInput = {
  readonly previewSessionId: string
  readonly requestId: string
  readonly baseContentBasis: SceneContentBasis
  readonly edits: readonly DialogueTextEdit[]
}

export type ReadDialogueSaveSettlement = {
  readonly projectId: string
  readonly sceneId: string
  readonly requestId: string
}

export type ReadCandidatePreview = {
  readonly projectId: string
  readonly sceneId: string
  readonly previewSessionId: string
}

export type PreviewErrorCode =
  | 'invalidRequest'
  | 'sceneUnavailable'
  | 'sceneArtifactMissing'
  | 'contentUnreadable'
  | 'sessionNotFound'
  | 'sessionClosed'
  | 'prepareAlreadyDone'
  | 'prepareFailed'
  | 'runtimeNotPrepared'
  | 'runtimeNotReady'
  | 'runtimeDisconnected'
  | 'commandTimeout'
  | 'staleRuntimeGeneration'
  | 'branchChoiceRequired'
  | 'locateNotReached'
  | 'positionCaptureFailed'
  | 'restoreFailed'
  | 'restoreTargetMissing'
  | 'restorePositionMismatch'
  | 'playbackCompleted'
  | 'contentBasisChanged'
  | 'contentLocked'
  | 'dialogueObjectInvalid'
  | 'saveRequestReused'
  | 'saveOutcomeUnknown'
  | 'saveNotConfirmed'
  | 'saveSettlementConflict'
  | 'previewUpdatePending'
  | 'engineCapabilityUnavailable'

export type PreviewRecoveryAction =
  'retry' | 'retryPreviewUpdate' | 'querySettlement' | 'prepare' | 'replay' | 'reopen' | 'none'

export type PreviewError = {
  readonly code: PreviewErrorCode
  readonly message: string
  readonly dialogueId?: string
  readonly recovery: PreviewRecoveryAction
}

export type PreviewPhase = 'preparing' | 'playing' | 'paused' | 'completed' | 'unknown'

export type PreviewPosition =
  | { readonly kind: 'dialogue'; readonly dialogueId: string }
  | { readonly kind: 'nonDialogue' }
  | { readonly kind: 'completed' }
  | { readonly kind: 'unknown' }

export type PreviewRuntimeState = {
  readonly previewSessionId: string
  readonly contentBasis: SceneContentBasis
  readonly runtimeGeneration: number
  readonly sequence: number
  readonly phase: PreviewPhase
  readonly position: PreviewPosition
}

export type PreviewStage = PreviewRuntimeState

export type PreviewConfirmedState =
  | {
      readonly kind: 'known'
      readonly phase: PreviewPhase
      readonly position: PreviewPosition
    }
  | { readonly kind: 'unknown' }

export type PreviewRuntimeEvent =
  | ({ readonly type: 'stage' } & PreviewRuntimeState)
  | {
      readonly type: 'failed'
      readonly previewSessionId: string
      readonly contentBasis: SceneContentBasis
      readonly runtimeGeneration: number
      readonly sequence: number
      readonly failure: PreviewError
      readonly lastConfirmed: PreviewConfirmedState
    }

export type PreviewRuntimeListener = (event: PreviewRuntimeEvent) => void

/**
 * `ready` 只表示宿主资源地址已准备，可以在装载 iframe 后继续；
 * 真实游戏是否进入场景由装载后的定位调用确认，准备阶段不能等待它。
 */
export type PreviewStageResult =
  | { readonly status: 'ready'; readonly stage: PreviewStage; readonly stageUrl: string }
  | { readonly status: 'failed'; readonly failure: PreviewError }

export type PreviewCommandResult =
  | { readonly status: 'confirmed'; readonly stage: PreviewStage }
  | { readonly status: 'failed'; readonly failure: PreviewError }

export type PreviewDraftUnavailableReason =
  'runtimeNotPrepared' | 'runtimeNotReady' | 'staleRuntimeGeneration' | 'dialogueNotMounted'

export type PreviewDraftResult =
  | {
      readonly status: 'applied'
      readonly dialogueId: string
      readonly editRevision: number
      readonly runtimeGeneration: number
      readonly sequence: number
    }
  | {
      readonly status: 'unavailable'
      readonly reason: PreviewDraftUnavailableReason
    }

export type ScenePreviewLockState = 'editable' | 'locked' | 'unknown'

export type ScenePreviewIssueCode =
  | 'missingStableId'
  | 'duplicateStableId'
  | 'unresolvedStep'
  | 'lockMetadataMissing'
  | 'unsupportedStatement'
  | 'unsupportedParameter'
  | 'missingAsset'
  | 'invalidAssetReference'

export type ScenePreviewIssue = {
  readonly code: ScenePreviewIssueCode
  readonly message: string
  readonly dialogueId?: string
}

export type SceneDialogue = {
  readonly dialogueId: string
  readonly text: string
  readonly editable: boolean
}

export type ScenePreviewSession = {
  readonly previewSessionId: string
  readonly projectId: string
  readonly sceneId: string
  readonly sceneName: string
  readonly contentBasis: SceneContentBasis
  readonly lockState: ScenePreviewLockState
  readonly dialogues: readonly SceneDialogue[]
  readonly issues: readonly ScenePreviewIssue[]
}

export type DialogueSaveRequestIdentity = {
  readonly projectId: string
  readonly sceneId: string
  readonly requestId: string
}

export type PreviewUpdateUnavailableReason =
  'stageNeverPrepared' | 'runtimeNotReady' | 'sessionClosed'

export type PreviewKeptStage = PreviewStage & {
  readonly position: Extract<PreviewStage['position'], { kind: 'dialogue' }>
}

export type PreviewUpdate =
  | { readonly status: 'kept'; readonly stage: PreviewKeptStage }
  | { readonly status: 'failed'; readonly failure: PreviewError }
  | { readonly status: 'unavailable'; readonly reason: PreviewUpdateUnavailableReason }

export type SaveDialogueChangesResult =
  | {
      readonly status: 'saved'
      readonly contentBasis: SceneContentBasis
      readonly runtimeGeneration: number
      readonly committedEdits: readonly DialogueTextEdit[]
      readonly previewUpdate: PreviewUpdate
    }
  | {
      readonly status: 'unchanged'
      readonly contentBasis: SceneContentBasis
      readonly confirmedEdits: readonly DialogueTextEdit[]
    }
  | {
      readonly status: 'pendingVerification'
      readonly request: DialogueSaveRequestIdentity
      readonly failure: PreviewError
    }
  | {
      readonly status: 'rejected'
      readonly failure: PreviewError
    }

export type DialogueSaveSettlement =
  | {
      readonly status: 'saved'
      readonly contentBasis: SceneContentBasis
      readonly committedEdits: readonly DialogueTextEdit[]
    }
  | {
      readonly status: 'unchanged'
      readonly contentBasis: SceneContentBasis
      readonly confirmedEdits: readonly DialogueTextEdit[]
    }
  | {
      readonly status: 'pendingVerification'
      readonly request: DialogueSaveRequestIdentity
      readonly failure: PreviewError
    }
  | {
      readonly status: 'notCommitted'
      readonly request: DialogueSaveRequestIdentity
      readonly failure: PreviewError
    }
  | {
      readonly status: 'conflict'
      readonly request: DialogueSaveRequestIdentity
      readonly failure: PreviewError
    }
  | {
      readonly status: 'notFound'
      readonly request: DialogueSaveRequestIdentity
    }

export type ScenePreviewAvailability =
  | { readonly status: 'available' }
  | {
      readonly status: 'blocked'
      readonly reason: 'noArtifact' | 'sceneUnavailable' | 'readUnavailable'
      readonly message: string
    }

export type CandidatePreviewIssue = {
  readonly message: string
  readonly assetName?: string
}

export type CandidatePreview = {
  readonly projectId: string
  readonly sceneId: string
  readonly sceneName: string
  readonly readOnly: true
  readonly candidate: {
    readonly previewSessionId: string
    readonly candidateSnapshotId: string
    readonly expiresAt: string
  }
  readonly contentBasis: SceneContentBasis
  readonly issues: readonly CandidatePreviewIssue[]
}
