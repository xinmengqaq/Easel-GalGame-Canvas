import type {
  SceneGenerationProductionContext,
  SceneInputGateway
} from '@main/scenes/generation/contracts'
import type {
  SceneGenerationInputs,
  SceneInputSelection
} from '@shared/sceneGenerationRequest'
import type { SceneSourceLocation } from '@main/scenes/SceneSourceLocation'
import { AppException } from '@common/errors/AppException'
import { ErrorCodes } from '@common/errors/ErrorCodes'
import { SceneCanvasErrorCodes } from '@shared/sceneCanvasErrorCodes'
import { ProjectFileErrorCodes } from '@shared/project-files'
import type {
  SceneCanvasArrangement,
  SceneCanvasCard
} from '@main/scenes/canvas/models/SceneCanvasArrangement'
import { validateSceneCanvasArrangement } from '@main/scenes/canvas/services/validateSceneCanvasArrangement'
import { identifyMediaFormat } from '@main/media/identifyMediaFormat'
import { resolveContained } from '@infrastructure/git/containedPath'
import {
  SCENE_CANVAS_ARRANGEMENT_FORMAT_VERSION,
  sceneCanvasArrangementDocumentSchema as currentArrangementDocumentSchema,
  sceneCanvasArrangementFormatProbeSchema
} from '@main/scenes/canvas/SceneCanvasArrangementDocument'
import { toArrangementVersion } from '@main/scenes/canvas/sceneCanvasArrangementReadFacts'
import { currentDocumentToModel } from '@main/scenes/canvas/sceneArrangementCurrentMapping'
import { arrangementPath } from '@infrastructure/scene-canvas/sceneCanvasPaths'
import { projectInputSourceDocumentSchema } from '@main/project-files/ProjectInputSourceDocument'
import {
  documentBodyPath,
  encodeStorageKey,
  sourceDescriptorPath
} from '@main/project-files/projectFileStorage'
import {
  withProjectFileRead,
  type ProjectFileReadWindow
} from '@main/project-files/reading/ProjectFileReadWindow'
import { parseJsonDocumentContent } from '@main/storage/jsonDocument'
import { sourceLocationSchema } from '@main/scenes/generation/run/executionDocument'
import { assembleInputs, type LoadedSource } from '@main/scenes/generation/start/inputAssembly'
export type SceneGenerationRegistration = {
  source: SceneSourceLocation
}

type CanvasArrangementMigrationDependency = {
  ensureCurrent(input: {
    projectId: string
    directory: string
    sceneId: string
    canvasId: string
    trigger: 'generation'
  }): Promise<unknown>
}

export class FileSceneInputGateway implements SceneInputGateway {
  private readonly registrations: readonly SceneGenerationRegistration[]

  constructor(
    registrations: readonly SceneGenerationRegistration[],
    private readonly migration: CanvasArrangementMigrationDependency,
    private readonly production?: SceneGenerationProductionContext
  ) {
    this.registrations = registrations.map((item) => {
      const source = sourceLocationSchema.safeParse(item.source)
      if (!source.success) {
        throw new AppException({
          code: ErrorCodes.invalidRequest,
          msg: '场景生成登记输入格式无效',
          cause: source.error
        })
      }
      return { source: source.data }
    })
  }

  async locateScene(scene: { projectId: string; sceneId: string }): Promise<SceneSourceLocation> {
    const registration = this.registrations.find(
      (item) => item.source.projectId === scene.projectId && item.source.sceneId === scene.sceneId
    )
    if (registration) {
      await resolveContained(
        registration.source.projectRoot,
        `${registration.source.sceneDirectory}/${registration.source.entryFile}`
      )
      return structuredClone(registration.source)
    }
    if (!this.production) {
      throw new AppException({ code: ErrorCodes.invalidRequest, msg: '当前工程场景未登记' })
    }
    return structuredClone(await this.production.resolveRegisteredScene(scene))
  }

  async readInputs(
    source: SceneSourceLocation,
    selection: SceneInputSelection
  ): Promise<SceneGenerationInputs> {
    const located = await this.locateScene(source)
    if (located.projectRoot !== source.projectRoot) {
      throw new AppException({ code: ErrorCodes.forbidden, msg: '输入工程归属不匹配' })
    }
    try {
      await this.migration.ensureCurrent({
        projectId: located.projectId,
        directory: located.projectRoot,
        sceneId: located.sceneId,
        canvasId: selection.canvasId,
        trigger: 'generation'
      })
    } catch {}
    return withProjectFileRead(source.projectRoot, source.projectId, async (window) => {
      const current = await readArrangement(window, source.sceneId, selection.canvasId)
      const sources = await readCardSources(window, source.projectRoot, current.arrangement.cards)
      return assembleInputs(
        current.arrangement,
        current.arrangementVersion,
        sources,
        selection.confirmedControls
      )
    })
  }
}

async function readArrangement(
  window: ProjectFileReadWindow,
  sceneId: string,
  canvasId: string
): Promise<{ arrangement: SceneCanvasArrangement; arrangementVersion: string }> {
  if (sceneId.trim() === '' || canvasId.trim() === '') {
    throw new AppException({ code: ErrorCodes.invalidRequest, msg: '画布身份不能为空' })
  }
  const relativePath = arrangementPath(sceneId, canvasId)
  const file = await window.readOptionalUnboundedText(relativePath)
  if (file === null) {
    throw new AppException({ code: ErrorCodes.invalidRequest, msg: '已保存编排不存在' })
  }
  const value = parseJsonDocumentContent(file.text, {
    code: SceneCanvasErrorCodes.contentDamaged,
    msg: '编排内容损坏'
  })
  const probe = sceneCanvasArrangementFormatProbeSchema.safeParse(value)
  if (!probe.success || typeof probe.data.formatVersion !== 'number') {
    throw new AppException({
      code: SceneCanvasErrorCodes.contentDamaged,
      msg: '编排内容损坏'
    })
  }
  if (probe.data.formatVersion !== SCENE_CANVAS_ARRANGEMENT_FORMAT_VERSION) {
    throw new AppException({
      code: SceneCanvasErrorCodes.unsupportedFormat,
      msg: '编排格式不受支持'
    })
  }
  const parsed = currentArrangementDocumentSchema.safeParse(value)
  if (!parsed.success) {
    throw new AppException({
      code: SceneCanvasErrorCodes.contentDamaged,
      msg: '编排内容损坏',
      cause: parsed.error
    })
  }
  assertArrangementOwnership(parsed.data, window, sceneId, canvasId)
  const arrangement = currentDocumentToModel(parsed.data)
  try {
    validateSceneCanvasArrangement(arrangement, { promptReferences: false })
  } catch (error) {
    throw new AppException({
      code: SceneCanvasErrorCodes.contentDamaged,
      msg: '编排内容损坏',
      cause: error
    })
  }
  return {
    arrangement,
    arrangementVersion: toArrangementVersion(window.projectId, sceneId, canvasId, file.digest)
  }
}

function assertArrangementOwnership(
  document: { projectId: string; sceneId: string; canvasId: string },
  window: ProjectFileReadWindow,
  sceneId: string,
  canvasId: string
): void {
  if (
    document.projectId !== window.projectId ||
    document.sceneId !== sceneId ||
    document.canvasId !== canvasId
  ) {
    throw new AppException({
      code: SceneCanvasErrorCodes.ownershipMismatch,
      msg: '工程文件归属不匹配'
    })
  }
}

async function readCardSources(
  window: ProjectFileReadWindow,
  projectRoot: string,
  cards: readonly SceneCanvasCard[]
): Promise<ReadonlyMap<string, LoadedSource>> {
  const loaded = new Map<string, LoadedSource>()
  for (const card of cards) {
    if (
      card.kind !== 'document' &&
      card.kind !== 'image' &&
      card.kind !== 'audio' &&
      card.kind !== 'video'
    ) {
      continue
    }
    const existing = loaded.get(card.sourceId)
    if (existing) {
      assertSourceMatchesCard(existing, card.kind)
      continue
    }
    const source = await readSource(window, projectRoot, card.sourceId)
    assertSourceMatchesCard(source, card.kind)
    loaded.set(card.sourceId, source)
  }
  return loaded
}

function assertSourceMatchesCard(source: LoadedSource, kind: SceneCanvasCard['kind']): void {
  const expected =
    kind === 'document'
      ? 'document'
      : kind === 'image'
        ? 'image'
        : kind === 'audio'
          ? 'audio'
          : 'video'
  const actual = source.kind === 'document' ? 'document' : source.fileType
  if (actual !== expected) {
    throw new AppException({
      code: ErrorCodes.invalidRequest,
      msg: '素材的真实类型与用途不符或无法识别'
    })
  }
}

async function readSource(
  window: ProjectFileReadWindow,
  projectRoot: string,
  sourceId: string
): Promise<LoadedSource> {
  const descriptor = await window.readOptionalText(sourceDescriptorPath(sourceId))
  if (descriptor === null) {
    throw new AppException({ code: ErrorCodes.invalidRequest, msg: '选择的创作输入不存在' })
  }
  let value: unknown
  try {
    value = parseJsonDocumentContent(descriptor.text, {
      code: ProjectFileErrorCodes.contentDamaged,
      msg: '工程文件内容损坏'
    })
  } catch (error) {
    if (error instanceof AppException) throw error
    throw new AppException({
      code: ErrorCodes.invalidRequest,
      msg: '素材文件无法读取',
      cause: error
    })
  }
  const document = projectInputSourceDocumentSchema.safeParse(value)
  if (
    !document.success ||
    document.data.projectId !== window.projectId ||
    document.data.sourceId !== sourceId
  ) {
    throw new AppException({ code: ErrorCodes.invalidRequest, msg: '素材文件无法读取' })
  }
  if (document.data.content.kind === 'document') {
    const extension = document.data.content.importFormat === 'markdown' ? 'md' : 'txt'
    if (document.data.content.bodyFile !== `${encodeStorageKey(sourceId)}.${extension}`) {
      throw new AppException({ code: ErrorCodes.invalidRequest, msg: '素材文件无法读取' })
    }
    const bodyFile = await window.readOptionalBytes(documentBodyPath(sourceId, extension))
    if (bodyFile === null) {
      throw new AppException({ code: ErrorCodes.invalidRequest, msg: '素材文件无法读取' })
    }
    let body: string
    try {
      body = new TextDecoder('utf-8', { fatal: true }).decode(bodyFile.bytes)
    } catch (error) {
      throw new AppException({
        code: ErrorCodes.invalidRequest,
        msg: '素材文件无法读取',
        cause: error
      })
    }
    return {
      kind: 'document',
      sourceId,
      body,
      topics: document.data.content.topics
    }
  }
  await resolveContained(projectRoot, document.data.content.mediaPath)
  const bytes = await window.readOptionalBytes(document.data.content.mediaPath)
  if (bytes === null) {
    throw new AppException({ code: ErrorCodes.invalidRequest, msg: '素材文件无法读取' })
  }
  const identification = await identifyMediaFormat(bytes.bytes)
  const category = identification.supported ? identification.category : undefined
  if (category !== document.data.content.fileType) {
    throw new AppException({
      code: ErrorCodes.invalidRequest,
      msg: `素材“${document.data.content.name}”的真实类型与用途不符或无法识别`
    })
  }
  return {
    kind: 'asset',
    sourceId,
    relativePath: document.data.content.mediaPath,
    fileType: document.data.content.fileType
  }
}
