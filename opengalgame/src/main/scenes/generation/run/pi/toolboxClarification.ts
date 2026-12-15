import type { AgentTool } from '@earendil-works/pi-agent-core'
import type { SceneGenerationQuestion } from '@shared/sceneGenerationView'
import { AppException } from '@common/errors/AppException'
import { throwIfStopped } from '@main/ai/execution/executionErrors'
import { ErrorCodes } from '@common/errors/ErrorCodes'
import { sceneClarificationQuestionsSchema } from '../agentTypes'
import { readParams, runTool } from './toolboxReads'
export interface ClarificationToolState {
  readonly signal: AbortSignal
  readonly toolTimeoutMs: number | undefined
  readonly allowClarification: boolean
  hasWritten(): boolean
  questions(): readonly SceneGenerationQuestion[] | undefined
  setQuestions(questions: readonly SceneGenerationQuestion[]): void
}

/**
 * 写前只读追问：只接收题面，不接收题号或候选身份。
 * 应用按顺序分配稳定题/选项 ID；同一轮只能提问一次，且写入后不再允许。
 */
export function createClarificationTool(state: ClarificationToolState): AgentTool {
  return {
    name: 'requestClarification',
    label: 'requestClarification',
    description:
      '在尚无候选的首次生成前，就影响整篇走向、两难且无法从已确认输入推导的创作方向提问。写 1 到 4 题，每题恰好三个选项；只问围绕本场景创作的问题，简单取舍自行权衡，不要重复已确认的事实。只读，不写文件；本轮只能提问一次，提问后立即结束，与 writeCandidate 互斥。',
    parameters: {
      type: 'object',
      properties: {
        questions: {
          type: 'array',
          description: '按顺序排列的 1 到 4 个创作问题',
          minItems: 1,
          maxItems: 4,
          items: {
            type: 'object',
            properties: {
              prompt: { type: 'string', description: '问题题干，最多 500 字' },
              detail: { type: 'string', description: '补充说明，最多 2000 字' },
              options: {
                type: 'array',
                description: '恰好三个可选项',
                minItems: 3,
                maxItems: 3,
                items: {
                  type: 'object',
                  properties: {
                    label: { type: 'string', description: '选项标题，最多 200 字' },
                    description: { type: 'string', description: '选项说明，最多 2000 字' }
                  },
                  required: ['label', 'description'],
                  additionalProperties: false
                }
              }
            },
            required: ['prompt', 'options'],
            additionalProperties: false
          }
        }
      },
      required: ['questions'],
      additionalProperties: false
    },
    execute: async (_toolCallId, params, signal) =>
      runTool(state.signal, state.toolTimeoutMs, signal, async (bounded) => {
        throwIfStopped(state.signal)
        throwIfStopped(bounded)
        if (!state.allowClarification)
          throw new AppException({ code: ErrorCodes.forbidden, msg: '当前轮次不允许创作提问' })
        if (state.hasWritten())
          throw new AppException({
            code: ErrorCodes.operationConflict,
            msg: '本轮已经写入候选，不能再提问'
          })
        if (state.questions() !== undefined)
          throw new AppException({
            code: ErrorCodes.operationConflict,
            msg: '本轮已经提出过一组创作问题'
          })
        const parsed = sceneClarificationQuestionsSchema.safeParse(readParams(params).questions)
        if (!parsed.success)
          throw new AppException({
            code: ErrorCodes.invalidRequest,
            msg: '创作提问必须为 1 到 4 题，每题恰好三个选项，且题干、标题与说明不能为空'
          })
        const questions: SceneGenerationQuestion[] = parsed.data.map(
          (question, questionIndex) => ({
            questionId: `q${questionIndex + 1}`,
            prompt: question.prompt,
            ...(question.detail ? { detail: question.detail } : {}),
            options: question.options.map((option, optionIndex) => ({
              id: `q${questionIndex + 1}o${optionIndex + 1}`,
              label: option.label,
              description: option.description
            }))
          })
        )
        state.setQuestions(questions)
        const result = { questions }
        return {
          content: [
            {
              type: 'text' as const,
              text: `已记录 ${questions.length} 个创作问题，等待作者回答。`
            }
          ],
          details: result,
          terminate: true
        }
      })
  }
}
