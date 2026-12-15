import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, rm, writeFile, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, vi } from 'vitest'
import { streamingFetch } from '../integration/ai/streamingFetch'
import { createSceneGeneration } from './sceneGenerationEntry'
import { ManageProjectVersioning } from '@main/project-versioning/ManageProjectVersioning'
import { createProjectVersioningGateways } from '@infrastructure/project-versioning/createProjectVersioningGateways'
import type { GenerateScene } from '@shared/sceneGenerationRequest'
import type { AgentExecutionOverride } from '@infrastructure/ai/agentExecutionConfig'
import { sourceDescriptorPath } from '@infrastructure/project-files/projectFilePaths'
import { arrangementPath } from '@infrastructure/scene-canvas/sceneCanvasPaths'
import { writeProjectRegistrations } from '@infrastructure/projects/projectRegistrations'

const opengalgameRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const roots: string[] = []
afterEach(async () => {
  vi.restoreAllMocks()
  await Promise.all(
    roots.splice(0).map((root) =>
      rm(root, {
        recursive: true,
        force: true,
        maxRetries: 5,
        retryDelay: 100
      })
    )
  )
})

export const request: GenerateScene = {
  projectId: 'project-test',
  sceneId: 'scene-test',
  operationId: 'operation-test',
  inputs: { canvasId: 'canvas-1', confirmedControls: [] },
  policy: {
    maxCorrections: 2
  }
}
export const validScript =
  'changeBg:station.svg;\n林:末班车快到了，我们明天见。;\nsay:车站的灯亮了。 -clear;\nend;'

export type GenerationFixture = {
  app: Awaited<ReturnType<typeof createSceneGeneration>>
  config: Parameters<typeof createSceneGeneration>[0]
  root: string
  projectRoot: string
  git: (...args: string[]) => string
  jobs: Array<() => Promise<void>>
  bodies: Array<{
    messages: Array<{ role: string; content?: string }>
    tools: Array<{ function: { name: string } }>
    response_format?: { type?: string }
  }>
  progress: Array<{ phase: string; candidateSnapshotId?: string }>
  writes: () => number
  run: () => Promise<void>
}

export async function generationFixture(
  options: {
    repair?: boolean
    review?: boolean
    keep?: string
    skipWrite?: boolean
    neverRepair?: boolean
    unresolved?: boolean
    pauseUntilAbort?: boolean
    tradeoffs?: readonly string[]
    extraAssets?: readonly {
      assetId: string
      name: string
      relativePath: string
      svg: string
    }[]
    scriptForWrite?: (writes: number) => string
    repeatReadBeforeWrite?: number
    neverWrite?: boolean
    postWriteResponses?: number
    invalidStructuredRetries?: number
    questionsForWrite?: (writes: number) => ReadonlyArray<{
      prompt: string
      detail?: string
      options: readonly { label: string; description: string }[]
    }>
    clarifyForWrite?: (writes: number) =>
      | ReadonlyArray<{
          prompt: string
          detail?: string
          options: readonly { label: string; description: string }[]
        }>
      | undefined
    blockForWrite?: (writes: number) => string | undefined
    action?: 'submit_scene_result' | 'report_blocked' | 'request_clarification'
    authStatusCode?: 401 | 403
    /** 内部执行预算覆盖；模拟装配层给出的运行限额，不进入请求。 */
    execution?: AgentExecutionOverride
  } = {}
): Promise<GenerationFixture> {
  const root = options.keep ?? (await mkdtemp(join(tmpdir(), 'webgal-generation-')))
  if (!options.keep) roots.push(root)
  const projectRoot = join(root, 'project')
  if (options.keep) {
    try {
      await stat(join(projectRoot, 'game/scene/start.txt'))
      throw new Error('验收目录已有作品，请使用新的输出目录')
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    }
  }
  await mkdir(join(projectRoot, 'game/scene'), { recursive: true })
  await mkdir(join(projectRoot, 'game/background'), { recursive: true })
  await mkdir(join(projectRoot, '.opengalgame'), { recursive: true })
  await writeFile(join(projectRoot, 'game/scene/start.txt'), 'say:原稿;')
  const stationSvg =
    '<svg xmlns="http://www.w3.org/2000/svg" width="800" height="600"><rect width="800" height="600" fill="#304658"/></svg>'
  await writeFile(join(projectRoot, 'game/background/station.svg'), stationSvg)
  await mkdir(join(projectRoot, 'assets/background'), { recursive: true })
  await writeFile(join(projectRoot, 'assets/background/station.svg'), stationSvg)
  for (const asset of options.extraAssets ?? [])
    await writeFile(join(projectRoot, asset.relativePath), asset.svg)
  await writeFile(
    join(projectRoot, '.opengalgame/manifest.json'),
    JSON.stringify({ projectId: request.projectId }) + '\n'
  )
  await writeGenerationSource(projectRoot, {
    sourceId: 'existing-station',
    name: '车站',
    mediaPath: 'assets/background/station.svg'
  })
  await writeGenerationArrangement(projectRoot, {
    canvasId: 'canvas-1',
    cards: [
      imageCard('station', 'existing-station', '车站', '傍晚的车站'),
      promptCard('story', '写一个学生在车站道别的单场景，使用已有背景。')
    ]
  })
  for (const asset of options.extraAssets ?? []) {
    await writeGenerationSource(projectRoot, {
      sourceId: `existing-${asset.assetId}`,
      name: asset.name,
      mediaPath: `assets/background/${asset.assetId}.svg`
    })
    await writeGenerationArrangement(projectRoot, {
      canvasId: `canvas-${asset.assetId}`,
      cards: [
        imageCard(asset.assetId, `existing-${asset.assetId}`, asset.name, asset.name),
        promptCard('story', '写一个学生在车站道别的单场景，使用已有背景。')
      ]
    })
  }
  await writeFile(
    join(projectRoot, '.opengalgame/scene-locks.json'),
    JSON.stringify({
      scenes: [{ sceneId: 'scene-test', lockState: 'unlocked' }]
    })
  )
  await writeFile(
    join(projectRoot, 'game/config.txt'),
    'Game_name:场景生成验收;\nGame_key:scene-acceptance;\nTitle_img:station.svg;\nLanguage:zhCn;\n'
  )
  await mkdir(join(projectRoot, 'game/animation'), { recursive: true })
  await mkdir(join(projectRoot, 'game/template'), { recursive: true })
  await writeFile(join(projectRoot, 'game/animation/animationTable.json'), '[]')
  await writeFile(join(projectRoot, 'game/template/template.json'), '{}')
  await writeFile(join(projectRoot, 'game/userStyleSheet.css'), '')
  const git = (...args: string[]): string =>
    execFileSync('git', ['-C', projectRoot, ...args], {
      encoding: 'utf8'
    }).trim()
  git('init', '-q')
  git('add', '.')
  git(
    '-c',
    'user.name=Acceptance',
    '-c',
    'user.email=acceptance@example.test',
    'commit',
    '-qm',
    '验收基线'
  )
  await writeProjectRegistrations(join(root, 'state'), [
    {
      id: request.projectId,
      directory: projectRoot,
      operationId: 'op-register'
    }
  ])
  const bodies: Array<{
    messages: Array<{
      role: string
      content?: string
      tool_calls?: Array<{ function: { name: string } }>
    }>
    tools: Array<{ function: { name: string } }>
    response_format?: { type?: string }
  }> = []
  let writes = 0
  let repeatedReads = 0
  const turn = 0
  const fetcher: typeof fetch = streamingFetch(async (_url, init) => {
    if (options.pauseUntilAbort) {
      await new Promise<never>((_resolve, reject) => {
        const signal = init?.signal
        if (!signal) {
          reject(new Error('missing abort signal'))
          return
        }
        if (signal.aborted) reject(signal.reason)
        else
          signal.addEventListener('abort', () => reject(signal.reason), {
            once: true
          })
      })
    }
    const body = JSON.parse(String(init?.body))
    bodies.push(body)
    if (options.authStatusCode)
      return Response.json(
        { error: { message: 'unauthorized' } },
        { status: options.authStatusCode }
      )
    if (String(init?.body).includes('Context Extraction Assistant'))
      return Response.json({
        id: 'summary-test',
        object: 'chat.completion',
        created: 1,
        model: 'test',
        choices: [
          {
            index: 0,
            message: { role: 'assistant', content: '保留车站道别创作摘要。' },
            finish_reason: 'stop'
          }
        ],
        usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 }
      })
    const last = body.messages.at(-1)
    const lastAssistantName = body.messages
      .filter((message: { role: string }) => message.role === 'assistant')
      .at(-1)?.tool_calls?.[0]?.function?.name
    const entryRead = {
      path: 'game/scene/start.txt',
      start: 0,
      maxChars: 5000
    }
    const entryWrite = (): { name: string; arguments: unknown } => {
      writes++
      return {
        name: 'writeCandidate',
        arguments: {
          path: 'game/scene/start.txt',
          expectedRevision: expectedRevisionOf(body.messages),
          content: options.scriptForWrite
            ? options.scriptForWrite(writes)
            : options.neverRepair || (options.repair && writes === 1)
              ? validScript.replace('station.svg', 'missing.svg')
              : validScript
        }
      }
    }
    let call: { name: string; arguments: unknown } | undefined
    const preWriteTurn = last?.role === 'user' && writes === 0
    const clarify = preWriteTurn ? options.clarifyForWrite?.(writes) : undefined
    const blockReason = preWriteTurn ? options.blockForWrite?.(writes) : undefined
    if (clarify !== undefined || blockReason !== undefined) {
      // 第二阶段没有结构化提交；无写入直接结束，由宿主按失败或需修正报告。
    } else if (last?.role === 'user') {
      if (options.neverWrite || (options.repeatReadBeforeWrite ?? 0) > 0)
        call = { name: 'readTextRange', arguments: entryRead }
      else if (!options.skipWrite) call = entryWrite()
    } else if (last?.role === 'tool') {
      if (
        lastAssistantName === 'readTextRange' &&
        (options.neverWrite || repeatedReads < (options.repeatReadBeforeWrite ?? 0))
      ) {
        repeatedReads++
        call = { name: 'readTextRange', arguments: entryRead }
      } else if (
        lastAssistantName === 'readTextRange' &&
        (options.repeatReadBeforeWrite ?? 0) > 0
      ) {
        call = entryWrite()
      }
    }
    return Response.json({
      object: 'chat.completion',
      created: 1,
      model: 'test',
      choices: [
        {
          index: 0,
          message: {
            role: 'assistant',
            content: call ? null : '已结束本轮。',
            ...(call
              ? {
                  tool_calls: [
                    {
                      id: 'call-' + turn,
                      type: 'function',
                      function: {
                        name: call.name,
                        arguments: JSON.stringify(call.arguments)
                      }
                    }
                  ]
                }
              : {})
          },
          finish_reason: call ? 'tool_calls' : 'stop'
        }
      ],
      usage: { prompt_tokens: 100, completion_tokens: 50, total_tokens: 150 }
    })
  })
  const jobs: Array<() => Promise<void>> = []
  const progress: Array<{ phase: string; candidateSnapshotId?: string }> = []
  const config = {
    userStateRoot: join(root, 'state'),
    promptRoot: resolve(opengalgameRoot, 'resources/ai/prompts'),
    registrations: [
      {
        source: {
          projectId: request.projectId,
          sceneId: request.sceneId,
          projectRoot,
          sceneDirectory: 'game/scene',
          entryFile: 'start.txt'
        }
      }
    ],
    loadSettings: async () => ({
      providerId: 'openai-compatible' as const,
      baseUrl: 'https://test.example/v1',
      model: 'test',
      apiKey: 'test-secret',
      contextWindow: 200000,
      maxOutputTokens: 16000
    }),
    fetcher,
    execution: {
      modelAttemptLimit: 24,
      toolCallLimit: 32,
      activeLimitMs: 60000,
      ...(options.execution ?? {})
    },
    dispatch: (job: () => Promise<void>) => {
      jobs.push(job)
    },
    publishProgress: (event: { phase: string }) => {
      progress.push(event)
    },
    versioning: new ManageProjectVersioning({
      ...createProjectVersioningGateways(join(root, 'state')),
      nextId: () => randomUUID()
    })
  }
  const app = await createSceneGeneration(config)
  return {
    app,
    config,
    root,
    projectRoot,
    git,
    jobs,
    bodies,
    progress,
    writes: () => writes,
    run: async () => {
      const job = jobs.shift()
      if (!job) throw new Error('缺少任务')
      await job()
    }
  }
}

/**
 * 从当前 Pi 运行的 facts 用户消息读取 draft.revision，模拟模型按事实写入。
 * 事实缺失时返回 absent，让工具以摘要不匹配拒绝，暴露测试装配问题。
 */
function expectedRevisionOf(messages: Array<{ role: string; content?: string | unknown }>): string {
  const facts = messages
    .filter((message) => message.role === 'user')
    .map((message) => contentText(message.content))
    .at(-1)
  const matched = facts?.match(/"revision"\s*:\s*"([^"]+)"/)
  return matched?.[1] ?? 'absent'
}

/** OpenAI-compatible 请求可能把文本包成内容块；只拼接文本块，不解释其他类型。 */
function contentText(content: unknown): string {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content
    .flatMap((block) =>
      block && typeof block === 'object' && 'text' in block && typeof block.text === 'string'
        ? [block.text]
        : []
    )
    .join('')
}

type FixtureImageCard = {
  kind: 'image'
  cardId: string
  sourceId: string
  role: 'background'
  title: string
  summary: string
  usage: { targetIds: string[] }
  layout: { x: number; y: number; width: number; height: number }
}

type FixturePromptCard = {
  kind: 'prompt'
  cardId: string
  title: string
  summary: string
  body: string
  usage: { targetIds: string[] }
  layout: { x: number; y: number; width: number; height: number }
}

function imageCard(
  cardId: string,
  sourceId: string,
  title: string,
  summary: string
): FixtureImageCard {
  return {
    kind: 'image',
    cardId,
    sourceId,
    role: 'background',
    title,
    summary,
    usage: { targetIds: [] },
    layout: { x: 0, y: 0, width: 320, height: 180 }
  }
}

function promptCard(cardId: string, body: string): FixturePromptCard {
  return {
    kind: 'prompt',
    cardId,
    title: '道别',
    summary: '',
    body,
    usage: { targetIds: [] },
    layout: { x: 40, y: 40, width: 300, height: 200 }
  }
}

async function writeGenerationArrangement(
  projectRoot: string,
  input: {
    canvasId: string
    cards: Array<ReturnType<typeof imageCard> | ReturnType<typeof promptCard>>
  }
): Promise<void> {
  await writeProjectJson(projectRoot, arrangementPath(request.sceneId, input.canvasId), {
    formatVersion: 3,
    projectId: request.projectId,
    sceneId: request.sceneId,
    canvasId: input.canvasId,
    viewport: { x: 0, y: 0, zoom: 1 },
    cards: input.cards,
    relations: []
  })
}

async function writeGenerationSource(
  projectRoot: string,
  input: { sourceId: string; name: string; mediaPath: string }
): Promise<void> {
  await writeProjectJson(projectRoot, sourceDescriptorPath(input.sourceId), {
    formatVersion: 1,
    projectId: request.projectId,
    sourceId: input.sourceId,
    content: {
      kind: 'asset',
      name: input.name,
      fileType: 'image',
      description: input.name,
      fileId: `file-${input.sourceId}`,
      mediaPath: input.mediaPath
    }
  })
}

async function writeProjectJson(
  projectRoot: string,
  relativePath: string,
  value: unknown
): Promise<void> {
  const absolute = join(projectRoot, ...relativePath.split('/'))
  await mkdir(dirname(absolute), { recursive: true })
  await writeFile(absolute, JSON.stringify(value) + '\n')
}
