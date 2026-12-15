import { lstat, readFile, readdir, realpath } from 'node:fs/promises'

import { AppException } from '@common/errors/AppException'
import { ErrorCodes } from '@common/errors/ErrorCodes'
import { SceneGenerationErrorCodes } from '@common/errors/SceneGenerationErrorCodes'
import { assertRelativePath, resolveContained } from '@infrastructure/git/containedPath'
import { writeVerifiedBytes } from '@infrastructure/git/gitEffects'
import { digestBytes } from '@main/git/gitContent'
import { asGitException } from '@main/git/gitErrors'

import { requireCandidateWorkspaceRoot, type CandidateWorkspace } from './candidateWorkspace'

export interface CandidateFileBytes {
  readonly bytes: Uint8Array
  readonly digest: string
  readonly size: number
}

/** 读取候选根内的普通文件；返回实际字节、摘要和大小，供写入前后核对。 */
export async function readCandidateFile(
  userStateRoot: string,
  workspace: CandidateWorkspace,
  relativePath: string
): Promise<CandidateFileBytes> {
  const bytes = await readContainedFileBytes(
    requireCandidateWorkspaceRoot(userStateRoot, workspace),
    relativePath
  )
  return { bytes, digest: digestBytes(bytes), size: bytes.byteLength }
}

/** 只把合法 UTF-8 解码为文本；非法字节不能用替换字符掩盖。 */
export async function readCandidateText(
  userStateRoot: string,
  workspace: CandidateWorkspace,
  relativePath: string
): Promise<CandidateFileBytes & { text: string }> {
  const file = await readCandidateFile(userStateRoot, workspace, relativePath)
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(file.bytes)
    return { ...file, text }
  } catch (error) {
    throw new AppException({
      code: SceneGenerationErrorCodes.gitQueryFailed,
      msg: '文件不是有效的 UTF-8 文本',
      cause: error
    })
  }
}

/** 唯一候选写入口：先核对工作区身份，再经临时文件校验原子替换。 */
export async function writeCandidateFile(
  userStateRoot: string,
  workspace: CandidateWorkspace,
  relativePath: string,
  bytes: Uint8Array
): Promise<void> {
  if (!(bytes instanceof Uint8Array)) {
    throw new AppException({ code: ErrorCodes.invalidRequest, msg: '候选文件内容必须是字节' })
  }
  const absolute = await resolveContained(
    requireCandidateWorkspaceRoot(userStateRoot, workspace),
    relativePath
  )
  await writeVerifiedBytes(absolute, bytes)
}

/** 列出候选根内的全部普通文件；不返回目录，也不把链接当作文件。 */
export async function listCandidateFiles(
  userStateRoot: string,
  workspace: CandidateWorkspace,
  relativeDirectory = ''
): Promise<string[]> {
  const root = requireCandidateWorkspaceRoot(userStateRoot, workspace)
  const files: string[] = []
  await collectFiles(root, relativeDirectory, files)
  return files.sort()
}

/**
 * 读取已核对根目录下的文件。根目录由调用方先核对，避免在保存修订时重复计算身份。
 * @throws {AppException} 路径越界、链接、不是普通文件或读取失败。
 */
export async function readContainedFileBytes(
  root: string,
  relativePath: string
): Promise<Uint8Array> {
  const absolute = await resolveContained(root, relativePath)
  try {
    const stats = await lstat(absolute)
    if (stats.isSymbolicLink() || !stats.isFile()) {
      throw new AppException({ code: ErrorCodes.forbidden, msg: '路径超出允许范围' })
    }
    return new Uint8Array(await readFile(absolute))
  } catch (error) {
    if (error instanceof AppException) throw error
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      throw new AppException({
        code: SceneGenerationErrorCodes.gitQueryFailed,
        msg: '候选文件不存在'
      })
    }
    throw asGitException(error, SceneGenerationErrorCodes.gitQueryFailed, '候选文件无法读取')
  }
}

async function collectFiles(
  root: string,
  relativeDirectory: string,
  files: string[]
): Promise<void> {
  const absolute =
    relativeDirectory.length === 0
      ? await realpath(root)
      : await resolveContained(root, relativeDirectory)
  let stats
  try {
    stats = await lstat(absolute)
  } catch (error) {
    throw asGitException(error, SceneGenerationErrorCodes.gitQueryFailed, '候选目录无法读取')
  }
  if (stats.isSymbolicLink() || !stats.isDirectory()) {
    throw new AppException({ code: ErrorCodes.forbidden, msg: '路径超出允许范围' })
  }
  const entries = await readdir(absolute, { withFileTypes: true })
  for (const entry of entries) {
    if (entry.name.toLowerCase() === '.git') {
      throw new AppException({ code: ErrorCodes.forbidden, msg: '路径超出允许范围' })
    }
    const relativePath =
      relativeDirectory.length === 0 ? entry.name : `${relativeDirectory}/${entry.name}`
    if (entry.isSymbolicLink()) {
      await resolveContained(root, relativePath)
      throw new AppException({ code: ErrorCodes.forbidden, msg: '路径超出允许范围' })
    }
    if (entry.isDirectory()) {
      await collectFiles(root, relativePath, files)
      continue
    }
    if (entry.isFile()) files.push(assertRelativePath(relativePath))
  }
}
