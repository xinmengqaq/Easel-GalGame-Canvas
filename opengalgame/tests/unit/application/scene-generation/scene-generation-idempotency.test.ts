import { describe, expect, it } from 'vitest'

import type {
  ForkSceneGeneration,
  GenerateScene,
  SceneGenerationQuestionAnswer
} from '@shared/sceneGenerationRequest'
import {
  generationFingerprint,
  operationKey,
  replyFingerprint,
  threadKey
} from '@main/scenes/generation/policies'

const generateRequest = (): GenerateScene => ({
  projectId: 'project-1',
  sceneId: 'scene-1',
  operationId: 'operation-1',
  inputs: { canvasId: 'canvas-1', confirmedControls: [] },
  policy: { maxCorrections: 2 }
})

const forkRequest = (): ForkSceneGeneration => ({
  projectId: 'project-1',
  sceneId: 'scene-1',
  threadId: 'thread-1',
  branchId: 'branch-1',
  checkpointId: 'checkpoint-1',
  operationId: 'operation-fork',
  policy: { maxCorrections: 2 }
})

describe('场景生成幂等判定', () => {
  it('操作与线程键按工程、场景和各自标识隔离', () => {
    const scope = { projectId: 'project-1', sceneId: 'scene-1', operationId: 'operation-1' }
    expect(operationKey(scope)).toBe(operationKey({ ...scope }))
    expect(operationKey(scope)).not.toBe(operationKey({ ...scope, operationId: 'operation-2' }))
    expect(operationKey(scope)).not.toBe(operationKey({ ...scope, sceneId: 'scene-2' }))

    const thread = { projectId: 'project-1', sceneId: 'scene-1', threadId: 'thread-1' }
    expect(threadKey(thread)).toBe(threadKey({ ...thread }))
    expect(threadKey(thread)).not.toBe(threadKey({ ...thread, threadId: 'thread-2' }))
    expect(threadKey(thread)).not.toBe(threadKey({ ...thread, projectId: 'project-2' }))
  })

  it('相同语义的生成请求不因字段顺序或默认审阅值产生新指纹', () => {
    const request = generateRequest()
    const reordered: GenerateScene = {
      reviewCandidate: false,
      policy: { maxCorrections: 2 },
      inputs: { confirmedControls: [], canvasId: 'canvas-1' },
      operationId: request.operationId,
      sceneId: request.sceneId,
      projectId: request.projectId
    }
    expect(generationFingerprint(reordered)).toBe(generationFingerprint(request))
    expect(generationFingerprint({ ...request, reviewCandidate: true })).not.toBe(
      generationFingerprint(request)
    )
    expect(
      generationFingerprint({ ...request, inputs: { canvasId: 'canvas-2', confirmedControls: [] } })
    ).not.toBe(generationFingerprint(request))
    expect(generationFingerprint({ ...request, policy: { maxCorrections: 3 } })).not.toBe(
      generationFingerprint(request)
    )
  })

  it('分叉请求的检查点、输入与决定变化参与指纹，回答按题目归一', () => {
    const request = forkRequest()
    expect(generationFingerprint(request)).toBe(generationFingerprint({ ...request }))
    expect(generationFingerprint({ ...request, checkpointId: 'checkpoint-2' })).not.toBe(
      generationFingerprint(request)
    )

    const orderedAnswers: readonly SceneGenerationQuestionAnswer[] = [
      { questionId: 'q1', optionId: 'q1o1' },
      { questionId: 'q2', optionId: 'q2o2' }
    ]
    const decisionReply = { kind: 'answers' as const, answers: orderedAnswers }
    const ordered: ForkSceneGeneration = {
      ...request,
      decisionChanges: [{ interactionId: 'interaction-1', reply: decisionReply }]
    }
    const reversed: ForkSceneGeneration = {
      ...request,
      decisionChanges: [
        {
          interactionId: 'interaction-1',
          reply: { kind: 'answers', answers: [...orderedAnswers].reverse() }
        }
      ]
    }
    expect(generationFingerprint(ordered)).toBe(generationFingerprint(reversed))
    expect(
      generationFingerprint({
        ...ordered,
        decisionChanges: [{ interactionId: 'interaction-2', reply: decisionReply }]
      })
    ).not.toBe(generationFingerprint(ordered))
  })

  it('回复指纹按回答题目排序，正文与选项变化仍产生不同结果', () => {
    const first = replyFingerprint({
      kind: 'answers',
      answers: [
        { questionId: 'q1', optionId: 'q1o1', body: '补充一' },
        { questionId: 'q2', optionId: 'q2o2' }
      ]
    })
    const reordered = replyFingerprint({
      kind: 'answers',
      answers: [
        { questionId: 'q2', optionId: 'q2o2' },
        { questionId: 'q1', optionId: 'q1o1', body: '补充一' }
      ]
    })
    expect(reordered).toBe(first)
    expect(
      replyFingerprint({
        kind: 'answers',
        answers: [
          { questionId: 'q1', optionId: 'q1o3', body: '补充一' },
          { questionId: 'q2', optionId: 'q2o2' }
        ]
      })
    ).not.toBe(first)
    expect(replyFingerprint({ kind: 'revise', body: '改一处' })).not.toBe(
      replyFingerprint({ kind: 'revise', body: '改两处' })
    )
    expect(replyFingerprint({ kind: 'accept' })).not.toBe(replyFingerprint({ kind: 'discard' }))
  })
})
