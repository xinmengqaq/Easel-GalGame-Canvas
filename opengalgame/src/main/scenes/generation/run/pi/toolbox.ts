import { readFile } from 'node:fs/promises'
import type { AgentTool } from '@earendil-works/pi-agent-core'
import type { SceneGenerationQuestion } from '@shared/sceneGenerationView'
import { AppException } from '@common/errors/AppException'
import { ErrorCodes } from '@common/errors/ErrorCodes'
import { throwIfStopped } from '@main/ai/execution/executionErrors'
import type { ExecutionBudget } from '@main/ai/execution/ExecutionBudget'
import { noteCandidateRead } from '@main/ai/execution/ReadLedger'
import { recordWrittenFile } from '@main/ai/execution/writtenFileLedger'
import { readTextRange } from '@main/ai/tools/textRange'
import { writeVerifiedBytes } from '@main/ai/tools/verifiedFileWrite'
import { resolveContained } from '@infrastructure/git/containedPath'
import { digestBytes } from '@main/git/gitContent'
import { withFileTurn } from '@main/storage/fileTurn'
import { createClarificationTool } from './toolboxClarification'
import {
  limitDirectoryListing,
  listAuthorizedEntries,
  optionalNonNegativeInteger,
  optionalPositiveInteger,
  optionalString,
  readMemoryTextRange,
  readSceneDraft,
  requireRegularFile,
  requiredString,
  requiredText,
  runTool
} from './toolboxReads'
/** 读取工具的默认与上限码位数；只限制单次工具结果，不限制创作长度。 */
const DEFAULT_READ_CHARS = 4000
const MAX_READ_CHARS = 8000

/** 当前候选草稿的权威摘要；写入必须与之匹配。 */
export interface SceneDraftFacts {
  readonly path: string
  readonly exists: boolean
  readonly bytes?: number
  readonly revision: string
}

/** 一次成功写入的宿主事实。 */
export interface SceneWriteFact {
  readonly path: string
  readonly bytes: number
  readonly digest: string
}

/** 一次运行共享的读取授权：物理文件白名单与不可变输入快照提供的虚拟正文。 */
export interface SceneReadAuthority {
  /** 候选工作区内允许读取的物理相对路径。 */
  readonly files: ReadonlySet<string>
  /** 当前输入快照的 readPath → 正文；不在磁盘物化。 */
  readonly inputs: ReadonlyMap<string, string>
}

export interface SceneCandidateToolboxOptions {
  /** 候选工作区根目录；工具只能解析到该目录内。 */
  readonly workspaceRoot: string
  /** 唯一允许写入的候选入口相对路径。 */
  readonly entryPath: string
  /** 本次运行的读取授权；list 与 read 共用同一权威，不遍历工作区。 */
  readonly authority: SceneReadAuthority
  readonly budget: ExecutionBudget
  /** 本次 Pi 运行的取消信号。 */
  readonly signal: AbortSignal
  /** 单次工具期限；到期中止该次工具调用，不冒充用户取消。 */
  readonly toolTimeoutMs?: number
  /** 单次工具结果码位上限；超出的列表或读取被显式截断。 */
  readonly toolResultCharLimit: number
  /**
   * 本轮是否允许在写入前提出一组创作问题。
   * 工作流只在尚无候选、非修复轮且本操作未回答过题组时打开；工具仍自行核对写入互斥。
   */
  readonly allowClarification?: boolean
  /**
   * 真实写入边界前的持久意图。只在路径、修订核对通过且即将写盘时调用；
   * 未发生的写入不会留下 started 记录。
   */
  readonly beforeWrite?: () => Promise<void>
  /**
   * 本代次写入资格。暂停先撤销旧执行资格，迟到的工具调用必须在落盘前被拒绝。
   */
  readonly writeAuthority?: { assertActive(): void }
}

/**
 * 绑定一次运行的工具集：列出授权目录、按范围读取、唯一候选写工具。
 * 工具不保存应用状态，也不发布候选修订；写入成功只返回实际字节数与摘要。
 */
export class SceneCandidateToolbox {
  private readonly workspaceRoot: string
  private readonly entryPath: string
  private readonly authority: SceneReadAuthority
  private readonly budget: ExecutionBudget
  private readonly signal: AbortSignal
  private readonly toolTimeoutMs: number | undefined
  private readonly toolResultCharLimit: number
  private readonly allowClarification: boolean
  private readonly beforeWrite: (() => Promise<void>) | undefined
  private readonly writeAuthority: { assertActive(): void } | undefined
  private readonly writes: SceneWriteFact[] = []
  private readonly attempts: SceneWriteFact[] = []
  private askedQuestions: readonly SceneGenerationQuestion[] | undefined
  private blockedReason: string | undefined

  readonly tools: readonly AgentTool[]

  /**
   * @param options - 已由宿主绑定到本次执行的工作区、目标和取消信号。
   * @throws {AppException} 入口或授权路径不在候选根内。
   */
  constructor(options: SceneCandidateToolboxOptions) {
    this.workspaceRoot = options.workspaceRoot
    this.entryPath = options.entryPath
    this.authority = options.authority
    this.budget = options.budget
    this.signal = options.signal
    this.toolTimeoutMs = options.toolTimeoutMs
    this.toolResultCharLimit = options.toolResultCharLimit
    this.allowClarification = options.allowClarification === true
    this.beforeWrite = options.beforeWrite
    this.writeAuthority = options.writeAuthority
    this.tools = [
      this.listDirectoryTool(),
      this.readTextRangeTool(),
      this.writeCandidateTool(),
      this.reportBlockedTool(),
      // 只在本轮允许写前追问时提供；否则模型看不到一个必然被拒绝的工具。
      ...(this.allowClarification
        ? [
            createClarificationTool({
              signal: this.signal,
              toolTimeoutMs: this.toolTimeoutMs,
              hasWritten: () => this.hasWritten,
              questions: () => this.askedQuestions,
              setQuestions: (questions) => {
                this.askedQuestions = questions
              },
              allowClarification: this.allowClarification
            })
          ]
        : [])
    ]
  }

  /** 本次运行成功的写入事实，按发生顺序。 */
  get writtenFiles(): readonly SceneWriteFact[] {
    return [...this.writes]
  }

  /** 至少成功写入过一次候选。 */
  get hasWritten(): boolean {
    return this.writes.length > 0
  }

  /** 最后一次成功写入的事实。 */
  get lastWrite(): SceneWriteFact | undefined {
    return this.writes.at(-1)
  }

  /** 已进入写盘边界但未成功返回的写入意图；失败时按磁盘事实核对是否已落盘。 */
  get writeAttempts(): readonly SceneWriteFact[] {
    return [...this.attempts]
  }

  /** 本轮已提出的一组创作问题；没有提问时为 undefined。 */
  get clarificationQuestions(): readonly SceneGenerationQuestion[] | undefined {
    return this.askedQuestions
  }

  /** 本轮已经提出过一组问题；与写入互斥。 */
  get hasAsked(): boolean {
    return this.askedQuestions !== undefined
  }

  /** 本轮模型明确报告的阻塞原因；没有报告时为 undefined。 */
  get blocked(): string | undefined {
    return this.blockedReason
  }

  private listDirectoryTool(): AgentTool {
    return {
      name: 'listDirectory',
      label: 'listDirectory',
      description:
        '列出本次授权清单内某个相对目录的直接子项。路径省略或为空时列出候选根；未授权或旧候选遗留路径不会出现。只读，不扩大授权。',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string', description: '候选根内的相对目录，省略表示根目录' }
        },
        additionalProperties: false
      },
      execute: async (_toolCallId, params, signal) =>
        runTool(this.signal, this.toolTimeoutMs, signal, async (bounded) => {
          throwIfStopped(this.signal)
          throwIfStopped(bounded)
          const path = optionalString(params, 'path') ?? ''
          const listing = limitDirectoryListing(
            path,
            listAuthorizedEntries(this.authority, path),
            this.toolResultCharLimit
          )
          return {
            content: [{ type: 'text', text: JSON.stringify(listing) }],
            details: listing
          }
        })
    }
  }

  private readTextRangeTool(): AgentTool {
    return {
      name: 'readTextRange',
      label: 'readTextRange',
      description:
        '按起始码位和最大字符数读取本次获准的候选文本。同一路径与范围内容未变时只返回版本和 unchanged，不重复返回正文。',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string', description: '本次获准读取的候选根内相对路径' },
          start: { type: 'number', description: '起始码位，从 0 开始；省略为 0' },
          maxChars: {
            type: 'number',
            description: `最多返回的码位数，省略为 ${DEFAULT_READ_CHARS}，单次最多 ${Math.min(MAX_READ_CHARS, this.toolResultCharLimit)}`
          }
        },
        required: ['path'],
        additionalProperties: false
      },
      execute: async (_toolCallId, params, signal) =>
        runTool(this.signal, this.toolTimeoutMs, signal, async (bounded) => {
          throwIfStopped(this.signal)
          throwIfStopped(bounded)
          const path = requiredString(params, 'path')
          const memoryText = this.authority.inputs.get(path)
          if (memoryText === undefined && !this.authority.files.has(path))
            throw new AppException({ code: ErrorCodes.forbidden, msg: '路径不在本次获准读取清单' })
          const start = optionalNonNegativeInteger(params, 'start') ?? 0
          const requested = optionalPositiveInteger(params, 'maxChars') ?? DEFAULT_READ_CHARS
          const maxChars = Math.min(requested, MAX_READ_CHARS, this.toolResultCharLimit)
          const range =
            memoryText === undefined
              ? await readTextRange(
                  await requireRegularFile(this.workspaceRoot, path),
                  start,
                  maxChars,
                  bounded
                )
              : readMemoryTextRange(memoryText, start, maxChars)
          const repeat = noteCandidateRead(
            this.budget,
            { path, start: range.start, end: range.end, version: range.version },
            range.content
          )
          const result = {
            path,
            version: range.version,
            start: range.start,
            end: range.end,
            ...(range.charLength === undefined ? {} : { charLength: range.charLength }),
            complete: range.complete,
            truncated: range.truncated,
            ...(repeat === 'unchanged'
              ? { unchanged: true as const, content: '' }
              : { content: range.content })
          }
          return {
            content: [{ type: 'text', text: JSON.stringify(result) }],
            details: result
          }
        })
    }
  }

  /**
   * 明确报告无法继续：只接收进程内原因，不写文件、不冒充创作提问。
   * 报告后本轮立即结束；宿主按真实候选状态进入修正等待。
   */
  private reportBlockedTool(): AgentTool {
    return {
      name: 'reportBlocked',
      label: 'reportBlocked',
      description:
        '无法在不编造事实的情况下继续时，向宿主报告阻塞原因。只读，不写文件；报告后立即结束本轮。需要作者确认创作决定时用 requestClarification，不要用本工具代替提问。',
      parameters: {
        type: 'object',
        properties: {
          reason: { type: 'string', description: '阻塞原因，最多 500 字' }
        },
        required: ['reason'],
        additionalProperties: false
      },
      execute: async (_toolCallId, params, signal) =>
        runTool(this.signal, this.toolTimeoutMs, signal, async (bounded) => {
          throwIfStopped(this.signal)
          throwIfStopped(bounded)
          if (this.askedQuestions !== undefined)
            throw new AppException({
              code: ErrorCodes.operationConflict,
              msg: '本轮已经提出创作问题，不能再报告阻塞'
            })
          if (this.blockedReason !== undefined)
            throw new AppException({
              code: ErrorCodes.operationConflict,
              msg: '本轮已经报告过阻塞'
            })
          const reason = requiredString(params, 'reason').trim()
          if (reason.length === 0 || [...reason].length > 500)
            throw new AppException({
              code: ErrorCodes.invalidRequest,
              msg: '阻塞原因不能为空且不能超过 500 字'
            })
          this.blockedReason = reason
          return {
            content: [{ type: 'text' as const, text: '已记录本轮阻塞原因，等待作者决定。' }],
            details: { reason },
            terminate: true
          }
        })
    }
  }

  private writeCandidateTool(): AgentTool {
    return {
      name: 'writeCandidate',
      label: 'writeCandidate',
      description:
        '用完整脚本内容原子替换唯一授权候选入口。写入前必须给出与当前 draft.revision 相同的 expectedRevision；摘要不符时不写入。唯一写工具。',
      parameters: {
        type: 'object',
        properties: {
          path: {
            type: 'string',
            description: '候选入口相对路径，必须与工作流事实中的 draft.path 一致'
          },
          content: { type: 'string', description: '完整候选脚本内容' },
          expectedRevision: {
            type: 'string',
            description: '当前草稿摘要；入口不存在时使用 absent'
          }
        },
        required: ['path', 'content', 'expectedRevision'],
        additionalProperties: false
      },
      execute: async (_toolCallId, params, signal) =>
        runTool(this.signal, this.toolTimeoutMs, signal, async (bounded) => {
          throwIfStopped(this.signal)
          throwIfStopped(bounded)
          if (this.askedQuestions !== undefined)
            throw new AppException({
              code: ErrorCodes.operationConflict,
              msg: '本轮已经提出创作问题，不能再写入候选'
            })
          const path = requiredString(params, 'path')
          const content = requiredText(params, 'content')
          const expectedRevision = requiredString(params, 'expectedRevision')
          if (content.trim().length === 0)
            throw new AppException({ code: ErrorCodes.invalidRequest, msg: '候选内容不能为空' })
          if (path !== this.entryPath)
            throw new AppException({ code: ErrorCodes.forbidden, msg: '文件不在本次候选写入清单' })
          const absolute = await resolveContained(this.workspaceRoot, path)
          return withFileTurn(absolute, async () => {
            throwIfStopped(bounded)
            const current = await readSceneDraft(this.workspaceRoot, this.entryPath, bounded)
            if (current.revision !== expectedRevision)
              throw new AppException({
                code: ErrorCodes.operationConflict,
                msg: `草稿摘要不匹配，当前 revision 为 ${current.revision}`
              })
            const bytes = Buffer.from(content, 'utf8')
            const digest = digestBytes(bytes)
            const fact: SceneWriteFact = { path, bytes: bytes.byteLength, digest }
            // 已撤销资格的迟到调用不能在账本里留下 started，也不能进入写盘。
            this.writeAuthority?.assertActive()
            // 先保留写入意图：写盘抛错时宿主仍能按当前草稿核对是否已落盘。
            this.attempts.push(fact)
            await this.beforeWrite?.()
            // 持久意图写入期间可能发生暂停或新代次接管；落盘前再核对一次写资格。
            this.writeAuthority?.assertActive()
            throwIfStopped(bounded)
            await writeVerifiedBytes(absolute, bytes, bounded)
            const actual = await readFile(absolute)
            if (digestBytes(actual) !== digest)
              throw new AppException({
                code: ErrorCodes.internalError,
                msg: '候选回读摘要与写入不一致'
              })
            this.writes.push(fact)
            recordWrittenFile(this.budget, { path, version: `${bytes.byteLength}:${digest}` })
            return {
              content: [
                {
                  type: 'text' as const,
                  text: `已写入 ${path}：${bytes.byteLength} 字节，当前摘要 ${digest}`
                }
              ],
              details: fact
            }
          })
        })
    }
  }
}

export { createSceneReadAuthority, readSceneDraft } from './toolboxReads'
