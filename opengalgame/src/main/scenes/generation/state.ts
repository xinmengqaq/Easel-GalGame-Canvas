import type {
  ForkSceneGeneration,
  ReadSceneGenerationCheckpoint,
  ReplySceneGenerationInteraction,
  SceneGenerationInputs,
  SceneGenerationPolicy
} from '@shared/sceneGenerationRequest'
import type {
  SceneGenerationCheckpointView,
  SceneGenerationInteraction,
  SceneGenerationOperation,
  SceneGenerationPreview,
  SceneGenerationRepairSource,
  SceneGenerationResult,
  SceneGenerationRunMode,
  SceneGenerationState,
  SceneGenerationStep
} from '@shared/sceneGenerationView'
import type { SceneGenerationTimelineEntry } from '@shared/sceneGenerationRender'
import type { SceneSourceLocation } from '@main/scenes/SceneSourceLocation'
import type { SceneBaselineState, SceneLockState } from '@main/scenes/generation/request'
import type {
  FailureClass,
  SceneGenerationFailureReason
} from '@shared/sceneGenerationFailure'
import type { SceneGenerationFailureFact } from './failure'
import type { SceneAssetCategory } from '@main/scenes/SceneAssetReference'
import type { SceneIdentity } from '@main/scenes/SceneIdentity'
/* src/modules/scene-generation/models/SceneGenerationExecution.ts */

export interface SceneGenerationBaseline {
  readonly commitId: string
  readonly affectedFiles: readonly { relativePath: string; digest?: string }[]
  readonly lockState: SceneLockState
}

export interface SceneGenerationVersionFacts {
  readonly baselineState: SceneBaselineState
  readonly lockState: SceneLockState
}

export interface SceneGenerationWorkspace {
  readonly workspaceId: string
  readonly rootDirectory: string
  readonly sceneDirectory: string
}

export type SceneGenerationInterruptReason =
  'paused' | 'candidateConflict' | 'commitUnknown' | 'writeUnknown' | 'readInterrupted'

export interface SceneGenerationRepairContext {
  readonly sourceOperationId: string
  readonly sourceThreadId: string
  readonly sourceBranchId: string
  readonly sourceCheckpointId: string
  readonly sourceCandidateSnapshotId: string
  readonly candidatePath: string
  readonly instruction: string
  readonly summary: string
  readonly confirmedReplies: readonly {
    readonly kind: 'revise' | 'clarify'
    readonly body: string
  }[]
  readonly unresolvedIssues: readonly string[]
  readonly validationReport?: SceneValidationReport
  readonly failureClass?: FailureClass
  readonly failureReason?: SceneGenerationFailureReason
  readonly failureMessage?: string
}

export interface SceneGenerationBudget {
  readonly correctionsUsed: number
  readonly modelCallsUsed: number
  readonly toolCallsUsed: number
  readonly activeElapsedMs: number
  readonly inputTokens?: number
  readonly outputTokens?: number
  readonly totalTokens?: number
  readonly tokenLimit?: number | null
}

export interface SceneGenerationLiveProgress {
  readonly activity: 'model' | 'tool' | 'waitingModel'
  readonly lastActivityAt: string
  readonly lastToolName?: string
  readonly noNewInformationStreak?: number
}

/**
 * 本操作内已通过生成侧校验并发布的候选修订。
 * 只由宿主在执行记录中追加，用来授权按原检查点/修订打开的只读预览；不是任意 Git 对象目录。
 */
export interface SceneGenerationPublishedCandidate {
  readonly candidateSnapshotId: string
  readonly checkpointId: string
  readonly artifactValidation: SceneValidationReport
}

export interface SceneGenerationExecution extends SceneGenerationOperation {
  readonly fingerprint: string
  readonly source: SceneSourceLocation
  readonly inputSnapshot: SceneGenerationInputs
  readonly policy: SceneGenerationPolicy
  readonly reviewCandidate: boolean
  readonly baseline: SceneGenerationBaseline
  readonly state: SceneGenerationState
  readonly step?: SceneGenerationStep
  readonly attempt: number
  readonly sequence: number
  readonly budget: SceneGenerationBudget
  readonly live?: SceneGenerationLiveProgress
  readonly createdAt?: string
  readonly updatedAt?: string
  readonly mode?: SceneGenerationRunMode
  readonly repairSource?: SceneGenerationRepairSource
  readonly repairContext?: SceneGenerationRepairContext
  readonly repairInputSnapshotId?: string
  readonly workspace?: SceneGenerationWorkspace
  readonly checkpointId?: string
  readonly candidateSnapshotId?: string
  readonly interaction?: SceneGenerationInteraction
  readonly replies: readonly ReplySceneGenerationInteraction[]
  readonly pendingReply?: ReplySceneGenerationInteraction
  /** 分叉来源身份；同时记录来源操作和复制到新分支的不可变修订。 */
  readonly fork?: ReadSceneGenerationCheckpoint & {
    readonly sourceOperationId?: string
    readonly candidateSnapshotId?: string
  }
  readonly forkRequest?: ForkSceneGeneration
  readonly result?: SceneGenerationResult
  readonly preview?: SceneGenerationPreview
  readonly failure?: SceneGenerationFailureFact
  readonly rollbackCommitId?: string
  readonly workspaceCleanupPending?: boolean
  /**
   * 正式作品已提交，但可提交结果的暂停/恢复边界清理尚未完成。
   * 只用于重试清理，不代表提交失败或允许再次提交。
   */
  readonly pauseBoundaryCleanupPending?: boolean
  readonly requiresCleanup?: boolean
  readonly cancellationRequested?: boolean
  readonly interruptReason?: SceneGenerationInterruptReason
  readonly pauseRequested?: boolean
  readonly artifactValidation?: SceneValidationReport
  /**
   * 本操作按发布顺序记录的候选修订；旧记录缺字段时保持缺失。
   * 当前候选的校验结论仍以 artifactValidation 为准，历史修订只用于只读预览授权。
   */
  readonly publishedCandidates?: readonly SceneGenerationPublishedCandidate[]
  readonly timeline?: readonly SceneGenerationTimelineEntry[]
  readonly resumeReason?: string
}

export interface SceneGenerationCandidate {
  readonly candidateSnapshotId: string
  readonly artifact: SceneGenerationArtifact
  readonly preview: SceneGenerationPreview
  readonly assetChanges: readonly string[]
}

export interface SceneGenerationCheckpoint {
  readonly view: SceneGenerationCheckpointView
  readonly execution: SceneGenerationExecution
  readonly candidateSnapshotId?: string
  readonly summary?: string
  readonly unresolvedIssues?: readonly string[]
}

export interface SceneGenerationWorkflowProgress {
  readonly step?: SceneGenerationStep
  /** 需作者决定的等待只能与完整交互一起发布；缺省表示这次进度不建立等待。 */
  readonly interaction?: SceneGenerationInteraction
  /** 等待进度与交互、检查点、候选写入同一条执行记录，避免重开后靠猜测补全。 */
  readonly state?: 'waiting'
  readonly attempt: number
  readonly budget: SceneGenerationBudget
  readonly artifactValidation?: SceneValidationReport
  readonly live?: SceneGenerationLiveProgress
  readonly checkpointId?: string
  readonly candidateSnapshotId?: string
  readonly retryCount?: number
}

export type SceneGenerationWorkflowOutcome = {
  checkpointId: string
  candidateSnapshotId?: string
  budget: SceneGenerationBudget
} & (
  | { state: 'ready'; candidateSnapshotId: string }
  | { state: 'waiting'; interaction: SceneGenerationInteraction }
  | { state: 'interrupted'; interruptReason?: SceneGenerationInterruptReason }
)

export type SceneGenerationCandidateRevisionRecord = {
  readonly candidateSnapshotId: string
}

export interface SceneGenerationRuntime {
  readonly execution: SceneGenerationExecution
  readonly signal: AbortSignal
  readonly userAbortSignal: AbortSignal
  readonly activeTimeoutSignal: AbortSignal
  readonly publishProgress: (
    progress: SceneGenerationWorkflowProgress
  ) => Promise<SceneGenerationExecution>
  readonly recordCandidateRevision: (
    revision: SceneGenerationCandidateRevisionRecord
  ) => Promise<SceneGenerationExecution>
  readonly recordFailure: (failure: SceneGenerationFailureFact) => Promise<SceneGenerationExecution>
}

export type SceneGenerationCommitState =
  | { state: 'notCommitted' }
  | { state: 'committed'; commitId: string }
  | { state: 'rollbackRequired'; commitId: string }
  | { state: 'unknown' }

/* src/modules/scene-generation/models/SceneGenerationArtifact.ts */

export type SceneReferenceOutcome =
  'matched' | 'missing' | 'external' | 'invalid-path' | 'cleared' | 'unauthorized'

export type SceneCommandRecognition = 'recognized' | 'unknown'

export type SceneArgumentRecognition = 'recognized' | 'invalid'

export type SceneSyntaxContract = 'generated-candidate'

export type SceneSyntaxContractIssue = 'unknown-command' | 'unsupported-dialogue'

export type SceneDialogueSpeaker =
  'implicit' | 'inherited' | 'cleared' | 'explicit' | 'numeric-zero'

export interface SceneAssetUse {
  readonly category: SceneAssetCategory
  readonly outcome: SceneReferenceOutcome
  readonly assetId?: string
  readonly reference?: string
  readonly line?: number
}

export interface SceneGenerationStatement {
  readonly sequence: number
  readonly command: string
  readonly commandRecognition: SceneCommandRecognition
  readonly argumentRecognition: SceneArgumentRecognition
  readonly content: string
  readonly assetUses: readonly SceneAssetUse[]
  readonly dialogueSpeaker?: SceneDialogueSpeaker
  readonly syntaxContract?: SceneSyntaxContract
  readonly contractIssue?: SceneSyntaxContractIssue
  readonly contractMessage?: string
  readonly automaticAdvance?: boolean
  readonly waitsForPlayer?: boolean
  readonly skipped?: boolean
  readonly jumpTarget?: number
}

export interface SceneGenerationArtifact {
  readonly scene: SceneIdentity
  readonly hasEntry: boolean
  readonly statements: readonly SceneGenerationStatement[]
}

/* src/modules/scene-generation/models/SceneValidationReport.ts */
export type SceneValidationIssueCode =
  | 'missing-entry'
  | 'unknown-command'
  | 'unsupported-dialogue'
  | 'invalid-argument'
  | 'scene-jump'
  | 'option-edge'
  | 'condition'
  | 'unauthorized-asset'
  | 'missing-asset'
  | 'external-asset'
  | 'invalid-path'
  | 'purpose-mismatch'
  | 'identity-mismatch'
  | 'implicit-speaker'
  | 'automatic-effect-before-end'
  | 'missing-background'
  | 'missing-character'
  | 'scene-locked'
  | 'lock-unknown'
  | 'baseline-changed'
  | 'baseline-unknown'

export const SCENE_VERSION_CONFLICT_ISSUE_CODES = [
  'scene-locked',
  'lock-unknown',
  'baseline-changed',
  'baseline-unknown'
] as const satisfies readonly SceneValidationIssueCode[]

export type SceneVersionConflictIssueCode = (typeof SCENE_VERSION_CONFLICT_ISSUE_CODES)[number]

export function isVersionConflictIssueCode(
  code: SceneValidationIssueCode
): code is SceneVersionConflictIssueCode {
  return (SCENE_VERSION_CONFLICT_ISSUE_CODES as readonly SceneValidationIssueCode[]).includes(code)
}

export interface SceneValidationIssue {
  readonly code: SceneValidationIssueCode
  readonly message: string
  readonly sequence?: number
  readonly correctable: boolean
  readonly requiresHumanDecision: boolean
  readonly reference?: string
  readonly line?: number
  readonly nearestReference?: string
  readonly nearestAssetName?: string
  readonly nearestAssetPath?: string
}

export interface SceneValidationReport {
  readonly issues: readonly SceneValidationIssue[]
}

/* src/modules/scene-generation/models/SceneCandidateJudgment.ts */

export type SceneCandidateJudgmentStatus =
  'acceptable' | 'correctable' | 'needsDecision' | 'rejected'

export interface SceneCandidateJudgment {
  readonly status: SceneCandidateJudgmentStatus
  readonly report: SceneValidationReport
}
