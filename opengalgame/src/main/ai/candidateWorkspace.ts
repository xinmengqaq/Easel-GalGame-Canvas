import * as fs from 'node:fs'
import { lstat, mkdir, readFile, readdir, realpath, rm } from 'node:fs/promises'
import { isAbsolute, join, resolve } from 'node:path'
import * as git from 'isomorphic-git'

import { OPERATION_ID_PATTERN } from '@shared/operationId'
import { AppException } from '@common/errors/AppException'
import { ErrorCodes } from '@common/errors/ErrorCodes'
import { SceneGenerationErrorCodes } from '@common/errors/SceneGenerationErrorCodes'
import { assertRelativePath, resolveContained } from '@infrastructure/git/containedPath'
import { writeVerifiedBytes } from '@infrastructure/git/gitEffects'
import { asGitException } from '@main/git/gitErrors'
import { assertOperationId } from '@main/git/operationRecord'

export interface CandidateWorkspace {
  readonly projectId: string
  readonly threadId: string
  readonly operationId: string
  readonly rootDirectory: string
  readonly revisionGitDir: string
}

export interface CreateCandidateWorkspaceRequest {
  readonly projectId: string
  readonly threadId: string
  readonly operationId: string
  readonly projectRoot: string
  readonly sourcePaths: readonly string[]
}

/**
 * 计算本操作的候选工作区位置，不访问文件系统。
 * 身份格式或用户状态目录不合法时拒绝，避免把路径拼到其他工程或线程。
 */
export function locateCandidateWorkspace(
  userStateRoot: string,
  identity: { projectId: string; threadId: string; operationId: string }
): CandidateWorkspace {
  return workspaceOf(userStateRoot, identity.projectId, identity.threadId, identity.operationId)
}

/**
 * 只复制调用方明确授权的来源路径，正式工程保持不变。
 * 创建工作区失败时清理本次新建的目录；清理也失败时同时保留原始失败和残留事实。
 */
export async function createCandidateWorkspace(
  userStateRoot: string,
  request: CreateCandidateWorkspaceRequest
): Promise<CandidateWorkspace> {
  const workspace = workspaceOf(
    userStateRoot,
    request.projectId,
    request.threadId,
    request.operationId
  )
  if (!isAbsolute(request.projectRoot)) {
    throw new AppException({ code: ErrorCodes.invalidRequest, msg: '作品目录不是绝对路径' })
  }
  try {
    await lstat(workspace.rootDirectory)
    throw new AppException({
      code: ErrorCodes.operationConflict,
      msg: '候选工作区已存在'
    })
  } catch (error) {
    if (error instanceof AppException) throw error
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
      throw asGitException(error, SceneGenerationErrorCodes.gitUnavailable, '候选工作区无法建立')
    }
  }
  await mkdir(workspace.rootDirectory, { recursive: true })
  try {
    for (const sourcePath of request.sourcePaths) {
      await copySource(request.projectRoot, assertRelativePath(sourcePath), workspace.rootDirectory)
    }
    await ensureRevisionRepository(workspace.revisionGitDir)
    return workspace
  } catch (error) {
    throwWithCleanup(error, await removeIfPresent(workspace.rootDirectory), '候选工作区无法建立')
  }
}

/**
 * 只删除身份重新核对后的本操作工作区；链接、普通文件或路径替换都拒绝。
 * 已发布修订不受影响，后续恢复仍可从修订库读取。
 */
export async function discardCandidateWorkspace(
  userStateRoot: string,
  workspace: CandidateWorkspace
): Promise<void> {
  const root = requireCandidateWorkspaceRoot(userStateRoot, workspace)
  try {
    const stats = await lstat(root)
    if (!stats.isDirectory() || stats.isSymbolicLink()) {
      throw new AppException({ code: ErrorCodes.forbidden, msg: '路径超出允许范围' })
    }
    const real = await realpath(root)
    if (resolve(real) !== resolve(root)) {
      throw new AppException({ code: ErrorCodes.forbidden, msg: '路径超出允许范围' })
    }
    await rm(root, { recursive: true, force: true })
  } catch (error) {
    if (error instanceof AppException) throw error
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return
    throw asGitException(error, SceneGenerationErrorCodes.gitUnavailable, '候选工作区无法清理')
  }
}

/**
 * 按身份重新计算根目录，拒绝外部伪造的 CandidateWorkspace。
 * @returns 已核对的候选工作区根目录。
 */
export function requireCandidateWorkspaceRoot(
  userStateRoot: string,
  workspace: CandidateWorkspace
): string {
  const expected = workspaceOf(
    userStateRoot,
    workspace.projectId,
    workspace.threadId,
    workspace.operationId
  )
  if (
    resolve(workspace.rootDirectory) !== resolve(expected.rootDirectory) ||
    resolve(workspace.revisionGitDir) !== resolve(expected.revisionGitDir)
  ) {
    throw new AppException({ code: ErrorCodes.forbidden, msg: '路径超出允许范围' })
  }
  return expected.rootDirectory
}

/** 候选修订库是独立裸库；已存在时必须是真实目录，不能是链接或普通文件。 */
export async function ensureRevisionRepository(gitDir: string): Promise<void> {
  try {
    const stats = await lstat(gitDir)
    if (!stats.isDirectory() || stats.isSymbolicLink()) {
      throw new AppException({
        code: SceneGenerationErrorCodes.gitUnavailable,
        msg: '候选修订库无法访问'
      })
    }
  } catch (error) {
    if (error instanceof AppException) throw error
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
      throw asGitException(error, SceneGenerationErrorCodes.gitUnavailable, '候选修订库无法访问')
    }
    try {
      await git.init({ fs, dir: gitDir, bare: true, defaultBranch: 'revisions' })
    } catch (initError) {
      throw asGitException(
        initError,
        SceneGenerationErrorCodes.gitUnavailable,
        '候选修订库无法建立'
      )
    }
  }
}

/** 原样清理本次创建但未完成的路径；返回清理失败，不吞掉原始失败。 */
export async function removeIfPresent(path: string): Promise<unknown[]> {
  try {
    await rm(path, { recursive: true, force: true })
    return []
  } catch (cleanupError) {
    return [cleanupError]
  }
}

/** 没有清理失败时抛原始业务错误，否则把残留事实一并交给调用方。 */
export function throwWithCleanup(
  error: unknown,
  cleanupErrors: readonly unknown[],
  fallbackMsg: string
): never {
  const original =
    error instanceof AppException
      ? error
      : asGitException(error, SceneGenerationErrorCodes.gitUnavailable, fallbackMsg)
  if (cleanupErrors.length === 0) throw original
  throw new AppException({
    code: original.code,
    msg: `${original.message}，清理未完成，工作区可能仍有残留`,
    cause: new AggregateError([error, ...cleanupErrors], '候选工作区清理失败')
  })
}

function workspaceOf(
  userStateRoot: string,
  projectId: string,
  threadId: string,
  operationId: string
): CandidateWorkspace {
  assertIdentity(projectId, '项目标识')
  assertIdentity(threadId, '线程标识')
  assertOperationId(operationId)
  if (!isAbsolute(userStateRoot)) {
    throw new AppException({ code: ErrorCodes.invalidRequest, msg: '用户状态目录不是绝对路径' })
  }
  const revisionGitDir = join(
    userStateRoot,
    'ai',
    'projects',
    projectId,
    'threads',
    threadId,
    'revisions'
  )
  return {
    projectId,
    threadId,
    operationId,
    rootDirectory: join(
      userStateRoot,
      'ai',
      'projects',
      projectId,
      'threads',
      threadId,
      'workspaces',
      operationId
    ),
    revisionGitDir
  }
}

function assertIdentity(value: string, label: string): void {
  if (!OPERATION_ID_PATTERN.test(value)) {
    throw new AppException({ code: ErrorCodes.invalidRequest, msg: `${label}格式不正确` })
  }
}

/**
 * 复制授权来源；目录逐项展开，链接、绝对路径和越界路径都拒绝。
 * 每个文件都经临时文件校验后落到候选根，不能先写正式工程再复制。
 */
async function copySource(
  projectRoot: string,
  relativePath: string,
  workspaceRoot: string
): Promise<void> {
  const absolute = await resolveContained(projectRoot, relativePath)
  let stats
  try {
    stats = await lstat(absolute)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      throw new AppException({
        code: SceneGenerationErrorCodes.gitQueryFailed,
        msg: '授权文件不存在'
      })
    }
    throw asGitException(error, SceneGenerationErrorCodes.gitQueryFailed, '授权文件无法读取')
  }
  if (stats.isSymbolicLink()) {
    throw new AppException({ code: ErrorCodes.forbidden, msg: '路径超出允许范围' })
  }
  if (stats.isDirectory()) {
    const entries = await readdir(absolute, { withFileTypes: true })
    for (const entry of entries) {
      await copySource(projectRoot, `${relativePath}/${entry.name}`, workspaceRoot)
    }
    return
  }
  if (!stats.isFile()) {
    throw new AppException({
      code: SceneGenerationErrorCodes.gitQueryFailed,
      msg: '授权路径不是可复制的文件'
    })
  }
  const bytes = new Uint8Array(await readFile(absolute))
  await writeVerifiedBytes(await resolveContained(workspaceRoot, relativePath), bytes)
}
