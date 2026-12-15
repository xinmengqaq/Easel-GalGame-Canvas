import type {
  ForkSceneGenerationFromHistory,
  ListSceneGenerationHistoryForScene,
  ReadSceneGenerationCheckpoint,
  ReplySceneGenerationInteraction,
  RetrySceneGenerationRepair,
  SceneGenerationResumeRequest,
  SceneGenerationScope,
  StartSceneGeneration
} from '@shared/sceneGenerationRequest'
import type {
  SceneGenerationFork,
  SceneGenerationHistoryDetail,
  SceneGenerationHistoryPage,
  SceneGenerationRenderInteraction,
  SceneGenerationRenderProgressEvent,
  SceneGenerationRenderStage,
  SceneGenerationRenderStatus
} from '@shared/sceneGenerationRender'
import type { AjaxResult } from '@shared/result'

export type GenerationFixtureScenario =
  | 'idle'
  | 'startFailure'
  | 'runFailure'
  | 'runFailureWithoutFacts'
  | 'runCommitUnknown'
  | 'runCandidateConflict'
  | 'running'
  | 'progressEvents'
  | 'decision'
  | 'questions'
  | 'questionsSingle'
  | 'questionsFailure'
  | 'questionsNext'
  | 'questionsFollowup'
  | 'questionsAnswered'
  | 'clarification'
  | 'correction'
  | 'review'
  | 'paused'
  | 'cancelling'
  | 'completed'
  | 'failed'
  | 'repairFailure'
  | 'failureWithoutFacts'
  | 'commitUnknown'
  | 'candidateConflict'
  | 'cancelled'
  | 'historyRecords'
  | 'historyEmpty'
  | 'historyLoading'
  | 'historyError'

export interface SceneGenerationFixture {
  start(request: StartSceneGeneration): AjaxResult<SceneGenerationRenderStatus>
  retryRepair(request: RetrySceneGenerationRepair): AjaxResult<SceneGenerationRenderStatus>
  status(request: SceneGenerationScope): AjaxResult<SceneGenerationRenderStatus>
  reply(request: ReplySceneGenerationInteraction): AjaxResult<SceneGenerationRenderStatus>
  pause(request: SceneGenerationScope): AjaxResult<SceneGenerationRenderStatus>
  resume(request: SceneGenerationResumeRequest): AjaxResult<SceneGenerationRenderStatus>
  cancel(request: SceneGenerationScope): AjaxResult<SceneGenerationRenderStatus>
  listHistory(
    request: ListSceneGenerationHistoryForScene
  ): AjaxResult<SceneGenerationHistoryPage> | Promise<AjaxResult<SceneGenerationHistoryPage>>
  readCheckpoint(
    request: ReadSceneGenerationCheckpoint
  ): AjaxResult<SceneGenerationHistoryDetail>
  fork(request: ForkSceneGenerationFromHistory): AjaxResult<SceneGenerationFork>
  subscribeProgress(
    request: SceneGenerationScope & { readonly threadId: string; readonly branchId: string },
    publish: (event: SceneGenerationRenderProgressEvent) => void
  ): () => void
  stopProgress(): void
}

export const stageMessage: Record<SceneGenerationRenderStage, string> = {
  readingInput: '正在读取已保存编排与输入',
  generating: 'AI 正在生成候选脚本',
  validating: '正在校验候选脚本或按校验结果修正',
  waitingReview: '候选已就绪，等待你的决定',
  committing: '正在提交作品',
  completed: '作品已提交',
  failed: '本次生成未完成',
  cancelled: '本次生成已取消',
  paused: '已暂停，可继续'
}

export const decisionInteraction: SceneGenerationRenderInteraction = {
  interactionId: 'fixture-interaction-decision',
  checkpointId: 'fixture-checkpoint',
  kind: 'decision',
  question: '旧友身份要在这里挑明吗？',
  detail: '人物设定要求先隐藏身份，场景目标希望两人当场相认。',
  message: '初稿已经完成，有一个创作冲突需要你决定。',
  options: [
    { id: 'reveal', label: '现在挑明', description: '让两人在站台当场相认' },
    { id: 'hide', label: '继续隐藏', description: '把相认留到下一场' }
  ],
  allowedReplies: ['select']
}

function fixtureOptions(
  questionId: string,
  labels: readonly [string, string, string]
): { id: string; label: string; description: string }[] {
  return labels.map((label, index) => ({
    id: `${questionId}-option-${index + 1}`,
    label,
    description: `${label}的说明`
  }))
}

export const fourQuestionInteraction: SceneGenerationRenderInteraction = {
  interactionId: 'fixture-interaction-questions',
  checkpointId: 'fixture-checkpoint',
  kind: 'decision',
  message: '这一场有四个创作决定，答完后继续生成。',
  options: [],
  questions: [
    {
      questionId: 'q1',
      prompt: '两人在站台要不要相认？',
      detail: '人物设定要求先隐藏身份。',
      options: fixtureOptions('q1', ['当场相认', '继续隐藏', '只交换眼神'])
    },
    {
      questionId: 'q2',
      prompt: '雨声停在什么时候？',
      options: fixtureOptions('q2', ['对白开始时', '离开站台时', '贯穿整场'])
    },
    {
      questionId: 'q3',
      prompt: '末班车的广播怎么处理？',
      options: fixtureOptions('q3', ['完整播报', '只留远处声音', '不使用广播'])
    },
    {
      questionId: 'q4',
      prompt: '告别后角色先做什么？',
      options: fixtureOptions('q4', ['回头看伞', '直接上车', '在站台停留'])
    }
  ],
  allowedReplies: ['answers', 'discard']
}

export const singleQuestionInteraction: SceneGenerationRenderInteraction = {
  ...fourQuestionInteraction,
  interactionId: 'fixture-interaction-question',
  message: '这一场有一个创作决定，确认后继续生成。',
  questions: fourQuestionInteraction.questions?.slice(0, 1)
}

export const followupQuestionInteraction: SceneGenerationRenderInteraction = {
  interactionId: 'fixture-interaction-question-2',
  checkpointId: 'fixture-checkpoint',
  kind: 'decision',
  message: '上一题已经记下。这一场还有一个新的创作决定。',
  options: [],
  questions: [
    {
      questionId: 'q2',
      prompt: '雨停之后先写什么？',
      detail: '不要沿用上一题的选项。',
      options: fixtureOptions('q2', ['写脚步', '写广播', '写沉默'])
    }
  ],
  allowedReplies: ['answers', 'discard']
}
export const clarificationInteraction: SceneGenerationRenderInteraction = {
  interactionId: 'fixture-interaction-clarification',
  checkpointId: 'fixture-checkpoint',
  kind: 'clarification',
  question: '这一幕的雨要一直下吗？',
  message: '候选已经写出，但雨声的时长需要你补充。',
  options: [
    { id: 'stop', label: '雨停', description: '对白开始时收掉雨声' },
    { id: 'keep', label: '继续下雨', description: '雨声贯穿整场' }
  ],
  allowedReplies: ['select', 'clarify']
}

export const correctionInteraction: SceneGenerationRenderInteraction = {
  interactionId: 'fixture-interaction-correction',
  checkpointId: 'fixture-checkpoint',
  kind: 'correction',
  message: '上一版候选有两处对白冲突，需要你指认保留哪一版。',
  detail: '按你的修改重新写一遍，然后再次等你审阅。',
  options: [],
  allowedReplies: ['revise', 'discard']
}

export const reviewInteraction: SceneGenerationRenderInteraction = {
  interactionId: 'fixture-interaction-review',
  checkpointId: 'fixture-checkpoint',
  kind: 'review',
  message: '候选已生成，等你审阅。',
  options: [],
  allowedReplies: ['accept', 'revise', 'discard'],
  candidateSnapshotId: 'fixture-candidate'
}

const inputSummary = {
  canvasId: 'canvas-1',
  arrangementVersion: 'fixture-v1',
  documentCount: 2,
  assetCount: 3,
  promptCount: 1,
  fieldBindingCount: 2,
  relationCount: 2,
  confirmedControlCount: 0
} as const

const fixtureRecentProgress = [
  {
    sequence: 1,
    createdAt: new Date(2026, 9, 21, 10, 24, 0).toISOString(),
    stage: 'readingInput' as const,
    message: stageMessage.readingInput
  },
  {
    sequence: 2,
    createdAt: new Date(2026, 9, 21, 10, 24, 20).toISOString(),
    stage: 'generating' as const,
    message: stageMessage.generating
  },
  {
    sequence: 3,
    createdAt: new Date(2026, 9, 21, 10, 24, 40).toISOString(),
    stage: 'validating' as const,
    message: stageMessage.validating
  },
  {
    sequence: 4,
    createdAt: new Date(2026, 9, 21, 10, 25, 0).toISOString(),
    stage: 'generating' as const,
    message: '等待模型响应（连接较慢时可继续等待或取消）'
  },
  {
    sequence: 5,
    createdAt: new Date(2026, 9, 21, 10, 25, 20).toISOString(),
    stage: 'validating' as const,
    message: stageMessage.validating
  },
  {
    sequence: 6,
    createdAt: new Date(2026, 9, 21, 10, 25, 40).toISOString(),
    stage: 'waitingReview' as const,
    message: stageMessage.waitingReview
  }
]

export function baseStatus(identity: {
  projectId: string
  sceneId: string
}): SceneGenerationRenderStatus {
  return {
    projectId: identity.projectId,
    sceneId: identity.sceneId,
    operationId: 'fixture-operation',
    threadId: 'fixture-thread',
    branchId: 'fixture-branch',
    state: 'running',
    stage: 'generating',
    stageMessage: stageMessage.generating,
    attempt: 0,
    sequence: 3,
    checkpointId: 'fixture-checkpoint',
    canPause: true,
    canResume: false,
    canCancel: true,
    inputSummary,
    usage: { inputTokens: 3240, outputTokens: 4860, totalTokens: 8100, tokenLimit: null },
    recentProgress: fixtureRecentProgress,
    previewAvailable: false
  }
}
