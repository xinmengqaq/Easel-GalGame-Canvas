import { randomUUID } from 'node:crypto'
import type { Stats } from 'node:fs'
import { lstat, mkdir, realpath } from 'node:fs/promises'
import path from 'node:path'

import type { SceneIdentity } from '@main/scenes/SceneIdentity'
import type {
  ChooseSceneExportDirectory,
  SceneExportDestinationChoice,
  SceneExportDirectoryChoice
} from '@shared/scene-export'
import { SceneExportErrorCodes, sceneExportException } from './errors'

const SELECTION_TTL_MS = 10 * 60 * 1000
const MAX_SELECTIONS = 8

/** 与目标父目录同卷的临时组装目录前缀；发布时整体 rename。 */
export const EXPORT_STAGING_PREFIX = '.scene-export-staging-'

export type SceneLocationResolver = (scene: SceneIdentity) => Promise<{
  readonly projectRoot: string
}>

/**
 * 主进程解析出的导出目的地。
 * 绝对路径只在应用、基础设施与主进程之间传递；表现层只拿到展示结果。
 */
export type SceneExportDestination = {
  readonly kind: 'workspace' | 'selected'
  /**
   * 产物父目录。打包器只在该目录下创建或复用 `scene-<版本摘要>` 子目录，
   * 不删除父目录本身。
   */
  readonly parentDirectory: string
  /**
   * 解析目的地时已登记工程的根目录，用于发布前复核目的地仍在授权边界内。
   * 绝对路径只在主进程/基础设施内传递。
   */
  readonly projectRoot: string
}

export type SceneExportDestinations = {
  /**
   * 打开主进程的系统目录选择器。
   * 用户取消时返回 `canceled`；选中时校验并登记目录，返回绑定本次工程/场景的
   * selectionId。登记在 10 分钟内可重试复用，最多保留 8 条；取消不登记。
   */
  chooseParentDirectory(
    request: ChooseSceneExportDirectory
  ): Promise<SceneExportDirectoryChoice>

  /**
   * 把请求中的目的地意向解析成父目录。
   * 缺省或 `workspace` 使用当前已登记工程的 `exports`；显式选择只接受未过期且
   * 绑定当前工程/场景的 selectionId。
   */
  resolveDestination(
    scene: SceneIdentity,
    intent: SceneExportDestinationChoice | undefined
  ): Promise<SceneExportDestination>
}

interface DirectorySelection {
  readonly projectId: string
  readonly sceneId: string
  readonly parentDirectory: string
  readonly expiresAtMs: number
}

export interface SceneExportDestinationOptions {
  readonly userDirectory: string
  /** 主进程目录选择器；取消返回 null。 */
  readonly chooseDirectory: () => Promise<string | null>
  /** 应用安装、资源或状态目录；不得作为导出父目录。 */
  readonly protectedRoots?: readonly string[]
  /** 从已登记工程解析当前场景根。 */
  readonly resolveScene: SceneLocationResolver
  readonly now?: () => number
}

/**
 * 主进程侧的导出目的地解析。
 * 默认位置固定为 `<工程根>/exports`；显式选择只登记父目录并签发 selectionId，
 * 路径不回传表现层，随后由导出请求以 selectionId 兑现。
 */
export function createSceneExportDestinations(
  options: SceneExportDestinationOptions
): SceneExportDestinations {
  const selections = new Map<string, DirectorySelection>()
  const now = options.now ?? Date.now

  function prune(): void {
    const current = now()
    for (const [selectionId, selection] of selections) {
      if (selection.expiresAtMs <= current) selections.delete(selectionId)
    }
    while (selections.size >= MAX_SELECTIONS) {
      const oldest = selections.keys().next().value
      if (oldest === undefined) break
      selections.delete(oldest)
    }
  }

  async function ensureWorkspaceExports(projectRoot: string): Promise<string> {
    const exportsDirectory = path.join(projectRoot, 'exports')
    let existing: Stats | null = null
    try {
      existing = await lstat(exportsDirectory)
    } catch (error) {
      if (!isMissing(error)) {
        throw sceneExportException(SceneExportErrorCodes.destinationRejected)
      }
    }
    if (existing && (!existing.isDirectory() || existing.isSymbolicLink())) {
      throw sceneExportException(
        SceneExportErrorCodes.destinationRejected,
        '工程导出目录不可用，请检查工程文件'
      )
    }
    if (!existing) {
      try {
        await mkdir(exportsDirectory, { recursive: true })
      } catch {
        throw sceneExportException(
          SceneExportErrorCodes.destinationRejected,
          '无法创建工程导出目录，请检查工程文件权限'
        )
      }
    }
    return validateParentDirectory(
      exportsDirectory,
      projectRoot,
      options.userDirectory,
      options.protectedRoots ?? [],
      { allowProjectRootChild: true }
    )
  }

  return {
    async chooseParentDirectory(request) {
      const location = await options.resolveScene(request)
      const picked = await options.chooseDirectory()
      if (picked === null) return { status: 'canceled' }
      const parentDirectory = await validateParentDirectory(
        picked,
        location.projectRoot,
        options.userDirectory,
        options.protectedRoots ?? []
      )
      const selectionId = randomUUID()
      prune()
      selections.set(selectionId, {
        projectId: request.projectId,
        sceneId: request.sceneId,
        parentDirectory,
        expiresAtMs: now() + SELECTION_TTL_MS
      })
      return { status: 'selected', selectionId, directoryPath: parentDirectory }
    },

    async resolveDestination(scene, intent) {
      const location = await options.resolveScene(scene)
      if (intent === undefined || intent.kind === 'workspace') {
        const parentDirectory = await ensureWorkspaceExports(location.projectRoot)
        return { kind: 'workspace', parentDirectory, projectRoot: location.projectRoot }
      }
      const selection = selections.get(intent.selectionId)
      if (
        !selection ||
        selection.expiresAtMs <= now() ||
        selection.projectId !== scene.projectId ||
        selection.sceneId !== scene.sceneId
      ) {
        throw sceneExportException(
          SceneExportErrorCodes.destinationRejected,
          '所选导出位置已失效，请重新选择'
        )
      }
      return {
        kind: 'selected',
        parentDirectory: selection.parentDirectory,
        projectRoot: location.projectRoot
      }
    }
  }
}

/**
 * 校验用户选中的父目录：必须存在、是普通目录、不是链接，且不在工程权威子树、
 * 用户状态或应用安装/资源目录内。只读或权限不足在打包前以可操作错误拒绝。
 * @returns 解析后的真实目录。
 */
export async function validateParentDirectory(
  candidate: string,
  projectRoot: string,
  userDirectory: string,
  protectedRoots: readonly string[],
  options: { readonly allowProjectRootChild?: boolean } = {}
): Promise<string> {
  if (!path.isAbsolute(candidate)) {
    throw sceneExportException(SceneExportErrorCodes.destinationRejected)
  }
  let info: Stats
  try {
    info = await lstat(candidate)
  } catch {
    throw sceneExportException(
      SceneExportErrorCodes.destinationRejected,
      options.allowProjectRootChild
        ? '工程导出目录不存在，请检查工程文件'
        : '所选文件夹不可用，请重新选择'
    )
  }
  if (!info.isDirectory() || info.isSymbolicLink()) {
    throw sceneExportException(
      SceneExportErrorCodes.destinationRejected,
      '所选位置不是普通文件夹，请重新选择'
    )
  }
  let resolved: string
  try {
    resolved = await realpath(candidate)
  } catch {
    throw sceneExportException(SceneExportErrorCodes.destinationRejected)
  }
  const forbidden = [
    path.join(projectRoot, 'game'),
    path.join(projectRoot, 'assets'),
    path.join(projectRoot, '.opengalgame'),
    path.join(projectRoot, '.git'),
    userDirectory,
    ...protectedRoots
  ]
  for (const root of forbidden) {
    if (root.trim() === '') continue
    const resolvedRoot = await realpath(root).catch(() => path.resolve(root))
    if (inside(resolvedRoot, resolved)) {
      throw sceneExportException(
        SceneExportErrorCodes.destinationRejected,
        '这个位置属于工程或应用数据，不能作为导出位置'
      )
    }
  }
  const staging = path.join(resolved, EXPORT_STAGING_PREFIX)
  if (staging.length >= 240) {
    throw sceneExportException(
      SceneExportErrorCodes.destinationRejected,
      '所选路径过长，请选择更短的文件夹'
    )
  }
  return resolved
}

function inside(root: string, target: string): boolean {
  const relative = path.relative(root, target)
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative))
}

function isMissing(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as NodeJS.ErrnoException).code === 'ENOENT'
  )
}
