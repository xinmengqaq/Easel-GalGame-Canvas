import type { LoggerGateway } from '@main/logging/LoggerGateway'
import type { VersionOperationRecordReadPort } from '@main/project-versioning/contracts'
import type { ManageProjectVersioning } from '@main/project-versioning/ManageProjectVersioning'
import type { ScenePreviewSourceGateway } from '@main/scenes/preview/source'
import type {
  ChooseSceneExportDirectory,
  ExportSavedScene,
  ReadLatestSavedSceneVersion,
  SavedSceneVersion,
  SceneExportDirectoryChoice,
  SceneExportResult
} from '@shared/scene-export'

import {
  createSceneExportDestinations,
  type SceneExportDestinations,
  type SceneLocationResolver
} from './destination'
import { createExportSavedScene } from './export'
import { TerreWindowsScenePackager, type WindowsScenePackager } from './packaging/packager'
import { createSavedSceneReader, type SavedSceneReader } from './source'
import { createLatestSavedSceneVersionReader } from './versions'

export type SceneExportApplication = {
  exportSavedScene(request: ExportSavedScene): Promise<SceneExportResult>
  readLatestSavedSceneVersion(
    request: ReadLatestSavedSceneVersion
  ): Promise<SavedSceneVersion | null>
  chooseSceneExportDirectory(
    request: ChooseSceneExportDirectory
  ): Promise<SceneExportDirectoryChoice>
}

export type SceneExportApplicationDependencies = {
  readonly userDirectory: string
  readonly versioning: ManageProjectVersioning
  readonly records: VersionOperationRecordReadPort
  readonly sources: ScenePreviewSourceGateway
  readonly chooseDirectory: () => Promise<string | null>
  readonly resolveScene: SceneLocationResolver
  readonly logger: LoggerGateway
  readonly protectedRoots?: readonly string[]
  readonly now?: () => number
  /** 仅测试替换打包器；生产使用真实 Terre Windows 打包。 */
  readonly packager?: WindowsScenePackager
  /** 仅测试替换来源读取；生产从预览和版本公开事实读取。 */
  readonly readSavedScene?: SavedSceneReader
  /** 仅测试替换目的地状态与解析；生产使用真实主进程目录登记。 */
  readonly destinations?: SceneExportDestinations
}

/**
 * 组合导出、可导出正式版本查询和目录选择。
 * 导出只消费预览与版本公开事实，不另算保存结论。
 */
export function createSceneExportApplication(
  deps: SceneExportApplicationDependencies
): SceneExportApplication {
  const destinations =
    deps.destinations ??
    createSceneExportDestinations({
      userDirectory: deps.userDirectory,
      chooseDirectory: deps.chooseDirectory,
      resolveScene: deps.resolveScene,
      ...(deps.protectedRoots === undefined ? {} : { protectedRoots: deps.protectedRoots }),
      ...(deps.now === undefined ? {} : { now: deps.now })
    })
  const readSavedScene =
    deps.readSavedScene ??
    createSavedSceneReader({
      userDirectory: deps.userDirectory,
      versioning: deps.versioning,
      records: deps.records,
      sources: deps.sources
    })
  const packager =
    deps.packager ??
    new TerreWindowsScenePackager(deps.logger, deps.userDirectory, deps.protectedRoots ?? [])
  const latestSavedSceneVersion = createLatestSavedSceneVersionReader({
    userDirectory: deps.userDirectory,
    versioning: deps.versioning,
    records: deps.records,
    sources: deps.sources
  })

  return {
    exportSavedScene: createExportSavedScene({ readSavedScene, destinations, packager }),
    readLatestSavedSceneVersion: latestSavedSceneVersion,
    chooseSceneExportDirectory: destinations.chooseParentDirectory
  }
}
