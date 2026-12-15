import type { VersionOperationRecordReadPort } from '@main/project-versioning/contracts'
import type { ManageProjectVersioning } from '@main/project-versioning/ManageProjectVersioning'
import type { ScenePreviewSourceGateway } from '@main/scenes/preview/source'
import type { LoggerGateway } from '@main/logging/LoggerGateway'
import {
  createSceneExportApplication,
  type SceneExportApplication
} from '@main/scenes/export/application'
import { RegisteredSceneLocationResolver } from '@main/scenes/RegisteredSceneLocationResolver'
import { LocalProjectListQueryGateway } from '@main/projects/adapters/LocalProjectListQueryGateway'
import { LocalProjectStorageGateway } from '@main/projects/adapters/LocalProjectStorageGateway'

export type SceneExportBootstrapOptions = {
  readonly userDirectory: string
  readonly logger: LoggerGateway
  readonly versioning: ManageProjectVersioning
  readonly versionRecords: VersionOperationRecordReadPort
  readonly sources: ScenePreviewSourceGateway
  /** 主进程系统目录选择器；取消返回 null。浏览器开发模式注入系统命令实现。 */
  readonly chooseDirectory: () => Promise<string | null>
  /** 应用安装、资源或用户状态目录；不得被选作导出父目录。 */
  readonly protectedRoots?: readonly string[]
}

/** 装配已保存场景导出、最新可导出正式版本查询与目录选择。不创建页面。 */
export function createSceneExport(options: SceneExportBootstrapOptions): SceneExportApplication {
  const locations = new RegisteredSceneLocationResolver(
    new LocalProjectListQueryGateway(options.userDirectory),
    new LocalProjectStorageGateway()
  )
  return createSceneExportApplication({
    userDirectory: options.userDirectory,
    logger: options.logger,
    versioning: options.versioning,
    records: options.versionRecords,
    sources: options.sources,
    chooseDirectory: options.chooseDirectory,
    resolveScene: (scene) => locations.resolveRegisteredScene(scene),
    ...(options.protectedRoots === undefined ? {} : { protectedRoots: options.protectedRoots })
  })
}
