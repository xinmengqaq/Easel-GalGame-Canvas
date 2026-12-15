import { lstat, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'

import { ErrorCodes } from '@common/errors/ErrorCodes'
import { SceneGenerationErrorCodes } from '@common/errors/SceneGenerationErrorCodes'
import {
  createCandidateWorkspace,
  discardCandidateWorkspace,
  locateCandidateWorkspace
} from '@main/ai/candidateWorkspace'
import { listCandidateFiles, readCandidateFile, writeCandidateFile } from '@main/ai/candidateFiles'
import {
  readCandidateRevisionFile,
  readCurrentCandidateRevision,
  readOwnedCandidateRevision,
  restoreCandidateRevision,
  saveCandidateWorkspaceRevision
} from '@main/ai/candidateRevision'

const roots: string[] = []

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })))
})

it('只复制授权来源，候选写入不改正式工程', async () => {
  const project = await tempDirectory('ai-workspace-project-')
  const state = await tempDirectory('ai-workspace-state-')
  await mkdir(join(project, 'game/scene'), { recursive: true })
  await writeFile(join(project, 'game/scene/start.txt'), '正式稿')
  await writeFile(join(project, 'game/unlisted.txt'), '未授权')

  const workspace = await createCandidateWorkspace(state, {
    projectId: 'project-1',
    threadId: 'thread-1',
    operationId: 'operation-1',
    projectRoot: project,
    sourcePaths: ['game/scene/start.txt']
  })
  expect(await readFile(join(workspace.rootDirectory, 'game/scene/start.txt'), 'utf8')).toBe(
    '正式稿'
  )
  await expect(lstat(join(workspace.rootDirectory, 'game/unlisted.txt'))).rejects.toMatchObject({
    code: 'ENOENT'
  })
  expect(await listCandidateFiles(state, workspace)).toEqual(['game/scene/start.txt'])

  await writeCandidateFile(state, workspace, 'game/scene/start.txt', Buffer.from('候选稿'))
  expect(await readFile(join(project, 'game/scene/start.txt'), 'utf8')).toBe('正式稿')
  expect(
    new TextDecoder().decode(
      (await readCandidateFile(state, workspace, 'game/scene/start.txt')).bytes
    )
  ).toBe('候选稿')
})

it('拒绝绝对路径、越界路径、Git 元数据和链接逃逸', async () => {
  const project = await tempDirectory('ai-refusal-project-')
  const state = await tempDirectory('ai-refusal-state-')
  const outside = await tempDirectory('ai-refusal-outside-')
  await mkdir(join(project, 'game/scene'), { recursive: true })
  await writeFile(join(project, 'game/scene/start.txt'), '正式稿')
  const secret = join(outside, 'secret.txt')
  await writeFile(secret, '区外秘密')

  const workspace = await createCandidateWorkspace(state, {
    projectId: 'project-1',
    threadId: 'thread-1',
    operationId: 'operation-1',
    projectRoot: project,
    sourcePaths: ['game/scene/start.txt']
  })
  await expect(readCandidateFile(state, workspace, secret)).rejects.toMatchObject({
    code: ErrorCodes.forbidden
  })
  await expect(readCandidateFile(state, workspace, '../secret.txt')).rejects.toMatchObject({
    code: ErrorCodes.forbidden
  })
  await expect(
    writeCandidateFile(state, workspace, '.git/config', Buffer.from('x'))
  ).rejects.toMatchObject({ code: ErrorCodes.forbidden })

  await symlink(outside, join(workspace.rootDirectory, 'linked'), 'junction')
  await expect(readCandidateFile(state, workspace, 'linked/secret.txt')).rejects.toMatchObject({
    code: ErrorCodes.forbidden
  })
  await expect(listCandidateFiles(state, workspace, 'linked')).rejects.toMatchObject({
    code: ErrorCodes.forbidden
  })
  await expect(
    writeCandidateFile(state, workspace, 'linked/secret.txt', Buffer.from('改区外'))
  ).rejects.toMatchObject({ code: ErrorCodes.forbidden })
  expect(await readFile(secret, 'utf8')).toBe('区外秘密')
})

it('修订只属于本操作，恢复不读取可变工作区和正式工程', async () => {
  const project = await tempDirectory('ai-revision-project-')
  const state = await tempDirectory('ai-revision-state-')
  await mkdir(join(project, 'game/scene'), { recursive: true })
  await writeFile(join(project, 'game/scene/start.txt'), '正式稿')

  const workspace = await createCandidateWorkspace(state, {
    projectId: 'project-1',
    threadId: 'thread-1',
    operationId: 'operation-1',
    projectRoot: project,
    sourcePaths: ['game/scene/start.txt']
  })
  await writeCandidateFile(state, workspace, 'game/scene/start.txt', Buffer.from('候选一'))
  const saved = await saveCandidateWorkspaceRevision(state, workspace)
  expect(await readCurrentCandidateRevision(state, identity('operation-1'))).toBe(saved.revisionId)
  expect(
    decode(
      await readCandidateRevisionFile(state, {
        ...identity('operation-1'),
        revisionId: saved.revisionId,
        relativePath: 'game/scene/start.txt'
      })
    )
  ).toBe('候选一')
  expect(
    (
      await readOwnedCandidateRevision(state, {
        ...identity('operation-1'),
        revisionId: saved.revisionId
      })
    ).parentRevisionIds
  ).toEqual([])

  await expect(
    readCandidateRevisionFile(state, {
      ...identity('operation-2'),
      revisionId: saved.revisionId,
      relativePath: 'game/scene/start.txt'
    })
  ).rejects.toMatchObject({ code: SceneGenerationErrorCodes.gitQueryFailed })
  await expect(
    readOwnedCandidateRevision(state, {
      ...identity('operation-2'),
      revisionId: saved.revisionId
    })
  ).rejects.toMatchObject({ code: ErrorCodes.operationConflict })

  await discardCandidateWorkspace(state, workspace)
  await restoreCandidateRevision(state, {
    ...identity('operation-2'),
    revisionId: saved.revisionId
  })
  expect(await readFile(join(project, 'game/scene/start.txt'), 'utf8')).toBe('正式稿')
  expect(await readCurrentCandidateRevision(state, identity('operation-2'))).toBe(saved.revisionId)
  expect(
    decode(
      await readCandidateRevisionFile(state, {
        ...identity('operation-2'),
        revisionId: saved.revisionId,
        relativePath: 'game/scene/start.txt'
      })
    )
  ).toBe('候选一')
})

it('创建失败清理本次工作区，伪造工作区与非法身份被拒绝', async () => {
  const project = await tempDirectory('ai-failure-project-')
  const state = await tempDirectory('ai-failure-state-')
  const outside = await tempDirectory('ai-failure-outside-')
  await mkdir(join(project, 'game/scene'), { recursive: true })

  await expect(
    createCandidateWorkspace(state, {
      projectId: 'project-1',
      threadId: 'thread-1',
      operationId: 'operation-failed',
      projectRoot: project,
      sourcePaths: ['game/scene/missing.txt']
    })
  ).rejects.toMatchObject({ code: SceneGenerationErrorCodes.gitQueryFailed })
  await expect(
    lstat(join(state, 'ai/projects/project-1/threads/thread-1/workspaces/operation-failed'))
  ).rejects.toMatchObject({ code: 'ENOENT' })

  expect(() =>
    locateCandidateWorkspace(state, {
      projectId: 'project-1',
      threadId: 'thread-1',
      operationId: '../escape'
    })
  ).toThrow()

  await writeFile(join(project, 'game/scene/start.txt'), '正式稿')
  const workspace = await createCandidateWorkspace(state, {
    projectId: 'project-1',
    threadId: 'thread-1',
    operationId: 'operation-1',
    projectRoot: project,
    sourcePaths: ['game/scene/start.txt']
  })
  await expect(
    discardCandidateWorkspace(state, { ...workspace, rootDirectory: outside })
  ).rejects.toMatchObject({ code: ErrorCodes.forbidden })
  await expect(lstat(outside)).resolves.toBeTruthy()
})

function identity(operationId: string): {
  projectId: string
  threadId: string
  operationId: string
} {
  return { projectId: 'project-1', threadId: 'thread-1', operationId }
}

function decode(bytes: Uint8Array | null): string | undefined {
  return bytes === null ? undefined : new TextDecoder().decode(bytes)
}

async function tempDirectory(prefix: string): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), prefix))
  roots.push(directory)
  return directory
}
