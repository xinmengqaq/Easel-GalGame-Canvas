import * as fs from 'node:fs'
import { lstat, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import * as git from 'isomorphic-git'

import { AppException } from '@common/errors/AppException'
import { ErrorCodes } from '@common/errors/ErrorCodes'
import { ProjectVersioningErrorCodes } from '@common/errors/ProjectVersioningErrorCodes'
import { assertRelativePath, resolveContained } from '@infrastructure/git/containedPath'
import type { GitEffects } from '@infrastructure/git/gitEffects'
import { asGitException } from '@main/git/gitErrors'
import { applyTreeEdits, readCommitFile, type TreeEdit } from '@main/git/gitTree'
import { assertWorkRepository, readBranchRef, readHead } from '@main/git/repositoryGuard'

import type { VersionBaselineFact } from '../types'

export const CHANGED_AT_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?Z$/u

export async function ensureWorkRepository(root: string): Promise<boolean> {
  try {
    await assertWorkRepository(root)
    return false
  } catch (error) {
    if (isCode(error, ProjectVersioningErrorCodes.gitNotRepository)) return true
    throw error instanceof AppException
      ? error
      : asGitException(error, ProjectVersioningErrorCodes.gitUnavailable, '作品仓库暂时无法访问')
  }
}

export async function createFirstBaseline(
  root: string,
  relativePaths: readonly string[],
  initialize: boolean
): Promise<void> {
  if (initialize) {
    try {
      await git.init({ fs, dir: root, defaultBranch: 'main' })
    } catch (error) {
      throw asGitException(error, ProjectVersioningErrorCodes.gitUnavailable, '作品仓库无法建立')
    }
  }
  for (const relativePath of relativePaths) {
    const absolute = await assertWorkPath(root, relativePath)
    let stats: Awaited<ReturnType<typeof lstat>>
    try {
      stats = await lstat(absolute)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') continue
      throw asGitException(error, ProjectVersioningErrorCodes.gitUnavailable, '作品基线无法建立')
    }
    if (!stats.isFile()) {
      throw new AppException({ code: ErrorCodes.invalidRequest, msg: '基线路径不是文件' })
    }
    try {
      await git.add({ fs, dir: root, filepath: relativePath })
    } catch (error) {
      throw asGitException(error, ProjectVersioningErrorCodes.gitUnavailable, '作品基线无法建立')
    }
  }
  const author = baselineAuthor()
  try {
    await git.commit({
      fs,
      dir: root,
      message: '建立作品基线\n',
      author,
      committer: author
    })
  } catch (error) {
    throw asGitException(error, ProjectVersioningErrorCodes.gitUnavailable, '作品基线无法建立')
  }
}

export async function missingHeadPaths(
  root: string,
  commitId: string,
  relativePaths: readonly string[]
): Promise<string[]> {
  const missing: string[] = []
  for (const relativePath of uniquePaths(relativePaths)) {
    const committed = await readCommitFile({ dir: root }, commitId, relativePath)
    if (committed !== null) continue
    const absolute = await assertWorkPath(root, relativePath)
    let stats: Awaited<ReturnType<typeof lstat>>
    try {
      stats = await lstat(absolute)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') continue
      throw asGitException(error, ProjectVersioningErrorCodes.gitQueryFailed, '作品基线无法核对')
    }
    if (!stats.isFile() || stats.isSymbolicLink()) {
      throw new AppException({ code: ErrorCodes.invalidRequest, msg: '基线路径不是文件' })
    }
    missing.push(relativePath)
  }
  return missing
}

export async function supplementBaseline(
  root: string,
  parent: string,
  relativePaths: readonly string[],
  effects: GitEffects
): Promise<void> {
  let commit: Awaited<ReturnType<typeof git.readCommit>>
  try {
    commit = await git.readCommit({ fs, dir: root, oid: parent })
  } catch (error) {
    throw asGitException(error, ProjectVersioningErrorCodes.gitQueryFailed, '作品基线无法核对')
  }
  const edits: TreeEdit[] = []
  for (const relativePath of relativePaths) {
    const absolute = await assertWorkPath(root, relativePath)
    edits.push({ relativePath, action: 'upsert', bytes: await readFile(absolute) })
  }
  const written = await applyTreeEdits({ dir: root }, commit.commit.tree, edits)
  const author = baselineAuthor()
  const oid = await effects.writeCommit(root, {
    message: '补充作品基线\n',
    tree: written.treeOid,
    parent: [parent],
    author,
    committer: author
  })
  for (const relativePath of relativePaths) {
    const blob = written.blobs.get(relativePath)
    if (!blob) {
      throw new AppException({
        code: ProjectVersioningErrorCodes.gitQueryFailed,
        msg: '作品基线无法建立'
      })
    }
    await effects.stageBlob(root, relativePath, blob)
  }
  const branch = await readBranchRef(root)
  await effects.updateBranch(root, branch, oid, parent)
}

export async function assertWorkPath(root: string, relativePath: string): Promise<string> {
  const safe = assertRelativePath(relativePath)
  let current = root
  for (const part of safe.split('/')) {
    current = join(current, part)
    try {
      const stats = await lstat(current)
      if (stats.isSymbolicLink()) {
        throw new AppException({ code: ErrorCodes.forbidden, msg: '路径超出允许范围' })
      }
    } catch (error) {
      if (error instanceof AppException) throw error
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return resolveContained(root, safe)
      throw asGitException(error, ProjectVersioningErrorCodes.gitQueryFailed, '作品路径无法核对')
    }
  }
  return resolveContained(root, safe)
}

export async function changedAtOf(root: string, revisionRef: string): Promise<string> {
  try {
    const commit = await git.readCommit({ fs, dir: root, oid: revisionRef })
    const changedAt = new Date(commit.commit.committer.timestamp * 1000).toISOString()
    if (!CHANGED_AT_PATTERN.test(changedAt)) {
      throw new AppException({
        code: ProjectVersioningErrorCodes.gitQueryFailed,
        msg: '作品版本读取失败'
      })
    }
    return changedAt
  } catch (error) {
    throw asGitException(error, ProjectVersioningErrorCodes.gitQueryFailed, '作品版本读取失败')
  }
}

export function uniquePaths(paths: readonly string[]): string[] {
  const unique: string[] = []
  for (const path of paths) {
    if (!unique.includes(path)) unique.push(path)
  }
  return unique
}

export async function ensureDeclaredPathsInside(
  root: string,
  relativePaths: readonly string[],
  effects: GitEffects
): Promise<VersionBaselineFact> {
  const created = await ensureWorkRepository(root)
  let head: { commitId: string } | null = null
  if (!created) {
    try {
      head = await readHead(root)
    } catch (error) {
      if (!isCode(error, ProjectVersioningErrorCodes.gitNoCommits)) throw error
    }
  }
  if (!head) {
    await createFirstBaseline(root, relativePaths, created)
    return factOf(await readHead(root))
  }
  const missing = await missingHeadPaths(root, head.commitId, relativePaths)
  if (missing.length === 0) return factOf(head)
  await supplementBaseline(root, head.commitId, missing, effects)
  return factOf(await readHead(root))
}

export function factOf(head: { commitId: string }): VersionBaselineFact {
  return { baselineRef: head.commitId, revisionRef: head.commitId }
}

export function isCode(error: unknown, code: number): boolean {
  return error instanceof AppException && error.code === code
}

function baselineAuthor(): {
  name: string
  email: string
  timestamp: number
  timezoneOffset: number
} {
  return {
    name: 'opengalgame',
    email: 'opengalgame@localhost',
    timestamp: Math.floor(Date.now() / 1000),
    timezoneOffset: new Date().getTimezoneOffset()
  }
}
