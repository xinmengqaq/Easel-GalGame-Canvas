import type { FailureClass, NextAction } from '@shared/sceneGeneration'

export type SceneGenerationFailureReason =
  | 'noInformationGain'
  | 'missingCandidateWrite'
  | 'outputTruncated'
  | 'missingStructuredResult'
  | 'structuredOutput'
  | 'modelFailure'
  | 'modelRejected'
  | 'modelAccess'
  | 'contextOverflow'
  | 'correctionsExhausted'

export type SceneGenerationCandidatePreviewAuthorization = 'readOnly' | 'unavailable'

export type { FailureClass, NextAction }

export type SceneGenerationPublicFailure = {
  code: number
  message: string
  reason?: SceneGenerationFailureReason
  failureClass?: FailureClass
  nextActions?: readonly NextAction[]
  reference?: string
  unverified?: boolean
  candidateSnapshotId?: string
  previewAuthorization?: SceneGenerationCandidatePreviewAuthorization
}
