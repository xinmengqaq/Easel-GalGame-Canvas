import type {
  ChooseSceneExportDirectory,
  ExportSavedScene,
  ReadLatestSavedSceneVersion,
  SceneExportDirectoryChoice,
  SavedSceneVersion,
  SceneExportResult
} from '@shared/scene-export'
import type { AjaxResult } from '@shared/result'
import { communicationFailureResult } from './communicationFailure'
import {
  parseLatestSavedSceneVersionResult,
  parseSceneExportDirectoryChoiceResult,
  parseSceneExportResult
} from './SceneExportResponseSchema'

import type { DesktopBridge } from './DesktopBridge'

export class SceneExportClient {
  constructor(private readonly bridge: DesktopBridge) {}

  async exportSavedScene(request: ExportSavedScene): Promise<AjaxResult<SceneExportResult>> {
    try {
      return (
        parseSceneExportResult(await this.bridge.exportSavedScene(request)) ??
        communicationFailureResult()
      )
    } catch {
      return communicationFailureResult()
    }
  }

  /** 读取该工程该场景最新可导出的正式保存版本；没有时为 null。 */
  async readLatestSavedSceneVersion(
    request: ReadLatestSavedSceneVersion
  ): Promise<AjaxResult<SavedSceneVersion | null>> {
    try {
      return (
        parseLatestSavedSceneVersionResult(
          await this.bridge.readLatestSavedSceneVersion(request)
        ) ?? communicationFailureResult()
      )
    } catch {
      return communicationFailureResult()
    }
  }

  /** 打开主进程目录选择器；取消返回 canceled，选中只回传 selectionId。 */
  async chooseSceneExportDirectory(
    request: ChooseSceneExportDirectory
  ): Promise<AjaxResult<SceneExportDirectoryChoice>> {
    try {
      return (
        parseSceneExportDirectoryChoiceResult(
          await this.bridge.chooseSceneExportDirectory(request)
        ) ?? communicationFailureResult()
      )
    } catch {
      return communicationFailureResult()
    }
  }
}
