import type {
  SceneGenerationPhase,
  SceneGenerationState
} from '@shared/sceneGeneration'
import type { SceneGenerationReplyInput } from './sceneGenerationRequest'
import type { SceneGenerationPublicFailure } from './sceneGenerationFailure'
export type { SceneGenerationPhase, SceneGenerationState, SceneGenerationStep } from '@shared/sceneGeneration'


export type SceneGenerationRunMode = 'generate' | 'repair' | 'validate'

export interface SceneGenerationRepairSource {
  readonly operationId: string
  readonly threadId: string
  readonly branchId: string
  readonly checkpointId: string
  readonly candidateSnapshotId: string
}



export type SceneValidationSummary = {
  issues: readonly {
    code: string
    message: string
    sequence?: number
    correctable: boolean
    requiresHumanDecision: boolean
  }[]
}

export type SceneGenerationPreview = {
  entryFile: string
  files: readonly string[]
  parserVersion: string
  commandLocations: readonly {
    sequence: number
    filePath: string
    line: number
    engineSentenceIndex: number
  }[]
  assetLocations: readonly { assetId: string; relativePath: string; sequence: number }[]
  validationReport: SceneValidationSummary
}

export type SceneGenerationQuestion = {
  questionId: string
  prompt: string
  detail?: string
  options: readonly { id: string; label: string; description: string }[]
}

export type SceneGenerationInteraction = {
  interactionId: string
  checkpointId: string
  kind: 'decision' | 'clarification' | 'correction' | 'review'
  question?: string
  detail?: string
  message: string
  options: readonly { id: string; label: string; description?: string }[]
  questions?: readonly SceneGenerationQuestion[]
  allowedReplies: readonly SceneGenerationReplyInput['kind'][]
  candidateSnapshotId?: string
}
export type SceneGenerationOperation = {
  projectId: string
  sceneId: string
  operationId: string
  threadId: string
  branchId: string
}

/** 分叉来源的安全展示事实；只含摘要与时间，不含操作、线程或检查点标识。 */
export type SceneGenerationForkOrigin = {
  summary: string
  createdAt?: string
}

/** 分叉建立的新操作和来源展示事实。 */
export type SceneGenerationForkResult = SceneGenerationOperation & {
  forkFrom: SceneGenerationForkOrigin
}

export type SceneGenerationResult = SceneGenerationOperation & {
  commitId: string
  preview: SceneGenerationPreview
}

export type SceneGenerationStatus = SceneGenerationOperation & {
  state: SceneGenerationState
  phase: SceneGenerationPhase
  attempt: number
  sequence: number
  canResume: boolean
  resumeReason?: string
  interaction?: SceneGenerationInteraction
  result?: SceneGenerationResult
  failure?: SceneGenerationPublicFailure
  rollbackCommitId?: string
  checkpointId?: string
  candidateSnapshotId?: string
}

export type SceneGenerationProgress = SceneGenerationStatus & { message: string }

export type SceneGenerationReplyReceipt = SceneGenerationOperation & {
  interactionId: string
  replyId: string
  accepted: true
}

export type SceneGenerationCheckpointView = SceneGenerationOperation & {
  checkpointId: string
  phase: SceneGenerationPhase
  summary: string
  decisions: readonly { interactionId: string; reply: SceneGenerationReplyInput }[]
  differences: readonly { filePath: string; beforeDigest?: string; afterDigest?: string }[]
  preview?: SceneGenerationPreview
  canView: boolean
  /** 当前构建能否从该检查点继续执行。与 canReply 分开，不用回复资格冒充续跑。 */
  canContinue: boolean
  /** 能否从该检查点复制草稿、输入与候选修订到新分支；与续跑资格分开。 */
  canFork: boolean
  /** 能否在当前等待上提交本阶段已实现的人工回复；旧记录缺失时不视为可回复。 */
  canReply?: boolean
  reason?: string
}

export type SceneGenerationHistory = {
  branches: readonly { branchId: string; sourceBranchId?: string; checkpointId?: string }[]
  checkpoints: readonly SceneGenerationCheckpointView[]
  nextCursor?: string
}

export type SceneGenerationMemoryClearResult = { threadId: string; cleared: true }
