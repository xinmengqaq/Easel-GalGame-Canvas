import { createHash } from 'node:crypto'
import { homedir } from 'node:os'
import path from 'node:path'

import { AppException } from '@common/errors/AppException'
import { errorFacts } from '@shared/errorFacts'
import type { LoggerGateway } from '@main/logging/LoggerGateway'
import type { WindowsScenePackage } from '@shared/scene-export'

import {
  EXPORT_STAGING_PREFIX,
  validateParentDirectory,
  type SceneExportDestination
} from '../destination'
import {
  SceneExportErrorCodes,
  foreignFilesError,
  sceneExportErrorMessages,
  sceneExportException
} from '../errors'
import type { SavedSceneExportSource } from '../source'
import { sameSceneExportVersion, sceneExportVersionKey } from '../version'
import { assembleOfficialWindowsExport } from './assemble'
import { exportFs } from './exportFs'
import { assertSourceUnchanged, currentSourceAssets, inspectExistingExport } from './manifest'
import {
  cleanupStaging,
  directoryIdentity,
  publishWindowsExport,
  sameDirectoryIdentity
} from './publish'
import { locateOfficialRelease } from './template'

const { mkdtemp, stat } = exportFs.promises

const SAFE_DIAGNOSTIC_NAME = /^[A-Z][A-Za-z0-9_.]{0,63}$/u

type PackagingStage = 'preparing-staging' | 'assembling' | 'publishing' | 'verifying'

export type WindowsScenePackageResult =
  | { readonly status: 'succeeded'; readonly artifact: WindowsScenePackage }
  | { readonly status: 'failed'; readonly message: string }
  | {
      readonly status: 'unavailable'
      readonly reason: 'windowsPackagerUnavailable'
      readonly message: string
    }

export type WindowsScenePackager = {
  /**
   * 调用已锁定的 Windows 桌面打包入口，把产物发布到目的地父目录下的场景子目录。
   * 已有同版本归属产物时校验后复用；同名无归属目录不覆盖。
   * 没有真实入口时返回不可用，不生成网页包或假可执行文件。
   */
  packageWindowsScene(
    source: SavedSceneExportSource,
    destination: SceneExportDestination
  ): Promise<WindowsScenePackageResult>

  /**
   * 校验缓存中的产物仍完整、归属本次版本和目的地。
   * 返回 false 时调用方必须重新打包，不能把旧结果当成成功。
   */
  verifyWindowsScene(
    source: SavedSceneExportSource,
    destination: SceneExportDestination,
    artifact: WindowsScenePackage
  ): Promise<boolean>
}

/**
 * 按 Terre `exportGame(gameName, 'electron-windows')` 组装当前已保存场景。
 * 官方模板未校验通过时返回不可用，不调用 electron-builder，也不生成假可执行文件。
 * 产物发布到目的地父目录下的 `scene-<版本摘要>`；父目录永不被删除。
 */
export class TerreWindowsScenePackager implements WindowsScenePackager {
  constructor(
    private readonly logger: LoggerGateway,
    private readonly userDirectory = path.join(homedir(), '.opengalgame'),
    private readonly protectedRoots: readonly string[] = []
  ) {}

  async packageWindowsScene(
    source: SavedSceneExportSource,
    destination: SceneExportDestination
  ): Promise<WindowsScenePackageResult> {
    if (process.platform !== 'win32') return unavailable()
    const directoryName = sceneExportDirectoryName(source)
    let stage: PackagingStage = 'preparing-staging'
    try {
      const parentDirectory = await this.authorizedParentDirectory(destination, true)
      const parentIdentity = await directoryIdentity(parentDirectory)
      const outputRoot = path.join(parentDirectory, directoryName)
      const currentAssets = await currentSourceAssets(source, destination.projectRoot)
      const existing = await inspectExistingExport(outputRoot, source, directoryName, currentAssets)
      if (existing === 'valid') return await succeededArtifact(outputRoot, source, directoryName)
      if (existing === 'foreign') throw foreignFilesError()
      if (existing === 'conflict') {
        throw sceneExportException(SceneExportErrorCodes.destinationConflict)
      }
      const release = await locateOfficialRelease(this.userDirectory)
      if (!release) return unavailable()
      const staging = await mkdtemp(path.join(parentDirectory, EXPORT_STAGING_PREFIX))
      const stagingIdentity = await directoryIdentity(staging)
      try {
        stage = 'assembling'
        const sourceAssets = await assembleOfficialWindowsExport(
          release,
          staging,
          source,
          destination.projectRoot
        )
        stage = 'publishing'
        const recheckedParent = await this.authorizedParentDirectory(destination, false)
        const recheckedIdentity = await directoryIdentity(recheckedParent)
        if (
          !samePath(recheckedParent, parentDirectory) ||
          !sameDirectoryIdentity(parentIdentity, recheckedIdentity)
        ) {
          throw sceneExportException(
            SceneExportErrorCodes.destinationRejected,
            '导出位置在打包期间发生变化，请重新选择'
          )
        }
        const verifiedAssets = await assertSourceUnchanged(
          source,
          destination.projectRoot,
          sourceAssets
        )
        await publishWindowsExport(staging, parentDirectory, directoryName, source, sourceAssets)
        stage = 'verifying'
        if (
          (await inspectExistingExport(outputRoot, source, directoryName, verifiedAssets)) !==
          'valid'
        ) {
          throw new Error('exported artifact verification failed')
        }
      } finally {
        await cleanupStaging(staging, parentDirectory, parentIdentity, stagingIdentity)
      }
      return await succeededArtifact(outputRoot, source, directoryName)
    } catch (error) {
      if (error instanceof AppException) throw error
      this.recordPackagingFailure(stage, error)
      return failed()
    }
  }

  async verifyWindowsScene(
    source: SavedSceneExportSource,
    destination: SceneExportDestination,
    artifact: WindowsScenePackage
  ): Promise<boolean> {
    if (
      artifact.executableName !== 'WebGAL.exe' ||
      artifact.bytes <= 0 ||
      !artifact.containsFixedEngine ||
      artifact.entryRelativePath !== source.entryRelativePath ||
      artifact.contentBasis.digest !== source.contentBasis.digest ||
      !sameSceneExportVersion(artifact.versionReference, source.versionReference)
    ) {
      return false
    }
    const directoryName = sceneExportDirectoryName(source)
    if (artifact.directoryName !== directoryName) return false
    let parentDirectory: string
    try {
      parentDirectory = await this.authorizedParentDirectory(destination, false)
    } catch {
      return false
    }
    const expected = path.join(parentDirectory, directoryName)
    if (!samePath(artifact.directoryPath, expected)) return false
    try {
      const executable = await stat(path.join(expected, 'WebGAL.exe'))
      if (!executable.isFile() || executable.size !== artifact.bytes) return false
      const currentAssets = await currentSourceAssets(source, destination.projectRoot)
      return (
        (await inspectExistingExport(expected, source, directoryName, currentAssets)) === 'valid'
      )
    } catch {
      return false
    }
  }

  /**
   * 发布或复用前复核目的地：必须是授权时的真实普通目录，workspace 只能是当前工程
   * 的 `exports`，显式选择仍不得落入工程权威子树、用户状态或受保护根。
   */
  private async authorizedParentDirectory(
    destination: SceneExportDestination,
    createWorkspace: boolean
  ): Promise<string> {
    if (!path.isAbsolute(destination.parentDirectory)) {
      throw sceneExportException(SceneExportErrorCodes.destinationRejected)
    }
    if (destination.kind === 'workspace') {
      if (createWorkspace) {
        try {
          await exportFs.promises.mkdir(destination.parentDirectory, { recursive: true })
        } catch {
          throw sceneExportException(
            SceneExportErrorCodes.destinationRejected,
            '无法创建工程导出目录，请检查工程文件权限'
          )
        }
      }
    }
    let resolved: string
    try {
      resolved = await validateParentDirectory(
        destination.parentDirectory,
        destination.projectRoot,
        this.userDirectory,
        this.protectedRoots,
        { allowProjectRootChild: destination.kind === 'workspace' }
      )
    } catch (error) {
      if (error instanceof AppException) throw error
      throw sceneExportException(
        SceneExportErrorCodes.destinationRejected,
        '所选文件夹不可用，请重新选择'
      )
    }
    if (!samePath(resolved, destination.parentDirectory)) {
      throw sceneExportException(
        SceneExportErrorCodes.destinationRejected,
        '导出位置的真实路径已变化，请重新选择'
      )
    }
    if (destination.kind === 'workspace') {
      const expected = path.join(destination.projectRoot, 'exports')
      const expectedRealPath = await realpathOrResolve(expected)
      if (!samePath(resolved, expectedRealPath)) {
        throw sceneExportException(
          SceneExportErrorCodes.destinationRejected,
          '工程导出目录不属于当前工程，请重新打开工程'
        )
      }
    }
    return resolved
  }

  private recordPackagingFailure(stage: PackagingStage, error: unknown): void {
    try {
      const facts = errorFacts(error)
      const failure = packagingFailureOf(error)
      const causeNames = facts.causeNames.filter((name) => SAFE_DIAGNOSTIC_NAME.test(name))
      this.logger.error('Windows 场景导出打包失败', {
        stage,
        errorCode: SceneExportErrorCodes.exportFailed,
        category: failure.category,
        ...(facts.errorName !== undefined && SAFE_DIAGNOSTIC_NAME.test(facts.errorName)
          ? { errorName: facts.errorName }
          : {}),
        ...(causeNames.length > 0 ? { causeNames: causeNames.join(',') } : {}),
        ...(failure.codes.length > 0 ? { causeCodes: failure.codes.join(',') } : {}),
        ...(facts.statuses.length > 0 ? { statuses: facts.statuses.join(',') } : {})
      })
    } catch {
      // 日志出口失败不改变已经形成的失败结果；不删除父目录或归属不明产物。
    }
  }
}

function samePath(first: string, second: string): boolean {
  const left = path.resolve(first)
  const right = path.resolve(second)
  return process.platform === 'win32' ? left.toLowerCase() === right.toLowerCase() : left === right
}

async function realpathOrResolve(target: string): Promise<string> {
  try {
    return await exportFs.promises.realpath(target)
  } catch {
    return path.resolve(target)
  }
}

async function succeededArtifact(
  outputRoot: string,
  source: SavedSceneExportSource,
  directoryName: string
): Promise<WindowsScenePackageResult> {
  const executable = await stat(path.join(outputRoot, 'WebGAL.exe'))
  const asar = await stat(path.join(outputRoot, 'resources', 'app.asar'))
  if (!executable.isFile() || executable.size <= 0 || !asar.isFile() || asar.size <= 0) {
    throw new Error('exported artifact incomplete')
  }
  return {
    status: 'succeeded',
    artifact: {
      executableName: 'WebGAL.exe',
      directoryName,
      directoryPath: outputRoot,
      bytes: executable.size,
      containsFixedEngine: true,
      entryRelativePath: source.entryRelativePath,
      contentBasis: source.contentBasis,
      versionReference: source.versionReference
    }
  }
}

function unavailable(): WindowsScenePackageResult {
  return {
    status: 'unavailable',
    reason: 'windowsPackagerUnavailable',
    message: sceneExportErrorMessages[SceneExportErrorCodes.windowsPackagerUnavailable]
  }
}

function failed(): WindowsScenePackageResult {
  return {
    status: 'failed',
    message: sceneExportErrorMessages[SceneExportErrorCodes.exportFailed]
  }
}

export function sceneExportDirectoryName(source: SavedSceneExportSource): string {
  const digest = createHash('sha256')
    .update(
      `${source.scene.projectId}\0${source.scene.sceneId}\0${source.contentBasis.digest}\0${sceneExportVersionKey(source.versionReference)}`
    )
    .digest('hex')
  return `scene-${digest.slice(0, 16)}`
}

function packagingFailureOf(error: unknown): {
  readonly category:
    | 'systemTarMissing'
    | 'systemTarRemotePath'
    | 'pathMissing'
    | 'diskFull'
    | 'templateExtractionFailed'
    | 'packagingFailed'
  readonly codes: readonly string[]
} {
  const codes = new Set<string>()
  const seen = new Set<unknown>()
  let current: unknown = error
  while (
    current !== undefined &&
    current !== null &&
    typeof current === 'object' &&
    !seen.has(current)
  ) {
    seen.add(current)
    if ('code' in current) {
      const code: unknown = current.code
      if (typeof code === 'string' && /^[A-Z][A-Z0-9_]{0,31}$/u.test(code)) codes.add(code)
      else if (typeof code === 'number' && Number.isFinite(code)) codes.add(String(code))
    }
    current = 'cause' in current ? current.cause : undefined
  }
  const codesList = [...codes]
  const stderr = diagnosticStderr(error)
  const systemTar = isSystemTarFailure(error)
  if (codes.has('ENOSPC') || /No space left on device/iu.test(stderr)) {
    return { category: 'diskFull', codes: codesList }
  }
  if (codes.has('ENOENT')) {
    return { category: systemTar ? 'systemTarMissing' : 'pathMissing', codes: codesList }
  }
  if (systemTar && /(?:Cannot connect to|resolve failed)/iu.test(stderr)) {
    return { category: 'systemTarRemotePath', codes: codesList }
  }
  if (systemTar) return { category: 'templateExtractionFailed', codes: codesList }
  return { category: 'packagingFailed', codes: codesList }
}

function diagnosticStderr(error: unknown): string {
  if (typeof error !== 'object' || error === null || !('stderr' in error)) return ''
  return typeof error.stderr === 'string' ? error.stderr.slice(0, 4096) : ''
}

function isSystemTarFailure(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false
  const values: unknown[] = []
  if ('cmd' in error) values.push(error.cmd)
  if ('path' in error) values.push(error.path)
  if ('syscall' in error) values.push(error.syscall)
  return values.some(
    (value) => typeof value === 'string' && /(?:^|[\\/\s])tar(?:\.exe)?(?:[\s"']|$)/iu.test(value)
  )
}
