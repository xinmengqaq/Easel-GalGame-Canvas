import type { ManageProjectVersioning } from '@main/project-versioning/ManageProjectVersioning'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, describe, expect, it, vi } from 'vitest'

import { createExportSavedScene } from '@main/scenes/export/export'
import {
  createSavedSceneReader,
  type SavedSceneExportSource,
  type SavedSceneReader
} from '@main/scenes/export/source'
import type { WindowsScenePackager } from '@main/scenes/export/packaging/packager'

import { ErrorCodes } from '@common/errors/ErrorCodes'
import { SceneExportErrorCodes } from '@main/scenes/export/errors'
import { encodeStorageKey } from '@infrastructure/project-files/projectFilePaths'
import { writeProjectRegistrations } from '@infrastructure/projects/projectRegistrations'
import { createRegisteredSceneLocations } from '../../../support/sceneLocation'
import { LocalSceneAssetReferenceReader } from '@infrastructure/scenes/LocalSceneAssetReferenceReader'
import { WebgalSceneScriptParser } from '@infrastructure/scenes/WebgalSceneScriptParser'
import { LocalSceneSourceReader } from '@infrastructure/scenes/LocalSceneSourceReader'
import {
  createLatestSavedSceneVersionReader,
  listExportableSavedSceneVersions,
  type SavedSceneVersionCandidate
} from '@main/scenes/export/versions'
import {
  LocalScenePreviewSourceGateway,
  type ScenePreviewSourceFact
} from '@main/scenes/preview/source'
import { FileVersionOperationRecordGateway } from '@main/project-versioning/records/FileVersionOperationRecordGateway'
import {
  previewCallerOperationId,
  writePreviewSaveRecord,
  type PreviewSaveRecord
} from '@main/scenes/preview/saveRecord'
import {
  parseLatestSavedSceneVersionResult,
  parseSceneExportResult
} from '@client/SceneExportResponseSchema'

const projectId = 'project-r16'
const sceneId = 'scene-r16'
const requestId = 'request-r16'
const operationId = 'op-r16-save'
const entryRelativePath = 'game/scene/start.txt'
const script = '小明:第一句;\r\n旁白:第二句;\r\n'

const roots: string[] = []

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })))
})

interface PreparedExport {
  readonly userDirectory: string
  readonly projectRoot: string
  readonly reader: LocalScenePreviewSourceGateway
  readonly preview: ScenePreviewSourceFact
  readonly record: PreviewSaveRecord
  readonly versioning: ManageProjectVersioning
}

interface PreparedOptions {
  readonly parserVersion?: string
  readonly engineVersion?: string
  readonly contentDigest?: string | null
}

async function preparedExport(options: PreparedOptions = {}): Promise<PreparedExport> {
  const root = await mkdtemp(join(tmpdir(), 'scene-export-content-basis-'))
  roots.push(root)
  const userDirectory = join(root, 'user')
  const projectRoot = join(root, 'project')
  await mkdir(userDirectory)
  await mkdir(projectRoot)
  await mkdir(join(projectRoot, '.git'))
  await mkdir(join(projectRoot, '.opengalgame/canvases', encodeStorageKey(sceneId)), {
    recursive: true
  })
  await mkdir(join(projectRoot, 'game/scene'), { recursive: true })
  await writeFile(
    join(projectRoot, '.opengalgame/project.json'),
    JSON.stringify({ id: projectId, name: '导出依据工程', synopsis: '' })
  )
  await writeFile(
    join(projectRoot, '.opengalgame/manifest.json'),
    JSON.stringify({ formatVersion: 2, projectId, operationId: 'op-register' })
  )
  await writeFile(
    join(projectRoot, '.opengalgame/scene-locks.json'),
    JSON.stringify({ scenes: [{ sceneId, lockState: 'unlocked' }] })
  )
  await writeFile(
    join(projectRoot, '.opengalgame/canvases', encodeStorageKey(sceneId), 'canvas.json'),
    '{}'
  )
  await writeFile(join(projectRoot, entryRelativePath), script, 'utf8')
  await writeProjectRegistrations(userDirectory, [
    { id: projectId, directory: projectRoot, operationId: 'op-register' }
  ])

  const reader = new LocalScenePreviewSourceGateway(
    createRegisteredSceneLocations(userDirectory),
    new LocalSceneSourceReader(),
    new WebgalSceneScriptParser(),
    new LocalSceneAssetReferenceReader()
  )
  const preview = await reader.readScenePreviewSource({ projectId, sceneId })
  const revisionBytes = await readFile(join(projectRoot, entryRelativePath))
  const record: PreviewSaveRecord = {
    formatVersion: 1,
    projectId,
    sceneId,
    requestId,
    callerOperationId: previewCallerOperationId(projectId, sceneId, requestId),
    operationId,
    baseDigest: preview.contentBasis.digest,
    parserVersion: options.parserVersion ?? preview.contentBasis.parserVersion,
    engineVersion: options.engineVersion ?? preview.contentBasis.engineVersion,
    editsSnapshot: JSON.stringify([{ dialogueId: '0', text: '第一句' }]),
    committedEdits: [{ dialogueId: '0', text: '第一句' }],
    relativePath: entryRelativePath,
    revisionDigest: createHash('sha256').update(revisionBytes).digest('hex'),
    ...(options.contentDigest === null
      ? {}
      : { contentDigest: options.contentDigest ?? preview.contentBasis.digest })
  }
  await writePreviewSaveRecord(projectRoot, record)
  return {
    userDirectory,
    projectRoot,
    reader,
    preview,
    record,
    versioning: settledVersioning(record)
  }
}

function settledVersioning(
  record: PreviewSaveRecord,
  linkOperationId = record.operationId
): ManageProjectVersioning {
  return {
    findCallerOperation: vi.fn(
      async (request: { sourceModule: string; callerOperationId: string }) => {
        if (request.callerOperationId !== record.callerOperationId) return null
        return {
          projectId: record.projectId,
          sourceModule: request.sourceModule,
          callerOperationId: record.callerOperationId,
          operationId: linkOperationId
        }
      }
    ),
    readOperationSettlement: vi.fn(async (request: { operationId: string }) => {
      if (request.operationId !== record.operationId) {
        return { operationId: request.operationId, state: '待核对' as const }
      }
      return {
        operationId: request.operationId,
        state: '已提交' as const,
        revisionRef: 'a'.repeat(40)
      }
    })
  } as unknown as ManageProjectVersioning
}

function versionRecords(prepared: PreparedExport): FileVersionOperationRecordGateway {
  return new FileVersionOperationRecordGateway(prepared.userDirectory)
}

function queryGateway(prepared: PreparedExport): {
  listExportableSavedSceneVersions: ReturnType<typeof bindList>
} {
  return { listExportableSavedSceneVersions: bindList(prepared) }
}

function bindList(
  prepared: PreparedExport
): (request: {
  projectId: string
  sceneId: string
}) => Promise<readonly SavedSceneVersionCandidate[]> {
  return (request: { projectId: string; sceneId: string }) =>
    listExportableSavedSceneVersions(
      {
        userDirectory: prepared.userDirectory,
        versioning: prepared.versioning,
        sources: prepared.reader,
        records: versionRecords(prepared)
      },
      request
    )
}

function sourceReader(prepared: PreparedExport): SavedSceneReader {
  return createSavedSceneReader({
    userDirectory: prepared.userDirectory,
    versioning: prepared.versioning,
    sources: prepared.reader,
    records: versionRecords(prepared)
  })
}

async function latestSave(prepared: PreparedExport): Promise<{
  versionReference: { kind: 'preview-save'; requestId: string }
  revisionDigest: string
  contentBasis: { digest: string; parserVersion: string; engineVersion: string }
}> {
  const latest = await createLatestSavedSceneVersionReader({
    userDirectory: prepared.userDirectory,
    versioning: prepared.versioning,
    sources: prepared.reader,
    records: versionRecords(prepared)
  })({ projectId, sceneId })
  if (!latest || latest.versionReference.kind !== 'preview-save') {
    throw new Error('测试夹具没有已结算的预览保存')
  }
  return latest as {
    versionReference: { kind: 'preview-save'; requestId: string }
    revisionDigest: string
    contentBasis: { digest: string; parserVersion: string; engineVersion: string }
  }
}

function exportRequest(
  latest: {
    contentBasis: { digest: string; parserVersion: string; engineVersion: string }
    versionReference: { kind: 'preview-save'; requestId: string }
  },
  patch: Partial<{ digest: string; parserVersion: string; engineVersion: string }> = {}
): {
  projectId: string
  sceneId: string
  contentBasis: { digest: string; parserVersion: string; engineVersion: string }
  versionReference: { kind: 'preview-save'; requestId: string }
} {
  return {
    projectId,
    sceneId,
    contentBasis: { ...latest.contentBasis, ...patch },
    versionReference: latest.versionReference
  }
}

describe('导出内容依据的保存记录消费', () => {
  it('保存查询按落盘记录生成固定的 contentBasis 形状与 wire 序列化', async () => {
    const prepared = await preparedExport()
    const gateway = queryGateway(prepared)
    const candidates = await gateway.listExportableSavedSceneVersions({ projectId, sceneId })
    expect(candidates).toHaveLength(1)
    const candidate = candidates[0]!
    expect(candidate.versionReference).toEqual({ kind: 'preview-save', requestId })
    expect(candidate.contentBasis).toEqual(prepared.preview.contentBasis)
    expect(Object.keys(candidate.contentBasis).sort()).toEqual([
      'digest',
      'engineVersion',
      'parserVersion'
    ])

    const latest = await latestSave(prepared)
    expect(latest).toEqual({
      versionReference: { kind: 'preview-save', requestId },
      revisionDigest: prepared.record.revisionDigest,
      contentBasis: prepared.preview.contentBasis
    })
    const wire = parseLatestSavedSceneVersionResult(
      JSON.parse(
        JSON.stringify({
          code: ErrorCodes.success,
          msg: '读取成功',
          data: latest
        })
      )
    )
    expect(wire).toEqual({
      code: ErrorCodes.success,
      msg: '读取成功',
      data: latest
    })
  })

  it('解析或引擎版本不再是当前审计版本时，预览保存不进入可导出候选', async () => {
    const prepared = await preparedExport({
      parserVersion: 'parser-r16-pin',
      engineVersion: 'engine-r16-pin'
    })
    const gateway = queryGateway(prepared)
    await expect(gateway.listExportableSavedSceneVersions({ projectId, sceneId })).resolves.toEqual(
      []
    )
    await expect(
      createLatestSavedSceneVersionReader({
        userDirectory: prepared.userDirectory,
        versioning: prepared.versioning,
        sources: prepared.reader,
        records: versionRecords(prepared)
      })({ projectId, sceneId })
    ).resolves.toBeNull()
  })

  it('导出边界消费同一条已结算保存记录，结果与 wire 中的 contentBasis 不变', async () => {
    const prepared = await preparedExport()
    const latest = await latestSave(prepared)
    const expectedBasis = prepared.preview.contentBasis
    expect(latest.contentBasis).toEqual(expectedBasis)
    const readSavedScene = sourceReader(prepared)
    const request = exportRequest(latest)
    const source = await readSavedScene(request)
    expect(source.contentBasis).toEqual(expectedBasis)
    expect(source.versionReference).toEqual({ kind: 'preview-save', requestId })
    expect(Object.keys(source.contentBasis).sort()).toEqual([
      'digest',
      'engineVersion',
      'parserVersion'
    ])
    expect(source.entryRelativePath).toBe(entryRelativePath)
    expect(source.sceneText).toBe(script)

    let packaged: SavedSceneExportSource | null = null
    const packager: WindowsScenePackager = {
      async packageWindowsScene(input) {
        packaged = input
        return {
          status: 'succeeded',
          artifact: {
            executableName: 'WebGAL.exe',
            directoryName: 'scene-r16',
            directoryPath: 'D:/projects/exported/exports/scene-r16',
            bytes: 128,
            containsFixedEngine: true,
            entryRelativePath: input.entryRelativePath,
            contentBasis: input.contentBasis,
            versionReference: input.versionReference
          }
        }
      },
      async verifyWindowsScene() {
        return true
      }
    }
    const service = {
      exportSavedScene: createExportSavedScene({
        readSavedScene,
        destinations: {
          chooseParentDirectory: vi.fn(async () => ({ status: 'canceled' as const })),
          resolveDestination: async () => ({
            kind: 'workspace',
            parentDirectory: 'D:/projects/exported/exports',
            projectRoot: 'D:/projects/exported'
          })
        },
        packager
      })
    }
    const result = await service.exportSavedScene(request)
    expect(result.status).toBe('succeeded')
    if (result.status !== 'succeeded') throw new Error('导出没有成功')
    expect(packaged!.contentBasis).toEqual(expectedBasis)
    expect(result.artifact.contentBasis).toEqual(expectedBasis)
    expect(JSON.parse(JSON.stringify(result.artifact.contentBasis))).toEqual(expectedBasis)
    const wire = parseSceneExportResult(
      JSON.parse(
        JSON.stringify({
          code: ErrorCodes.success,
          msg: '导出成功',
          data: result
        })
      )
    )
    expect(wire).toMatchObject({
      code: ErrorCodes.success,
      msg: '导出成功',
      data: { status: 'succeeded', artifact: { contentBasis: expectedBasis } }
    })
  })

  it.each([
    ['digest', { digest: '0'.repeat(64) }],
    ['parserVersion', { parserVersion: '4.6.5-other' }],
    ['engineVersion', { engineVersion: '4.6.5-other' }]
  ])('请求 contentBasis 的 %s 与保存记录不一致时拒绝导出', async (_field, patch) => {
    const prepared = await preparedExport()
    const latest = await latestSave(prepared)
    await expect(sourceReader(prepared)(exportRequest(latest, patch))).rejects.toMatchObject({
      code: SceneExportErrorCodes.savedContentMismatch
    })
  })

  it('预览保存的 caller link operation 不一致时导出点击拒绝', async () => {
    const prepared = await preparedExport()
    const latest = await latestSave(prepared)
    const mismatched = settledVersioning(prepared.record, 'another-operation')
    const readSavedScene = createSavedSceneReader({
      userDirectory: prepared.userDirectory,
      versioning: mismatched,
      sources: prepared.reader,
      records: versionRecords(prepared)
    })
    await expect(readSavedScene(exportRequest(latest))).rejects.toMatchObject({
      code: SceneExportErrorCodes.saveNotCommitted
    })
  })

  it('已结算但保存记录没有内容摘要时不产生导出依据', async () => {
    const prepared = await preparedExport({ contentDigest: null })
    await expect(
      queryGateway(prepared).listExportableSavedSceneVersions({ projectId, sceneId })
    ).resolves.toEqual([])
    await expect(
      createLatestSavedSceneVersionReader({
        userDirectory: prepared.userDirectory,
        versioning: prepared.versioning,
        sources: prepared.reader,
        records: versionRecords(prepared)
      })({ projectId, sceneId })
    ).resolves.toBeNull()
    await expect(
      sourceReader(prepared)(
        exportRequest({
          contentBasis: prepared.preview.contentBasis,
          versionReference: { kind: 'preview-save', requestId }
        })
      )
    ).rejects.toMatchObject({ code: SceneExportErrorCodes.saveNotCommitted })
  })

  it('场景正文落盘后发生变化时，旧保存依据不能再导出', async () => {
    const prepared = await preparedExport()
    const latest = await latestSave(prepared)
    await writeFile(join(prepared.projectRoot, entryRelativePath), '小明:第三句;\r\n', 'utf8')
    await expect(
      queryGateway(prepared).listExportableSavedSceneVersions({ projectId, sceneId })
    ).resolves.toEqual([])
    await expect(sourceReader(prepared)(exportRequest(latest))).rejects.toMatchObject({
      code: SceneExportErrorCodes.savedContentMismatch
    })
  })

  it('其他场景的保存记录不会成为当前场景候选', async () => {
    const prepared = await preparedExport()
    const otherSceneId = 'scene-other'
    const otherRecord: PreviewSaveRecord = {
      ...prepared.record,
      sceneId: otherSceneId,
      callerOperationId: previewCallerOperationId(projectId, otherSceneId, requestId)
    }
    await writePreviewSaveRecord(prepared.projectRoot, otherRecord)
    const candidates = await queryGateway(prepared).listExportableSavedSceneVersions({
      projectId,
      sceneId
    })
    expect(candidates.map((candidate) => candidate.versionReference)).toEqual([
      { kind: 'preview-save', requestId }
    ])
  })

  it('内容依据出现额外 wire 字段时拒绝导出请求且不读取保存内容', async () => {
    const prepared = await preparedExport()
    const latest = await latestSave(prepared)
    const readSavedScene = vi.fn(async () => {
      throw new Error('输入被拒绝时不应读取保存内容')
    })
    const service = {
      exportSavedScene: createExportSavedScene({
        readSavedScene,
        destinations: {
          chooseParentDirectory: vi.fn(async () => ({ status: 'canceled' as const })),
          resolveDestination: async () => ({
            kind: 'workspace',
            parentDirectory: 'D:/projects/exported/exports',
            projectRoot: 'D:/projects/exported'
          })
        },
        packager: {
          async packageWindowsScene() {
            throw new Error('输入被拒绝时不应打包')
          },
          async verifyWindowsScene() {
            return true
          }
        }
      })
    }
    await expect(
      service.exportSavedScene(exportRequest(latest, { extra: 'not-on-the-wire' } as never))
    ).rejects.toMatchObject({ code: SceneExportErrorCodes.exportInputRejected })
    expect(readSavedScene).not.toHaveBeenCalled()
  })
})
