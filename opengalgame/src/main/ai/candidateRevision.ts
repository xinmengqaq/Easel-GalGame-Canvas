import * as fs from 'node:fs'
import { lstat, mkdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import * as git from 'isomorphic-git'

import { AppException } from '@common/errors/AppException'
import { ErrorCodes } from '@common/errors/ErrorCodes'
import { SceneGenerationErrorCodes } from '@common/errors/SceneGenerationErrorCodes'
import { resolveContained } from '@infrastructure/git/containedPath'
import { writeVerifiedBytes } from '@infrastructure/git/gitEffects'
import { asGitException } from '@main/git/gitErrors'
import {
  applyTreeEdits,
  readCommitFile,
  readCommitFiles,
  resolveRefIfExists
} from '@main/git/gitTree'

import { listCandidateFiles, readContainedFileBytes } from './candidateFiles'
import {
  ensureRevisionRepository,
  locateCandidateWorkspace,
  removeIfPresent,
  requireCandidateWorkspaceRoot,
  throwWithCleanup,
  type CandidateWorkspace
} from './candidateWorkspace'

export interface RestoreCandidateRevisionRequest {
  readonly projectId: string
  readonly threadId: string
  readonly operationId: string
  readonly revisionId: string
}

export interface CandidateEffects {
  publishRevision(gitDir: string, revisionId: string): Promise<void>
}

export const realCandidateEffects: CandidateEffects = {
  async publishRevision(gitDir, revisionId) {
    try {
      await git.writeRef({
        fs,
        gitdir: gitDir,
        ref: revisionRef(revisionId),
        value: revisionId,
        force: false
      })
    } catch (error) {
      throw asGitException(error, SceneGenerationErrorCodes.gitUnavailable, '候选修订无法发布')
    }
  }
}

/**
 * 保存当前工作区为不可变修订，先发布修订引用，再推进本操作的工作区引用。
 * 两步顺序不能交换：工作区引用一旦领先，恢复和提交会把未发布的修订当成事实。
 */
export async function saveCandidateWorkspaceRevision(
  userStateRoot: string,
  workspace: CandidateWorkspace,
  effects: CandidateEffects = realCandidateEffects
): Promise<{ revisionId: string }> {
  const root = requireCandidateWorkspaceRoot(userStateRoot, workspace)
  const gitDir = workspace.revisionGitDir
  await ensureRevisionRepository(gitDir)
  const paths = await listCandidateFiles(userStateRoot, workspace)
  const edits: Array<{ relativePath: string; action: 'upsert'; bytes: Uint8Array }> = []
  for (const relativePath of paths) {
    edits.push({
      relativePath,
      action: 'upsert' as const,
      bytes: await readContainedFileBytes(root, relativePath)
    })
  }
  const parent = await resolveRefIfExists(
    { gitdir: gitDir },
    `refs/opengalgame/workspaces/${workspace.operationId}`
  )
  const tree = (await applyTreeEdits({ gitdir: gitDir }, null, edits)).treeOid
  const author = revisionAuthor()
  let revisionId: string
  try {
    revisionId = await git.writeCommit({
      fs,
      gitdir: gitDir,
      commit: {
        message: `保存候选修订\n\nOperation-Id: ${workspace.operationId}\n`,
        tree,
        parent: parent ? [parent] : [],
        author,
        committer: author
      }
    })
  } catch (error) {
    throw asGitException(error, SceneGenerationErrorCodes.gitUnavailable, '候选修订无法写入')
  }
  await effects.publishRevision(gitDir, revisionId)
  try {
    await git.writeRef({
      fs,
      gitdir: gitDir,
      ref: `refs/opengalgame/workspaces/${workspace.operationId}`,
      value: revisionId,
      force: true
    })
  } catch (error) {
    throw asGitException(error, SceneGenerationErrorCodes.gitUnavailable, '候选修订无法发布')
  }
  return { revisionId }
}

/**
 * 读取本操作已发布修订的归属与父修订，不读取可变工作区。
 * 提交必须带当前 operationId 的所有权记录；引用缺失或对象损坏时失败。
 * @throws {AppException} 修订不存在、owner 不符或对象无法读取。
 */
export async function readOwnedCandidateRevision(
  userStateRoot: string,
  request: {
    projectId: string
    threadId: string
    operationId: string
    revisionId: string
  }
): Promise<{ revisionId: string; parentRevisionIds: readonly string[] }> {
  assertRevisionId(request.revisionId)
  const workspace = locateCandidateWorkspace(userStateRoot, request)
  const published = await resolveRefIfExists(
    { gitdir: workspace.revisionGitDir },
    revisionRef(request.revisionId)
  )
  if (published !== request.revisionId) {
    throw new AppException({
      code: SceneGenerationErrorCodes.gitQueryFailed,
      msg: '候选修订不存在或已损坏'
    })
  }
  let commit
  try {
    commit = await git.readCommit({
      fs,
      gitdir: workspace.revisionGitDir,
      oid: request.revisionId
    })
  } catch (error) {
    throw asGitException(error, SceneGenerationErrorCodes.gitQueryFailed, '候选修订不存在或已损坏')
  }
  const owner = commit.commit.message
    .split(/\r?\n/u)
    .find((line) => line.startsWith('Operation-Id:'))
    ?.slice('Operation-Id:'.length)
    .trim()
  if (owner !== request.operationId) {
    throw new AppException({
      code: ErrorCodes.operationConflict,
      msg: '候选修订不属于当前操作'
    })
  }
  return { revisionId: request.revisionId, parentRevisionIds: commit.commit.parent }
}

/**
 * 当前操作工作区引用指向的已发布修订；没有引用时返回 undefined。
 * 只读取引用，不把可变工作区文件当作修订。
 */
export async function readCurrentCandidateRevision(
  userStateRoot: string,
  request: { projectId: string; threadId: string; operationId: string }
): Promise<string | undefined> {
  const workspace = locateCandidateWorkspace(userStateRoot, request)
  const value = await resolveRefIfExists(
    { gitdir: workspace.revisionGitDir },
    `refs/opengalgame/workspaces/${request.operationId}`
  )
  return value !== null && /^[0-9a-f]{40}$/u.test(value) ? value : undefined
}

/** 只有同时出现在修订发布引用和本操作工作区引用里的修订才可读取。 */
export async function readCandidateRevisionFile(
  userStateRoot: string,
  request: {
    projectId: string
    threadId: string
    operationId: string
    revisionId: string
    relativePath: string
  }
): Promise<Uint8Array | null> {
  assertRevisionId(request.revisionId)
  const workspace = locateCandidateWorkspace(userStateRoot, request)
  const [published, owned] = await Promise.all([
    resolveRefIfExists({ gitdir: workspace.revisionGitDir }, revisionRef(request.revisionId)),
    resolveRefIfExists(
      { gitdir: workspace.revisionGitDir },
      `refs/opengalgame/workspaces/${request.operationId}`
    )
  ])
  if (published !== request.revisionId || owned !== request.revisionId) {
    throw new AppException({
      code: SceneGenerationErrorCodes.gitQueryFailed,
      msg: '候选修订不存在或已损坏'
    })
  }
  try {
    return await readCommitFile(
      { gitdir: workspace.revisionGitDir },
      request.revisionId,
      request.relativePath
    )
  } catch (error) {
    if (error instanceof AppException) throw error
    throw new AppException({
      code: SceneGenerationErrorCodes.gitQueryFailed,
      msg: '候选修订不存在或已损坏',
      cause: error
    })
  }
}

/**
 * 从已发布修订恢复新的候选工作区；先写 staging，再整体替换，失败只清理本次路径。
 * 恢复前不把当前可变工作区当作历史，修订引用或对象缺失都拒绝。
 */
export async function restoreCandidateRevision(
  userStateRoot: string,
  request: RestoreCandidateRevisionRequest
): Promise<CandidateWorkspace> {
  const workspace = locateCandidateWorkspace(userStateRoot, request)
  assertRevisionId(request.revisionId)
  await ensureRevisionRepository(workspace.revisionGitDir)
  const resolved = await resolveRefIfExists(
    { gitdir: workspace.revisionGitDir },
    revisionRef(request.revisionId)
  )
  if (resolved !== request.revisionId) {
    throw new AppException({
      code: SceneGenerationErrorCodes.gitQueryFailed,
      msg: '候选修订不存在或已损坏'
    })
  }
  const files = await readCommitFiles({ gitdir: workspace.revisionGitDir }, request.revisionId)
  try {
    await lstat(workspace.rootDirectory)
    throw new AppException({ code: ErrorCodes.operationConflict, msg: '候选工作区已存在' })
  } catch (error) {
    if (error instanceof AppException) throw error
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
      throw asGitException(error, SceneGenerationErrorCodes.gitUnavailable, '候选修订无法恢复')
    }
  }
  const staging = `${workspace.rootDirectory}.partial`
  await rm(staging, { recursive: true, force: true })
  try {
    await mkdir(staging, { recursive: true })
    for (const file of files) {
      await writeVerifiedBytes(await resolveContained(staging, file.relativePath), file.bytes)
    }
    await mkdir(join(workspace.rootDirectory, '..'), { recursive: true })
    const { rename } = await import('node:fs/promises')
    await rename(staging, workspace.rootDirectory)
    await git.writeRef({
      fs,
      gitdir: workspace.revisionGitDir,
      ref: `refs/opengalgame/workspaces/${request.operationId}`,
      value: request.revisionId,
      force: true
    })
    return workspace
  } catch (error) {
    throwWithCleanup(
      error,
      [...(await removeIfPresent(staging)), ...(await removeIfPresent(workspace.rootDirectory))],
      '候选修订无法恢复'
    )
  }
}

function assertRevisionId(revisionId: string): void {
  if (!/^[0-9a-f]{40}$/u.test(revisionId)) {
    throw new AppException({
      code: SceneGenerationErrorCodes.gitQueryFailed,
      msg: '候选修订不存在或已损坏'
    })
  }
}

function revisionRef(revisionId: string): string {
  return `refs/opengalgame/revisions/${revisionId}`
}

function revisionAuthor(): {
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
