/**
 * 生成状态与失败分类的无特权契约。
 *
 * 渲染端只消费这些纯值和纯判定；它们不读取主进程状态、文件或模型，
 * 因此主进程投影与页面可以使用同一份规则而不互相导入实现。
 */

export type SceneGenerationState =
  | 'pending'
  | 'running'
  | 'waiting'
  | 'committing'
  | 'interrupted'
  | 'cancelling'
  | 'succeeded'
  | 'failed'
  | 'cancelled'

export type SceneGenerationStep =
  | 'preparing'
  | 'generating'
  | 'reading'
  | 'validating'
  | 'correcting'
  | 'converting'
  | 'committing'
  | 'rollingBack'

export type SceneGenerationPhase =
  | 'preparing'
  | 'generating'
  | 'reading'
  | 'validating'
  | 'correcting'
  | 'waiting'
  | 'converting'
  | 'committing'
  | 'completed'
  | 'failed'
  | 'cancelled'
  | 'rollingBack'

export type FailureClass =
  | 'inputInvalid'
  | 'blocked'
  | 'modelTransient'
  | 'modelAuth'
  | 'modelRejected'
  | 'contextOverflow'
  | 'outputContract'
  | 'noProgress'
  | 'correctionsExhausted'
  | 'internal'

export type NextAction =
  | 'retryOperation'
  | 'retryRepair'
  | 'regenerate'
  | 'checkConnection'
  | 'reviseRequirement'
  | 'reduceInput'
  | 'viewCandidate'
  | 'resume'
  | 'verifyTask'
  | 'returnToCanvas'
  | 'viewInputSummary'
  | 'discard'

export const NEXT_ACTIONS: Record<FailureClass, readonly NextAction[]> = {
  inputInvalid: ['returnToCanvas', 'viewInputSummary'],
  blocked: ['reviseRequirement', 'returnToCanvas', 'discard'],
  modelTransient: ['retryOperation', 'viewCandidate'],
  modelAuth: ['checkConnection', 'viewInputSummary'],
  modelRejected: ['reviseRequirement', 'viewInputSummary'],
  contextOverflow: ['reduceInput', 'viewInputSummary'],
  outputContract: ['viewCandidate', 'retryOperation', 'regenerate'],
  noProgress: ['retryRepair', 'viewCandidate', 'regenerate'],
  correctionsExhausted: ['reviseRequirement', 'discard'],
  internal: ['verifyTask']
}

export function isTerminalState(state: SceneGenerationState): boolean {
  return state === 'succeeded' || state === 'failed' || state === 'cancelled'
}

const PHASE_BY_STEP: Record<SceneGenerationStep, SceneGenerationPhase> = {
  preparing: 'preparing',
  generating: 'generating',
  reading: 'reading',
  validating: 'validating',
  correcting: 'correcting',
  converting: 'converting',
  committing: 'committing',
  rollingBack: 'rollingBack'
}

export function phaseOf(
  state: SceneGenerationState,
  step?: SceneGenerationStep
): SceneGenerationPhase {
  switch (state) {
    case 'succeeded':
      return 'completed'
    case 'failed':
      return 'failed'
    case 'cancelled':
      return 'cancelled'
    case 'waiting':
      return 'waiting'
    case 'interrupted':
      return step ? PHASE_BY_STEP[step] : 'waiting'
    case 'committing':
      return step ? PHASE_BY_STEP[step] : 'committing'
    case 'cancelling':
      return step ? PHASE_BY_STEP[step] : 'preparing'
    case 'pending':
    case 'running':
      return step ? PHASE_BY_STEP[step] : 'preparing'
  }
}

export function failureClassOfLegacyReason(reason: string): FailureClass | undefined {
  switch (reason) {
    case 'noInformationGain':
      return 'noProgress'
    case 'missingCandidateWrite':
    case 'outputTruncated':
    case 'missingStructuredResult':
    case 'structuredOutput':
      return 'outputContract'
    case 'modelFailure':
      return 'modelTransient'
    case 'modelRejected':
      return 'modelRejected'
    case 'modelAccess':
      return 'modelAuth'
    case 'contextOverflow':
      return 'contextOverflow'
    case 'correctionsExhausted':
      return 'correctionsExhausted'
    default:
      return undefined
  }
}
