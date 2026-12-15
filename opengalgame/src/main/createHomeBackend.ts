import { app, dialog, shell, type BrowserWindow, type OpenDialogOptions } from 'electron'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'

import { createProjectServices } from './projects/create'
import { createSceneGeneration } from './scenes/generation/create'
import { diagnosticReference } from './scenes/generation/diagnosticHash'
import { createScenePreview } from './scenes/preview/create'
import { createSceneExport } from './scenes/export/create'
import { AppException } from '@common/errors/AppException'
import { ErrorCodes } from '@common/errors/ErrorCodes'
import { errorFacts } from '@shared/errorFacts'
import { createAppUpdate } from '@main/app-update/create'
import { registerAppUpdateIpc } from '@main/app-update/ipc'
import {
  diagnosticFactPayload,
  FAILURE_CAUSE_NAME,
  recordedFailureOf
} from '@main/scenes/generation/failureFacts'
import { assertUserDirectory } from './config/userDirectory'
import { createFileAppearanceActions } from '@main/appearance/file'
import { createAppearanceHandlers } from '@main/appearance/handlers'
import { registerAppearanceIpc } from '@main/appearance/ipc'
import { createConnectionSettings } from '@main/connections/create'
import { ConnectionSettingsHandlers, registerConnectionSettingsIpc } from '@main/connections/ipc'
import { AiProjectFileSystem } from '@infrastructure/ai/AiProjectFileSystem'
import { PinoLogger } from '@main/logging/PinoLogger'
import { GitCandidatePreviewGateway } from '@main/scenes/generation/interaction/previewGateway'
import { RegisteredSceneProductionContext } from '@main/scenes/generation/start/productionContext'
import { FileConfigurationGateway } from '@main/config/FileConfigurationGateway'
import { ElectronProjectFileChooser } from '@main/project-files/adapters/ElectronProjectFileChooser'
import { ElectronProjectFileDialogGateway } from '@main/projects/adapters/ElectronProjectFileDialogGateway'
import { registerProcessExceptionHandler } from '@main/runtime/ProcessExceptionHandler'
import { ElectronSecretCipher } from '@main/security/ElectronSecretCipher'
import { ProjectHandlers, registerProjectIpc } from '@main/projects/ipc'
import { IpcExceptionHandler } from '@main/ipc'
import { ProjectFilesHandlers } from '@main/project-files/ipc/handlers'
import { registerProjectFilesIpc } from '@main/project-files/ipc/register'
import { ProjectVersioningHandlers } from '@main/project-versioning/ipc/ProjectVersioningHandlers'
import { registerProjectVersioningIpc } from '@main/project-versioning/ipc/registerProjectVersioningIpc'
import { SceneCanvasHandlers } from '@main/scenes/canvas/ipc/handlers'
import { registerSceneCanvasIpc } from '@main/scenes/canvas/ipc/register'
import { SceneGenerationHandlers } from '@main/scenes/generation/ipc/SceneGenerationHandlers'
import { registerSceneGenerationIpc } from '@main/scenes/generation/ipc/registerSceneGenerationIpc'
import { ScenePreviewHandlers } from '@main/scenes/preview/ipc/ScenePreviewHandlers'
import { registerScenePreviewIpc } from '@main/scenes/preview/ipc/registerScenePreviewIpc'
import { SceneExportHandlers } from '@main/scenes/export/ipc/SceneExportHandlers'
import { registerSceneExportIpc } from '@main/scenes/export/ipc/registerSceneExportIpc'
import { createSystemPathHandlers } from '@main/system-path/system-path'
import { registerSystemPathIpc } from '@main/system-path/ipc'
import { WebgalRuntimeServer } from '@main/webgal/runtime/WebgalRuntimeServer'

export async function createHomeBackend(options: {
  getWindow: () => BrowserWindow | null
  rendererUrl: string
  userDirectory?: string
}): Promise<() => Promise<void>> {
  const userDirectory = assertUserDirectory(
    options.userDirectory ?? join(app.getPath('home'), '.opengalgame')
  )
  const config = new FileConfigurationGateway(
    join(userDirectory, 'runtime-config.json')
  ).getSnapshot()
  const logger = new PinoLogger(join(userDirectory, 'logs'), config)
  const detachProcess = registerProcessExceptionHandler(logger, () => app.exit(1))
  const projects = createProjectServices({
    userDirectory,
    dialogs: new ElectronProjectFileDialogGateway(options.getWindow, userDirectory),
    logger
  })
  const connections = createConnectionSettings({
    userDirectory,
    cipher: new ElectronSecretCipher(),
    timeoutMs: config.requestTimeoutMs
  })
  const exceptions = new IpcExceptionHandler(logger)
  const appearance = createAppearanceHandlers(
    createFileAppearanceActions(userDirectory, logger),
    exceptions
  )
  const require = createRequire(import.meta.url)
  const repositoryRoot = resolve(dirname(require.resolve('webgal-parser/package.json')), '../../..')
  const promptRoot = app.isPackaged
    ? join(app.getAppPath(), 'resources', 'ai', 'prompts')
    : join(repositoryRoot, 'opengalgame/resources/ai/prompts')
  const preview = new GitCandidatePreviewGateway(
    new AiProjectFileSystem(userDirectory),
    join(userDirectory, 'ai'),
    Date.now,
    undefined,
    undefined,
    { logger }
  )
  const generation = await createSceneGeneration({
    userStateRoot: userDirectory,
    promptRoot,
    loadSettings: () => connections.store.loadSettings(),
    dispatch: (job, identity) => {
      void job().catch((error: unknown) => {
        const facts = errorFacts(error)
        const category = error instanceof AppException ? error.diagnosticCategory : undefined
        const causeNames = facts.causeNames.filter((name) => FAILURE_CAUSE_NAME.test(name))
        const payload = diagnosticFactPayload({ ...facts, causeNames }, category)
        const diagnosticRef = payload ? diagnosticReference(payload) : undefined
        const recorded = recordedFailureOf(error)
        logger.error('场景生成后台任务失败', {
          operationId: identity.operationId,
          projectId: identity.projectId,
          errorCode: error instanceof AppException ? error.code : ErrorCodes.internalError,
          ...(facts.errorName ? { errorName: facts.errorName } : {}),
          ...(causeNames.length > 0 ? { causeNames: causeNames.join(',') } : {}),
          ...(facts.causeCodes.length > 0 ? { causeCodes: facts.causeCodes.join(',') } : {}),
          ...(facts.statuses.length > 0 ? { statuses: facts.statuses.join(',') } : {}),
          ...(diagnosticRef ? { diagnosticRef } : {}),
          ...(recorded?.diagnosticRef && recorded.diagnosticRef !== diagnosticRef
            ? { recordedDiagnosticRef: recorded.diagnosticRef }
            : {}),
          ...(category ? { category } : {}),
          ...(recorded?.category && recorded.category !== category
            ? { recordedCategory: recorded.category }
            : {})
        })
      })
    },
    publishProgress: () => undefined,
    versioning: projects.versioning,
    projects: projects.projects,
    render: {
      canvasVersions: projects.canvasVersions,
      saveArrangement: (request) => projects.sceneCanvas.saveSceneCanvasArrangement(request),
      readCurrentArrangement: (request) => projects.sceneCanvas.readSceneCanvasArrangement(request),
      production: new RegisteredSceneProductionContext(projects.sceneLocations),
      preview
    }
  })
  const appUpdate = await createAppUpdate({
    installAttemptPath: join(app.getPath('userData'), 'app-update', 'install-attempt.json'),
    logger,
    now: Date.now
  })
  const detachAppUpdateIpc = registerAppUpdateIpc({
    service: appUpdate.service,
    exceptions,
    getWindow: options.getWindow,
    rendererUrl: options.rendererUrl
  })
  const scenePreviewHost = new WebgalRuntimeServer({
    engineRoot: dirname(require.resolve('webgal-engine/package.json')),
    engineExtension: { autoStart: true }
  })
  const scenePreview = createScenePreview({
    userDirectory,
    versioning: projects.versioning,
    sessionLookup: preview,
    host: scenePreviewHost
  })
  const detachScenePreviewIpc = registerScenePreviewIpc({
    getWindow: options.getWindow,
    rendererUrl: options.rendererUrl,
    scenePreview: new ScenePreviewHandlers(
      scenePreview.currentScenePreview,
      scenePreview.candidatePreview,
      exceptions,
      preview
    )
  })
  const sceneExport = createSceneExport({
    userDirectory,
    logger,
    versioning: projects.versioning,
    versionRecords: projects.versionRecords,
    sources: scenePreview.currentScene.sources,
    chooseDirectory: () => chooseExportDirectory(options.getWindow),
    protectedRoots: [app.getPath('userData'), process.resourcesPath, app.getAppPath()]
  })
  const detachSceneExportIpc = registerSceneExportIpc({
    getWindow: options.getWindow,
    rendererUrl: options.rendererUrl,
    sceneExport: new SceneExportHandlers(sceneExport, exceptions)
  })
  const detachSystemPathIpc = registerSystemPathIpc({
    getWindow: options.getWindow,
    rendererUrl: options.rendererUrl,
    handlers: createSystemPathHandlers((absolutePath) => shell.openPath(absolutePath), exceptions)
  })

  if (
    !generation.launch ||
    !generation.renderQuery ||
    !generation.control ||
    !generation.candidatePreview
  ) {
    throw new AppException({ code: ErrorCodes.invalidConfig, msg: '场景生成应用服务未装配' })
  }
  const detachSceneGenerationIpc = registerSceneGenerationIpc({
    getWindow: options.getWindow,
    rendererUrl: options.rendererUrl,
    sceneGeneration: new SceneGenerationHandlers(
      {
        launch: generation.launch,
        renderQuery: generation.renderQuery,
        control: generation.control,
        history: generation.history,
        preview: generation.candidatePreview,
        generation: generation.generation
      },
      exceptions
    )
  })
  await projects.recovery.recoverIncompleteOperations()
  const detachSceneCanvasIpc = registerSceneCanvasIpc({
    getWindow: options.getWindow,
    rendererUrl: options.rendererUrl,
    sceneCanvas: new SceneCanvasHandlers(projects.sceneCanvas, exceptions)
  })
  const detachProjectFilesIpc = registerProjectFilesIpc({
    getWindow: options.getWindow,
    rendererUrl: options.rendererUrl,
    projectFiles: new ProjectFilesHandlers(
      projects.projectFiles,
      exceptions,
      new ElectronProjectFileChooser(options.getWindow)
    )
  })
  const detachVersioningIpc = registerProjectVersioningIpc({
    getWindow: options.getWindow,
    rendererUrl: options.rendererUrl,
    projectVersioning: new ProjectVersioningHandlers(projects.versioning, exceptions)
  })
  const projectHandlers = new ProjectHandlers(
    projects.projects,
    exceptions,
    async (projectId) => {
      try {
        const result = await generation.recovery.recoverCancelledProject(projectId)
        if (result.failed > 0)
          logger.warn('场景生成取消清理未完成', {
            projectId,
            stage: `cancelCleanupFailed:${result.failed}`
          })
      } catch (error) {
        // 打开工程已经成功；清理失败保持可重试，不用打开失败掩盖真实状态。
        logger.warn('场景生成取消清理失败', {
          projectId,
          errorCode: error instanceof AppException ? error.code : ErrorCodes.internalError
        })
      }
    }
  )
  const detachAppearanceIpc = registerAppearanceIpc({
    getWindow: options.getWindow,
    rendererUrl: options.rendererUrl,
    handlers: appearance
  })
  const detachSettingsIpc = registerConnectionSettingsIpc({
    getWindow: options.getWindow,
    rendererUrl: options.rendererUrl,
    connections: new ConnectionSettingsHandlers(connections.service, exceptions)
  })
  const detachIpc = registerProjectIpc({
    getWindow: options.getWindow,
    rendererUrl: options.rendererUrl,
    projects: projectHandlers
  })
  return async () => {
    detachAppUpdateIpc()
    detachSceneExportIpc()
    detachSystemPathIpc()
    detachScenePreviewIpc()
    detachSceneGenerationIpc()
    detachSceneCanvasIpc()
    detachProjectFilesIpc()
    detachVersioningIpc()
    detachAppearanceIpc()
    detachSettingsIpc()
    detachIpc()
    detachProcess()
    appUpdate.dispose()
    scenePreview.bridge.dispose()
    await scenePreviewHost.dispose()
    await generation.close()
    await projects.close()
    await logger.close()
  }
}

/**
 * 导出父目录只由主进程选择；用户取消返回 null，不创建目录、不保存选择。
 * 选择器允许新建文件夹，但返回的只是父目录，产物子目录由打包器创建。
 */
async function chooseExportDirectory(
  getWindow: () => BrowserWindow | null
): Promise<string | null> {
  const options: OpenDialogOptions = {
    title: '选择导出位置',
    buttonLabel: '选择此文件夹',
    properties: ['openDirectory', 'createDirectory']
  }
  const window = getWindow()
  const result = window
    ? await dialog.showOpenDialog(window, options)
    : await dialog.showOpenDialog(options)
  if (result.canceled || result.filePaths.length === 0) return null
  return result.filePaths[0] ?? null
}
