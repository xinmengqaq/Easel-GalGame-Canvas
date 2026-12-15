export type SceneExportContentBasis = {
  readonly digest: string
  readonly parserVersion: string
  readonly engineVersion: string
}

/**
 * 导出绑定的正式版本引用。
 * 预览保存用自己的 requestId；生成提交用发起生成的 operationId 与正式提交标识。
 */
export type SceneExportVersionReference =
  | {
      readonly kind: 'preview-save'
      readonly requestId: string
    }
  | {
      readonly kind: 'generation-commit'
      readonly operationId: string
      readonly commitId: string
    }

/**
 * 导出目的地意向：只表达“工程默认位置”或“主进程保存过的目录选择”。
 * 表现层不携带绝对路径，避免绕过主进程选址。
 */
export type SceneExportDestinationChoice =
  | {
      readonly kind: 'workspace'
    }
  | {
      readonly kind: 'selected'
      readonly selectionId: string
    }

/**
 * 导出这一次已经保存成功的当前场景。
 * 请求只带场景身份、内容依据、正式版本引用和目的地意向，不带路径、命令、草稿或候选快照。
 * 身份字段直接列出，避免表现层经传输类型间接依赖领域模型。
 */
export type ExportSavedScene = {
  readonly projectId: string
  readonly sceneId: string
  readonly contentBasis: SceneExportContentBasis
  readonly versionReference: SceneExportVersionReference
  /**
   * 缺省等同工程默认位置。
   * 显式选择目录时只带主进程签发的 selectionId（10 分钟内可重试复用），不带路径。
   */
  readonly destination?: SceneExportDestinationChoice
}

/**
 * 选择导出父目录。
 * 请求只带工程与场景身份；打开哪个目录由主进程决定，不由表现层指定。
 */
export type ChooseSceneExportDirectory = {
  readonly projectId: string
  readonly sceneId: string
}

/**
 * 读取该工程该场景最新可导出的正式保存版本。
 * 请求只带工程与场景身份，不携带路径、内容或命令。
 */
export type ReadLatestSavedSceneVersion = {
  readonly projectId: string
  readonly sceneId: string
}

/**
 * 主进程完成目录选择后的结果。
 * `selected` 只签发 selectionId 供导出请求使用（10 分钟内可重试复用）；
 * 路径仅供界面展示，不回传到导出请求。
 */
export type SceneExportDirectoryChoice =
  | {
      readonly status: 'selected'
      readonly selectionId: string
      readonly directoryPath: string
    }
  | {
      readonly status: 'canceled'
    }

/**
 * 当前工程场景最新可导出的正式版本。
 * 只带可核对身份与内容依据，不暴露路径或编辑内容。
 */
export type SavedSceneVersion = {
  readonly versionReference: SceneExportVersionReference
  readonly revisionDigest: string
  readonly contentBasis: SceneExportContentBasis
}

export type WindowsScenePackage = {
  readonly executableName: 'WebGAL.exe'
  readonly directoryName: string
  readonly directoryPath: string
  readonly bytes: number
  readonly containsFixedEngine: true
  readonly entryRelativePath: string
  readonly contentBasis: SceneExportContentBasis
  readonly versionReference: SceneExportVersionReference
}

export type SceneExportResult =
  | { readonly status: 'exporting' }
  | { readonly status: 'succeeded'; readonly artifact: WindowsScenePackage }
  | { readonly status: 'failed'; readonly message: string }
  | {
      readonly status: 'unavailable'
      readonly reason: 'windowsPackagerUnavailable'
      readonly message: string
    }
