import { WEBGAL_AUDITED_VERSION } from '@main/config/WebgalVersion'
import { OPERATION_ID_PATTERN } from '@shared/operationId'
import type {
  ExportSavedScene,
  SceneExportDestinationChoice,
  SceneExportResult,
  SceneExportVersionReference,
  WindowsScenePackage
} from '@shared/scene-export'

import type { SceneExportDestination, SceneExportDestinations } from './destination'
import {
  SceneExportErrorCodes,
  rejectedInput,
  sceneExportErrorMessages,
  sceneExportException
} from './errors'
import type { WindowsScenePackageResult, WindowsScenePackager } from './packaging/packager'
import type { SavedSceneExportSource, SavedSceneReader } from './source'
import { sameSceneExportVersion, sceneExportVersionKey } from './version'

export type ExportSavedSceneDependencies = {
  readonly readSavedScene: SavedSceneReader
  readonly destinations: SceneExportDestinations
  readonly packager: WindowsScenePackager
}

export type ExportSavedSceneAction = (request: ExportSavedScene) => Promise<SceneExportResult>

/**
 * 导出一次已保存场景。
 * 同一工程、场景、内容摘要、版本引用和目的地共享一次运行；成功后缓存产物，
 * 再次导出先回真实目录核对，不返回过期成功。
 */
export function createExportSavedScene(deps: ExportSavedSceneDependencies): ExportSavedSceneAction {
  const completed = new Map<string, WindowsScenePackage>()
  const running = new Map<string, Promise<SceneExportResult>>()

  async function artifactStillCurrent(
    source: SavedSceneExportSource,
    destination: SceneExportDestination,
    artifact: WindowsScenePackage
  ): Promise<boolean> {
    try {
      return await deps.packager.verifyWindowsScene(source, destination, artifact)
    } catch {
      return false
    }
  }

  async function packageSaved(
    identity: string,
    source: SavedSceneExportSource,
    destination: SceneExportDestination
  ): Promise<SceneExportResult> {
    const packaged = await deps.packager.packageWindowsScene(source, destination)
    if (packaged.status === 'succeeded') {
      const artifact = packaged.artifact
      const matches =
        artifact.executableName === 'WebGAL.exe' &&
        artifact.bytes > 0 &&
        artifact.containsFixedEngine &&
        artifact.entryRelativePath === source.entryRelativePath &&
        artifact.contentBasis.digest === source.contentBasis.digest &&
        sameSceneExportVersion(artifact.versionReference, source.versionReference)
      if (!matches)
        return {
          status: 'failed',
          message: sceneExportErrorMessages[SceneExportErrorCodes.exportFailed]
        }
      completed.set(identity, artifact)
      return { status: 'succeeded', artifact }
    }
    return exportResult(packaged)
  }

  return async (request) => {
    rejectForeignInput(request)
    const destinationIntent = destinationOf(request.destination)
    const source = await deps.readSavedScene(request)
    if (
      source.contentBasis.digest !== request.contentBasis.digest ||
      !sameSceneExportVersion(source.versionReference, request.versionReference)
    ) {
      throw sceneExportException(SceneExportErrorCodes.savedContentMismatch)
    }
    const destination = await deps.destinations.resolveDestination(source.scene, destinationIntent)
    const identity = JSON.stringify({
      projectId: source.scene.projectId,
      sceneId: source.scene.sceneId,
      digest: source.contentBasis.digest,
      version: sceneExportVersionKey(source.versionReference),
      destination: `${destination.kind}\u0000${destination.parentDirectory}`
    })
    const previous = completed.get(identity)
    if (previous && (await artifactStillCurrent(source, destination, previous))) {
      return { status: 'succeeded', artifact: previous }
    }
    if (previous) completed.delete(identity)
    const current = running.get(identity)
    if (current) return current
    const task = packageSaved(identity, source, destination)
    running.set(identity, task)
    try {
      return await task
    } finally {
      running.delete(identity)
    }
  }
}

const allowedKeys: Record<string, true> = {
  projectId: true,
  sceneId: true,
  contentBasis: true,
  versionReference: true,
  destination: true
}

const commitIdPattern = /^[0-9a-f]{40}$/u
const selectionIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u

function destinationOf(
  destination: SceneExportDestinationChoice | undefined
): SceneExportDestinationChoice {
  if (destination === undefined) return { kind: 'workspace' }
  if (typeof destination !== 'object' || destination === null) {
    throw rejectedInput()
  }
  const keys = Object.keys(destination)
  if (destination.kind === 'workspace') {
    if (keys.length !== 1 || !keys.includes('kind')) throw rejectedInput()
    return { kind: 'workspace' }
  }
  if (destination.kind === 'selected') {
    if (
      keys.length !== 2 ||
      !keys.includes('kind') ||
      !keys.includes('selectionId') ||
      !selectionIdPattern.test(destination.selectionId)
    ) {
      throw rejectedInput()
    }
    return { kind: 'selected', selectionId: destination.selectionId }
  }
  throw rejectedInput()
}

function rejectForeignInput(request: ExportSavedScene): void {
  const basis = request.contentBasis
  if (typeof basis !== 'object' || basis === null) throw rejectedInput()
  const foreign = Object.keys(request).find((key) => allowedKeys[key] !== true)
  const basisForeign = Object.keys(basis).find(
    (key) => key !== 'digest' && key !== 'parserVersion' && key !== 'engineVersion'
  )
  if (
    request.projectId.trim() === '' ||
    request.sceneId.trim() === '' ||
    foreign !== undefined ||
    basisForeign !== undefined ||
    invalidReference(request.versionReference) ||
    basis.digest.trim() === '' ||
    basis.parserVersion !== WEBGAL_AUDITED_VERSION ||
    basis.engineVersion !== WEBGAL_AUDITED_VERSION
  ) {
    throw rejectedInput()
  }
}

/** 版本引用只接受两种已知形状；未知 kind、额外字段或空身份都拒绝。 */
function invalidReference(reference: SceneExportVersionReference): boolean {
  if (typeof reference !== 'object' || reference === null) return true
  const keys = Object.keys(reference)
  if (reference.kind === 'preview-save') {
    return (
      keys.length !== 2 ||
      !keys.includes('kind') ||
      !keys.includes('requestId') ||
      reference.requestId.trim() === ''
    )
  }
  if (reference.kind === 'generation-commit') {
    return (
      keys.length !== 3 ||
      !keys.includes('operationId') ||
      !keys.includes('commitId') ||
      !OPERATION_ID_PATTERN.test(reference.operationId) ||
      !commitIdPattern.test(reference.commitId)
    )
  }
  return true
}

function exportResult(
  packaged: Exclude<WindowsScenePackageResult, { status: 'succeeded' }>
): SceneExportResult {
  if (packaged.status === 'unavailable') {
    return { status: 'unavailable', reason: packaged.reason, message: packaged.message }
  }
  return { status: 'failed', message: packaged.message }
}
