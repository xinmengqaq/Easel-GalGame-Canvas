import type {
  SceneExportDirectoryChoice,
  SavedSceneVersion,
  SceneExportResult
} from '@shared/scene-export'
import type { AjaxResult } from '@shared/result'
import {
  type IpcRequestHandler,
  type IpcRequestAccess,
  IpcExceptionHandler,
  createRequestHandler
} from '@main/ipc'
import type { SceneExportApplication } from '../application'
import {
  chooseSceneExportDirectorySchema,
  exportSavedSceneSchema,
  readLatestSavedSceneVersionSchema
} from './SceneExportRequestSchema'

export class SceneExportHandlers {
  private readonly handle: IpcRequestHandler

  constructor(
    private readonly sceneExport: SceneExportApplication,
    exceptions: IpcExceptionHandler
  ) {
    this.handle = createRequestHandler(exceptions)
  }

  exportSavedScene(
    input: unknown,
    access: IpcRequestAccess
  ): Promise<AjaxResult<SceneExportResult>> {
    return this.handle(exportSavedSceneSchema, input, access, '场景导出已返回', (request) =>
      this.sceneExport.exportSavedScene(request)
    )
  }

  readLatestSavedSceneVersion(
    input: unknown,
    access: IpcRequestAccess
  ): Promise<AjaxResult<SavedSceneVersion | null>> {
    return this.handle(
      readLatestSavedSceneVersionSchema,
      input,
      access,
      '最新可导出正式版本已返回',
      (request) => this.sceneExport.readLatestSavedSceneVersion(request)
    )
  }

  chooseSceneExportDirectory(
    input: unknown,
    access: IpcRequestAccess
  ): Promise<AjaxResult<SceneExportDirectoryChoice>> {
    return this.handle(
      chooseSceneExportDirectorySchema,
      input,
      access,
      '导出位置选择已返回',
      (request) => this.sceneExport.chooseSceneExportDirectory(request)
    )
  }
}
