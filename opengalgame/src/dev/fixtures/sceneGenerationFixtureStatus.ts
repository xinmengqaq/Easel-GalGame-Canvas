import { ErrorCodes } from '@common/errors/ErrorCodes'
import type { SceneGenerationRenderStatus } from '@shared/sceneGenerationRender'

import {
  baseStatus,
  clarificationInteraction,
  correctionInteraction,
  decisionInteraction,
  fourQuestionInteraction,
  followupQuestionInteraction,
  reviewInteraction,
  singleQuestionInteraction,
  stageMessage,
  type GenerationFixtureScenario
} from './sceneGenerationFixtureData'

export function statusOf(
  scenario: GenerationFixtureScenario,
  identity: { projectId: string; sceneId: string }
): SceneGenerationRenderStatus {
  const base = baseStatus(identity)
  switch (scenario) {
    case 'decision':
      return {
        ...base,
        state: 'waiting',
        stage: 'waitingReview',
        stageMessage: stageMessage.waitingReview,
        canPause: false,
        interaction: decisionInteraction
      }
    case 'questions':
    case 'questionsFailure':
      return {
        ...base,
        state: 'waiting',
        stage: 'waitingReview',
        stageMessage: stageMessage.waitingReview,
        canPause: false,
        interaction: fourQuestionInteraction
      }
    case 'questionsSingle':
    case 'questionsNext':
      return {
        ...base,
        state: 'waiting',
        stage: 'waitingReview',
        stageMessage: stageMessage.waitingReview,
        canPause: false,
        interaction: singleQuestionInteraction
      }
    case 'questionsFollowup':
      return {
        ...base,
        state: 'waiting',
        stage: 'waitingReview',
        stageMessage: stageMessage.waitingReview,
        canPause: false,
        interaction: followupQuestionInteraction
      }
    case 'questionsAnswered':
      return {
        ...base,
        state: 'running',
        stage: 'generating',
        stageMessage: stageMessage.generating,
        answeredQuestions: [
          {
            questionId: 'q1',
            prompt: '两人在站台要不要相认？',
            optionId: 'q1-option-2',
            label: '继续隐藏',
            description: '继续隐藏的说明',
            body: '留到下一场再相认'
          }
        ]
      }
    case 'clarification':
      return {
        ...base,
        state: 'waiting',
        stage: 'waitingReview',
        stageMessage: stageMessage.waitingReview,
        canPause: false,
        interaction: clarificationInteraction
      }
    case 'correction':
      return {
        ...base,
        state: 'waiting',
        stage: 'waitingReview',
        stageMessage: stageMessage.waitingReview,
        canPause: false,
        interaction: correctionInteraction
      }
    case 'review':
      return {
        ...base,
        state: 'waiting',
        stage: 'waitingReview',
        stageMessage: stageMessage.waitingReview,
        canPause: false,
        candidateSnapshotId: 'fixture-candidate',
        previewAvailable: true,
        interaction: reviewInteraction
      }
    case 'paused':
      return {
        ...base,
        state: 'interrupted',
        stage: 'paused',
        stageMessage: stageMessage.paused,
        canPause: false,
        canResume: true
      }
    case 'cancelling':
      return {
        ...base,
        state: 'cancelling',
        stage: 'generating',
        stageMessage: '正在取消这次生成',
        canPause: false,
        canCancel: false
      }
    case 'completed':
      return {
        ...base,
        state: 'succeeded',
        stage: 'completed',
        stageMessage: stageMessage.completed,
        canPause: false,
        canCancel: false,
        result: { commitId: 'fixture-commit' }
      }
    case 'failed':
      return {
        ...base,
        state: 'failed',
        stage: 'failed',
        stageMessage: stageMessage.failed,
        canPause: false,
        canCancel: false,
        candidateSnapshotId: 'fixture-candidate',
        failure: {
          code: ErrorCodes.operationConflict,
          message: '模型调用失败，本次生成未完成',
          reason: 'modelFailure',
          failureClass: 'modelTransient',
          nextActions: ['retryOperation', 'viewCandidate'],
          reference: '4f9c2a71d8e6',
          unverified: false
        }
      }
    case 'repairFailure':
      return {
        ...base,
        state: 'failed',
        stage: 'failed',
        stageMessage: stageMessage.failed,
        canPause: false,
        canCancel: false,
        mode: 'repair',
        repairSource: {
          operationId: 'fixture-operation',
          threadId: 'fixture-thread',
          branchId: 'fixture-branch',
          checkpointId: 'fixture-checkpoint',
          candidateSnapshotId: 'fixture-candidate'
        },
        checkpointId: 'fixture-checkpoint',
        candidateSnapshotId: 'fixture-candidate',
        userMessages: [{ kind: 'revise', body: '把相认放到结尾', round: 1 }],
        failure: {
          code: ErrorCodes.operationConflict,
          message: '修正轮没有完成，可以携带这次修改要求重试。',
          reason: 'modelFailure',
          failureClass: 'noProgress',
          nextActions: ['retryOperation', 'viewCandidate'],
          reference: '7c14d8e6a2f9',
          unverified: false
        }
      }
    case 'failureWithoutFacts': {
      const legacyBase = { ...base }
      delete legacyBase.recentProgress
      return {
        ...legacyBase,
        state: 'failed',
        stage: 'failed',
        stageMessage: stageMessage.failed,
        canPause: false,
        canCancel: false,
        failure: {
          code: ErrorCodes.operationConflict,
          message: '模型连接中断，本次生成未完成。',
          unverified: false
        }
      }
    }
    case 'commitUnknown':
      return {
        ...base,
        state: 'failed',
        stage: 'failed',
        stageMessage: stageMessage.failed,
        canPause: false,
        canCancel: false,
        failure: {
          code: ErrorCodes.operationConflict,
          message: '提交结果待核对',
          reference: 'c0a17b93e52d',
          unverified: true
        }
      }
    case 'candidateConflict':
      return {
        ...base,
        state: 'failed',
        stage: 'failed',
        stageMessage: stageMessage.failed,
        canPause: false,
        canCancel: false,
        failure: {
          code: ErrorCodes.operationConflict,
          message: '候选或基线冲突，需要重新核对',
          unverified: false
        }
      }
    case 'cancelled':
      return {
        ...base,
        state: 'cancelled',
        stage: 'cancelled',
        stageMessage: stageMessage.cancelled,
        canPause: false,
        canCancel: false
      }
    case 'progressEvents':
      return {
        ...base,
        state: 'succeeded',
        stage: 'completed',
        stageMessage: stageMessage.completed,
        canPause: false,
        canResume: false,
        canCancel: false
      }
    case 'historyRecords':
    case 'historyEmpty':
    case 'historyLoading':
    case 'historyError':
      return {
        ...base,
        state: 'succeeded',
        stage: 'completed',
        stageMessage: stageMessage.completed,
        canPause: false,
        canCancel: false
      }
    default:
      return base
  }
}
