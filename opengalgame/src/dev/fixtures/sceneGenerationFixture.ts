import type { AjaxResult } from '@shared/result'
import { ErrorCodes } from '@common/errors/ErrorCodes'
import type { SceneGenerationScope } from '@shared/sceneGenerationRequest'
import type {
  SceneGenerationHistoryPage,
  SceneGenerationRenderProgressEvent,
  SceneGenerationRenderStatus
} from '@shared/sceneGenerationRender'

import {
  singleQuestionInteraction,
  stageMessage,
  type GenerationFixtureScenario,
  type SceneGenerationFixture
} from './sceneGenerationFixtureData'
import {
  fixtureCanFork,
  historyPage,
  historyRecordsForScenario
} from './sceneGenerationFixtureHistory'
import { statusOf } from './sceneGenerationFixtureStatus'

export type {
  GenerationFixtureScenario,
  SceneGenerationFixture
} from './sceneGenerationFixtureData'

const success = <T>(msg: string, data: T): AjaxResult<T> => ({
  code: ErrorCodes.success,
  msg,
  data
})

export function createSceneGenerationFixture(value: string | null): SceneGenerationFixture | null {
  const known: readonly GenerationFixtureScenario[] = [
    'idle',
    'startFailure',
    'runFailure',
    'runFailureWithoutFacts',
    'runCommitUnknown',
    'runCandidateConflict',
    'running',
    'progressEvents',
    'decision',
    'questions',
    'questionsSingle',
    'questionsNext',
    'questionsFailure',
    'questionsAnswered',
    'clarification',
    'correction',
    'review',
    'paused',
    'cancelling',
    'completed',
    'failed',
    'repairFailure',
    'failureWithoutFacts',
    'commitUnknown',
    'candidateConflict',
    'cancelled',
    'historyRecords',
    'historyEmpty',
    'historyLoading',
    'historyError'
  ]
  const initial = known.find((scenario) => scenario === value)
  if (!initial) return null
  let current: GenerationFixtureScenario = initial
  let identity = { projectId: 'p-01', sceneId: 'scene-1' }
  let sequence = statusOf(initial, identity).sequence
  let progressStarted = false
  let recordedAnswers: SceneGenerationRenderStatus['answeredQuestions']
  let forkIdentity: { operationId: string; threadId: string; branchId: string } | null = null

  const adopt = (scope: { projectId: string; sceneId: string }): void => {
    identity = { projectId: scope.projectId, sceneId: scope.sceneId }
  }

  /** 分叉后同一操作身份贯穿状态查询；来源阶段仍用固定操作身份。 */
  const advance = (next: GenerationFixtureScenario): SceneGenerationRenderStatus => {
    current = next
    sequence += 1
    return { ...statusOf(next, identity), ...(forkIdentity ?? {}), sequence }
  }

  const expectScope = (scope: SceneGenerationScope): AjaxResult<never> | null =>
    scope.operationId === 'fixture-operation' ||
    scope.operationId.startsWith('fixture-history-operation-') ||
    (forkIdentity !== null && scope.operationId === forkIdentity.operationId)
      ? null
      : { code: ErrorCodes.invalidRequest, msg: '夹具里没有这个生成操作' }

  let progressTimer: number | null = null

  const stopProgress = (): void => {
    if (progressTimer !== null) window.clearTimeout(progressTimer)
    progressTimer = null
  }

  const progressStatus = (
    scope: { projectId: string; sceneId: string },
    nextSequence: number
  ): SceneGenerationRenderStatus => ({
    ...statusOf('progressEvents', scope),
    state: 'running',
    stage: 'generating',
    stageMessage: stageMessage.generating,
    canPause: true,
    canResume: false,
    canCancel: true,
    sequence: nextSequence
  })

  const progressEvent = (
    identity: { projectId: string; sceneId: string },
    publish: (event: SceneGenerationRenderProgressEvent) => void
  ): void => {
    const base = progressStatus(identity, sequence)
    const valid: SceneGenerationRenderProgressEvent = {
      ...base,
      sequence: sequence + 1,
      stage: 'validating',
      stageMessage: stageMessage.validating,
      message: stageMessage.validating
    }
    const stale: SceneGenerationRenderProgressEvent = {
      ...base,
      sequence: 2,
      stage: 'failed',
      stageMessage: stageMessage.failed,
      message: '过期事件不应覆盖当前状态'
    }
    const foreign: SceneGenerationRenderProgressEvent = {
      ...valid,
      projectId: 'fixture-foreign-project',
      sequence: 9,
      stage: 'completed',
      stageMessage: stageMessage.completed,
      message: '异工程事件不应进入当前场景'
    }
    const events = [valid, stale, foreign, valid]
    let index = 0
    const next = (): void => {
      const event = events[index]
      index += 1
      if (!event) {
        progressTimer = null
        return
      }
      publish(event)
      progressTimer = index < events.length ? window.setTimeout(next, 220) : null
    }
    progressTimer = window.setTimeout(next, 700)
  }

  return {
    start(request) {
      adopt(request)
      forkIdentity = null
      if (initial === 'progressEvents') {
        progressStarted = true
        current = 'progressEvents'
        sequence += 1
        return success('场景生成已启动', progressStatus(identity, sequence))
      }
      if (initial === 'startFailure') {
        return {
          code: ErrorCodes.invalidConfig,
          msg: '当前没有可用的模型连接，生成没有启动。'
        }
      }
      if (initial === 'runFailure') return success('场景生成已启动', advance('failed'))
      if (initial === 'runFailureWithoutFacts')
        return success('场景生成已启动', advance('failureWithoutFacts'))
      if (initial === 'runCommitUnknown') return success('场景生成已启动', advance('commitUnknown'))
      if (initial === 'runCandidateConflict')
        return success('场景生成已启动', advance('candidateConflict'))
      return success('场景生成已启动', advance('running'))
    },
    retryRepair(request) {
      adopt(request)
      if (request.repair.instruction.trim() === '') {
        return { code: ErrorCodes.invalidRequest, msg: '修改正文不能为空' }
      }
      if (
        (request.repair.sourceOperationId !== 'fixture-operation' &&
          !request.repair.sourceOperationId.startsWith('fixture-history-operation-')) ||
        request.repair.sourceThreadId !== 'fixture-thread' ||
        request.repair.sourceBranchId !== 'fixture-branch' ||
        request.repair.sourceCheckpointId !== 'fixture-checkpoint' ||
        request.repair.candidateSnapshotId !== 'fixture-candidate'
      ) {
        return { code: ErrorCodes.invalidRequest, msg: '来源修复身份已过期' }
      }
      if (statusOf(current, identity).state !== 'failed') {
        return { code: ErrorCodes.operationConflict, msg: '来源修复不能重跑，已保留原失败记录' }
      }
      return success('修复重跑已启动', advance('running'))
    },
    status(request) {
      const invalid = expectScope(request)
      if (invalid) return invalid
      adopt(request)
      const status =
        current === 'progressEvents' && progressStarted
          ? { ...progressStatus(identity, sequence), ...(forkIdentity ?? {}) }
          : { ...statusOf(current, identity), ...(forkIdentity ?? {}), sequence }
      return success(
        '生成状态已读取',
        current === 'questionsFollowup' && recordedAnswers
          ? { ...status, answeredQuestions: recordedAnswers }
          : status
      )
    },
    reply(request) {
      const invalid = expectScope(request)
      if (invalid) return invalid
      const kind = request.reply.kind
      if (current === 'questionsFailure' && kind === 'answers') {
        return { code: ErrorCodes.operationConflict, msg: '这次回答没有保存，请修改后重新提交。' }
      }
      if (current === 'questionsNext' && request.reply.kind === 'answers') {
        recordedAnswers = request.reply.answers.map((answer) => {
          const question = singleQuestionInteraction.questions?.find(
            (item) => item.questionId === answer.questionId
          )
          const option = question?.options.find((item) => item.id === answer.optionId)
          const body = answer.body?.trim()
          return {
            questionId: answer.questionId,
            prompt: question?.prompt ?? answer.questionId,
            optionId: answer.optionId,
            label: option?.label ?? answer.optionId,
            description: option?.description ?? '',
            ...(body ? { body } : {})
          }
        })
        return success('回复已接收', {
          ...advance('questionsFollowup'),
          answeredQuestions: recordedAnswers
        })
      }
      if (kind === 'answers') return success('回复已接收', advance('questionsAnswered'))
      if (kind === 'accept') return success('回复已接收', advance('completed'))
      if (kind === 'discard') return success('回复已接收', advance('cancelled'))
      if (kind === 'revise' || kind === 'clarify' || kind === 'select') {
        return success('回复已接收', advance('running'))
      }
      return { code: ErrorCodes.invalidRequest, msg: '夹具不支持这种回复' }
    },
    pause(request) {
      const invalid = expectScope(request)
      if (invalid) return invalid
      return success('生成已暂停', advance('paused'))
    },
    resume(request) {
      const invalid = expectScope(request)
      if (invalid) return invalid
      if ('recovery' in request) {
        if (request.recovery === 'cleanup') {
          return success('提交后清理已重试', {
            ...statusOf(current, identity),
            cleanupPending: false,
            canRetryCleanup: false
          })
        }
        return success('已继续未完成的生成', {
          ...statusOf(current, identity),
          state: 'pending',
          canResumeUnfinished: false
        })
      }
      if (request.checkpointId !== 'fixture-checkpoint') {
        return { code: ErrorCodes.operationConflict, msg: '恢复身份已过期' }
      }
      return success('生成已继续', advance('running'))
    },
    cancel(request) {
      const invalid = expectScope(request)
      if (invalid) return invalid
      return success('生成已取消', advance('cancelled'))
    },
    listHistory(request) {
      adopt(request)
      const limit = Math.min(Math.max(request.limit, 1), 100)
      if (current === 'historyError' && limit > 1) {
        return {
          code: ErrorCodes.communicationFailed,
          msg: '场景历史暂时读取失败，画布和作品都没有受影响。'
        }
      }
      const records = historyRecordsForScenario(current, identity)
      const page = historyPage(records, request.cursor, limit)
      const data: SceneGenerationHistoryPage = { items: page, unfinished: [] }
      if (current === 'historyLoading' && limit > 1) {
        return new Promise<AjaxResult<SceneGenerationHistoryPage>>((resolve) => {
          setTimeout(() => resolve(success('场景历史已读取', data)), 1400)
        })
      }
      return success('场景历史已读取', data)
    },
    readCheckpoint(request) {
      adopt(request)
      const found = historyRecordsForScenario(current, identity).find(
        (record) => record.checkpointId === request.checkpointId
      )
      if (!found) return { code: ErrorCodes.invalidRequest, msg: '夹具里没有这个检查点' }
      const canFork = fixtureCanFork(found)
      return success('检查点已读取', {
        ...found,
        canFork,
        ...(canFork ? {} : { forkReason: '这条记录没有可复制的候选修订' })
      })
    },
    fork(request) {
      adopt(request)
      const found = historyRecordsForScenario(current, identity).find(
        (record) =>
          record.checkpointId === request.checkpointId &&
          record.threadId === request.threadId &&
          record.branchId === request.branchId
      )
      if (!found) return { code: ErrorCodes.invalidRequest, msg: '夹具里没有这条历史记录' }
      if (!fixtureCanFork(found)) {
        return { code: ErrorCodes.operationConflict, msg: '这条记录没有可复制的候选修订' }
      }
      forkIdentity = {
        operationId: 'fixture-fork-operation',
        threadId: found.threadId,
        branchId: `${found.branchId}-fork`
      }
      return success('已从历史创建新分支', {
        status: advance('running'),
        source: { summary: found.message, createdAt: found.createdAt }
      })
    },
    subscribeProgress(request, publish) {
      adopt(request)
      stopProgress()
      if (current !== 'progressEvents' || !progressStarted) return () => undefined
      progressEvent(identity, publish)
      return stopProgress
    },
    stopProgress
  }
}
