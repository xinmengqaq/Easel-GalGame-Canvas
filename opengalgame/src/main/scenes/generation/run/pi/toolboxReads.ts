import { lstat, readFile } from 'node:fs/promises'
import { AppException } from '@common/errors/AppException'
import { ErrorCodes } from '@common/errors/ErrorCodes'
import { scheduleLongTimeout } from '@main/runtime/longTimeout'
import { AttemptTimedOut, throwIfStopped } from '@main/ai/execution/executionErrors'
import { type TextRange } from '@main/ai/tools/textRange'
import { resolveContained } from '@infrastructure/git/containedPath'
import { digestBytes } from '@main/git/gitContent'
import type { SceneGenerationInputs } from '@shared/sceneGenerationRequest'
import { authorizedInputReadPath } from '../context'
import type { SceneDraftFacts, SceneReadAuthority } from './toolbox'
/**
 * 从本次不可变输入快照建立读取授权。
 * 物理白名单只含入口、授权素材与产品元信息，不遍历工作区；旧候选遗留文件天然不可见。
 * @throws {AppException} 授权路径越出候选根或不是普通文件。
 */
export async function createSceneReadAuthority(input: {
  readonly workspaceRoot: string
  readonly entryPath: string
  readonly inputSnapshot: Pick<SceneGenerationInputs, 'assets' | 'documents' | 'prompts'>
}): Promise<SceneReadAuthority> {
  const candidates = new Set<string>([
    input.entryPath,
    ...(input.inputSnapshot.assets ?? []).map((asset) => asset.relativePath),
    'game/config.txt',
    '.opengalgame/scene-locks.json'
  ])
  const files = new Set<string>()
  for (const path of candidates) {
    if (await isAuthorizedRegularFile(input.workspaceRoot, path)) files.add(path)
  }
  const inputs = new Map<string, string>()
  for (const document of input.inputSnapshot.documents ?? [])
    inputs.set(authorizedInputReadPath('documents', document.id), document.body)
  for (const prompt of input.inputSnapshot.prompts ?? [])
    inputs.set(authorizedInputReadPath('prompts', prompt.id), prompt.body)
  return { files, inputs }
}

/**
 * 读取当前候选草稿的权威事实。入口不存在时返回 absent。
 * @throws {AppException} 路径越界、链接或不是普通文件。
 */
export async function readSceneDraft(
  workspaceRoot: string,
  entryPath: string,
  signal?: AbortSignal
): Promise<SceneDraftFacts> {
  throwIfStopped(signal)
  const absolute = await resolveContained(workspaceRoot, entryPath)
  try {
    const stats = await lstat(absolute)
    if (stats.isSymbolicLink() || !stats.isFile())
      throw new AppException({ code: ErrorCodes.forbidden, msg: '路径超出允许范围' })
    const bytes = await readFile(absolute)
    return {
      path: entryPath,
      exists: true,
      bytes: bytes.byteLength,
      revision: digestBytes(bytes)
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return { path: entryPath, exists: false, revision: 'absent' }
    }
    throw error
  }
}

/**
 * 在本次运行信号与工具调用信号之上叠加单次工具期限。
 * 期限只中止该次工具调用，不冒充用户取消；完成或失败后清理计时器。
 */
export async function runTool<T>(
  runSignal: AbortSignal,
  timeoutMs: number | undefined,
  toolSignal: AbortSignal | undefined,
  task: (bounded: AbortSignal) => Promise<T>
): Promise<T> {
  const combined = toolSignal ? AbortSignal.any([runSignal, toolSignal]) : runSignal
  if (timeoutMs === undefined) return task(combined)
  const deadline = new AbortController()
  const cancelDeadline = scheduleLongTimeout(timeoutMs, () => deadline.abort(new AttemptTimedOut()))
  try {
    return await task(AbortSignal.any([combined, deadline.signal]))
  } finally {
    cancelDeadline()
  }
}

/**
 * 确认目标路径是候选根内的普通文件，不跟随候选外的链接。
 * @returns 已解析的绝对路径。
 * @throws {AppException} 路径越界或不是普通文件。
 */
export async function requireRegularFile(
  workspaceRoot: string,
  relativePath: string
): Promise<string> {
  const absolute = await resolveContained(workspaceRoot, relativePath)
  const stats = await lstat(absolute).catch((error: unknown) => {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT')
      throw new AppException({ code: ErrorCodes.invalidRequest, msg: '候选文件不存在' })
    throw error
  })
  if (stats.isSymbolicLink() || !stats.isFile())
    throw new AppException({ code: ErrorCodes.forbidden, msg: '路径超出允许范围' })
  return absolute
}

/**
 * 从读取授权派生一层目录视图，不访问文件系统。
 * 旧候选遗留文件不在授权集合中，因此既不可列出也无法借目录名探测。
 * @throws {AppException} 该路径没有任何本次授权条目。
 */
export function listAuthorizedEntries(
  authority: SceneReadAuthority,
  directory: string
): readonly { readonly name: string; readonly kind: 'file' | 'directory' }[] {
  const normalized = directory.replace(/\/+$/, '')
  const prefix = normalized === '' ? '' : `${normalized}/`
  const files = new Set<string>()
  const dirs = new Set<string>()
  for (const path of [...authority.files, ...authority.inputs.keys()]) {
    if (!path.startsWith(prefix)) continue
    const rest = path.slice(prefix.length)
    if (rest === '') continue
    const separator = rest.indexOf('/')
    if (separator === -1) files.add(rest)
    else dirs.add(rest.slice(0, separator))
  }
  if (files.size === 0 && dirs.size === 0)
    throw new AppException({
      code: ErrorCodes.invalidRequest,
      msg: '目录不存在或不在本次授权范围'
    })
  return [
    ...[...dirs]
      .sort((left, right) => left.localeCompare(right))
      .map((name) => ({
        name,
        kind: 'directory' as const
      })),
    ...[...files]
      .sort((left, right) => left.localeCompare(right))
      .map((name) => ({
        name,
        kind: 'file' as const
      }))
  ]
}

/**
 * 在不可变输入快照的正文上按码位分段读取，不物化物理文件。
 * 返回与文件读取相同的范围事实，便于模型沿用同一分段策略。
 */
export function readMemoryTextRange(text: string, start: number, maxChars: number): TextRange {
  const characters = [...text]
  const end = Math.min(characters.length, start + maxChars)
  return {
    content: characters.slice(start, end).join(''),
    version: `memory:${digestBytes(Buffer.from(text))}`,
    start,
    end,
    charLength: characters.length,
    complete: end >= characters.length,
    truncated: end < characters.length
  }
}

/**
 * @returns 授权路径是否为候选根内的普通文件；不存在时返回 false。
 * @throws {AppException} 路径越界或不是普通文件。
 */
export async function isAuthorizedRegularFile(
  workspaceRoot: string,
  relativePath: string
): Promise<boolean> {
  const absolute = await resolveContained(workspaceRoot, relativePath)
  try {
    const stats = await lstat(absolute)
    if (stats.isSymbolicLink() || !stats.isFile())
      throw new AppException({ code: ErrorCodes.forbidden, msg: '路径超出允许范围' })
    return true
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false
    throw error
  }
}

/**
 * 按码位上限截断目录列表，仍返回有效 JSON 和明确的 truncated 标记。
 * 目录项本身通常远小于上限；保留至少一项避免空列表被误读为目录为空。
 */
export function limitDirectoryListing(
  path: string,
  entries: readonly { readonly name: string; readonly kind: 'file' | 'directory' }[],
  limit: number
): {
  path: string
  entries: readonly { readonly name: string; readonly kind: 'file' | 'directory' }[]
  truncated?: true
} {
  const kept: { name: string; kind: 'file' | 'directory' }[] = []
  for (const entry of entries) {
    const next = [...kept, entry]
    if (kept.length > 0 && [...JSON.stringify({ path, entries: next })].length > limit) break
    kept.push(entry)
  }
  return {
    path,
    entries: kept,
    ...(kept.length < entries.length ? { truncated: true as const } : {})
  }
}

export function readParams(params: unknown): Record<string, unknown> {
  if (!params || typeof params !== 'object' || Array.isArray(params))
    throw new AppException({ code: ErrorCodes.invalidRequest, msg: '工具参数格式不正确' })
  return params as Record<string, unknown>
}

export function requiredString(params: unknown, key: string): string {
  const value = readParams(params)[key]
  if (typeof value !== 'string' || value.length === 0)
    throw new AppException({ code: ErrorCodes.invalidRequest, msg: `工具参数 ${key} 不能为空` })
  return value
}

/** 完整脚本允许空字符串作为一次显式写入；校验会拒绝空入口内容。 */
export function requiredText(params: unknown, key: string): string {
  const value = readParams(params)[key]
  if (typeof value !== 'string')
    throw new AppException({ code: ErrorCodes.invalidRequest, msg: `工具参数 ${key} 必须是文本` })
  return value
}

export function optionalString(params: unknown, key: string): string | undefined {
  const value = readParams(params)[key]
  if (value === undefined) return undefined
  if (typeof value !== 'string')
    throw new AppException({ code: ErrorCodes.invalidRequest, msg: `工具参数 ${key} 必须是文本` })
  return value
}

export function optionalNonNegativeInteger(params: unknown, key: string): number | undefined {
  const value = readParams(params)[key]
  if (value === undefined) return undefined
  if (!Number.isSafeInteger(value) || (value as number) < 0)
    throw new AppException({
      code: ErrorCodes.invalidRequest,
      msg: `工具参数 ${key} 必须是非负整数`
    })
  return value as number
}

export function optionalPositiveInteger(params: unknown, key: string): number | undefined {
  const value = readParams(params)[key]
  if (value === undefined) return undefined
  if (!Number.isSafeInteger(value) || (value as number) <= 0)
    throw new AppException({ code: ErrorCodes.invalidRequest, msg: `工具参数 ${key} 必须是正整数` })
  return value as number
}
