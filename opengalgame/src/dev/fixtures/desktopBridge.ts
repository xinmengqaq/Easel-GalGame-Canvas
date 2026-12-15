import type { AjaxResult } from '@shared/result'
import { ErrorCodes } from '@common/errors/ErrorCodes'
import type { LoggerGateway } from '@main/logging/LoggerGateway'
import type { DesktopBridge } from '@client/DesktopBridge'
import { type IpcRequestAccess, IpcExceptionHandler } from '@main/ipc'
import { readAppearance, saveAppearance } from '@main/appearance/appearance'
import { createAppearanceHandlers } from '@main/appearance/handlers'
import type { SceneGenerationRenderProgressEvent } from '@shared/sceneGenerationRender'
import type { AppearanceSettings } from '@shared/appearance'
import type {
  ConnectionSettingsInput,
  ConnectionSettings,
  ConnectionTest,
  ListModels,
  ModelList
} from '@shared/connections'
import type { VersionHistoryPage } from '@shared/project-versioning'

import { createFixtureProjectBridge } from './projectFixtureBridge'
import { createSceneGenerationFixture } from './sceneGenerationFixture'
import { createVersionHistoryFixture } from './versionHistoryFixture'
import { fixtureImportProjectFiles, fixtureListSources } from './workbenchCatalogFixture'
import { fixtureInspect, fixtureReadArrangement, fixtureReadSources } from './workbenchFixtures'

function fileOperationUnavailable(): AjaxResult<never> {
  return { code: ErrorCodes.forbidden, msg: '当前环境不能操作工程文件' }
}

function sceneCanvasUnavailable(): AjaxResult<never> {
  return { code: ErrorCodes.forbidden, msg: '当前环境不能操作场景画布' }
}

function sceneGenerationUnavailable(): AjaxResult<never> {
  return { code: ErrorCodes.forbidden, msg: '当前环境不支持场景生成' }
}

function versionHistoryUnavailable(): AjaxResult<never> {
  return { code: ErrorCodes.communicationFailed, msg: '当前环境不能读取作品历史' }
}

function scenePreviewUnavailable(): AjaxResult<never> {
  return { code: ErrorCodes.forbidden, msg: '当前环境不支持场景预览' }
}

function sceneExportUnavailable(): AjaxResult<never> {
  return { code: ErrorCodes.forbidden, msg: '当前环境不支持场景导出' }
}

function latestSavedSceneVersionUnavailable(): AjaxResult<never> {
  return { code: ErrorCodes.forbidden, msg: '当前环境不支持读取场景保存版本' }
}

function chooseExportDirectoryUnavailable(): AjaxResult<never> {
  return { code: ErrorCodes.forbidden, msg: '当前环境不能选择导出位置' }
}

function systemPathUnavailable(): AjaxResult<never> {
  return { code: ErrorCodes.forbidden, msg: '当前环境不能打开本机目录' }
}

function appUpdateUnavailable(): AjaxResult<never> {
  return { code: ErrorCodes.invalidConfig, msg: '当前运行形态不支持应用内更新' }
}

const silentLogger: LoggerGateway = {
  debug: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined
}

export function createFixtureDesktopBridge(search: URLSearchParams): DesktopBridge {
  const generationListeners = new Set<(progress: SceneGenerationRenderProgressEvent) => void>()
  let failNextArrangement = false
  const historyMode = search.get('history')
  const historyFixture =
    historyMode === 'fixture' || historyMode === 'empty' || historyMode === 'slow'
      ? createVersionHistoryFixture({
          empty: historyMode === 'empty',
          onUndo: () => {
            if (search.get('historyRefresh') === 'fail') failNextArrangement = true
          }
        })
      : null
  const generationFixture = createSceneGenerationFixture(search.get('generation'))
  let saved: ConnectionSettings | null = null
  let storedAppearance: AppearanceSettings | null = null
  const appearanceStorage = {
    read: () => Promise.resolve(storedAppearance),
    save: async (settings: AppearanceSettings) => {
      storedAppearance = settings
    }
  }
  const appearance = createAppearanceHandlers(
    {
      read: () => readAppearance(appearanceStorage, silentLogger),
      save: (request) => saveAppearance(appearanceStorage, request)
    },
    new IpcExceptionHandler(silentLogger)
  )
  let appearanceRequestSequence = 0
  const appearanceAccess = (): IpcRequestAccess => ({
    trusted: true,
    requestId: `browser-appearance-${++appearanceRequestSequence}`
  })

  return {
    ...createFixtureProjectBridge(search),
    inspectProjectFiles: (request) => Promise.resolve(fixtureInspect(request.projectId)),
    listProjectInputSources: (request) => Promise.resolve(fixtureListSources(request.projectId)),
    readProjectInputSources: (request) =>
      Promise.resolve(fixtureReadSources(request.projectId, request.sourceIds)),
    readProjectMedia: () => Promise.resolve(fileOperationUnavailable()),
    readSceneCanvasArrangement: (request) => {
      if (failNextArrangement) {
        failNextArrangement = false
        return Promise.resolve({
          code: ErrorCodes.communicationFailed,
          msg: '当前环境不能读取工程文件'
        })
      }
      return Promise.resolve(fixtureReadArrangement(request.projectId))
    },
    createSceneCanvasSourceCard: () => Promise.resolve(sceneCanvasUnavailable()),
    createSceneCanvasPromptCard: () => Promise.resolve(sceneCanvasUnavailable()),
    createSceneCanvasFieldCard: () => Promise.resolve(sceneCanvasUnavailable()),
    editSceneCanvasCard: () => Promise.resolve(sceneCanvasUnavailable()),
    editSceneCanvasPromptBody: () => Promise.resolve(sceneCanvasUnavailable()),
    bindSceneCanvasFieldCardPreset: () => Promise.resolve(sceneCanvasUnavailable()),
    editSceneCanvasMediaRole: () => Promise.resolve(sceneCanvasUnavailable()),
    copySceneCanvasCard: () => Promise.resolve(sceneCanvasUnavailable()),
    deleteSceneCanvasCard: () => Promise.resolve(sceneCanvasUnavailable()),
    connectSceneCanvasCards: () => Promise.resolve(sceneCanvasUnavailable()),
    disconnectSceneCanvasCards: () => Promise.resolve(sceneCanvasUnavailable()),
    editSceneCanvasRelationName: () => Promise.resolve(sceneCanvasUnavailable()),
    attachSceneCanvasRelationRecord: () => Promise.resolve(sceneCanvasUnavailable()),
    detachSceneCanvasRelationRecord: () => Promise.resolve(sceneCanvasUnavailable()),
    saveSceneCanvasArrangement: () =>
      generationFixture
        ? Promise.resolve({ code: ErrorCodes.success, msg: '画布已保存（走查夹具）', data: null })
        : Promise.resolve(sceneCanvasUnavailable()),
    importProjectFiles: (request) => Promise.resolve(fixtureImportProjectFiles(request)),
    openProjectFile: () => Promise.resolve(fileOperationUnavailable()),
    renameProjectFile: () => Promise.resolve(fileOperationUnavailable()),
    deleteProjectFile: () => Promise.resolve(fileOperationUnavailable()),
    createProjectTextFile: () => Promise.resolve(fileOperationUnavailable()),
    updateProjectTextFileBody: () => Promise.resolve(fileOperationUnavailable()),
    createProjectFolder: () => Promise.resolve(fileOperationUnavailable()),
    copyProjectFile: () => Promise.resolve(fileOperationUnavailable()),
    moveProjectFile: () => Promise.resolve(fileOperationUnavailable()),
    copyProjectFolder: () => Promise.resolve(fileOperationUnavailable()),
    renameProjectFolder: () => Promise.resolve(fileOperationUnavailable()),
    readProjectFolderDeletionPlan: () => Promise.resolve(fileOperationUnavailable()),
    deleteProjectFolder: () => Promise.resolve(fileOperationUnavailable()),
    readProjectFileOperation: () => Promise.resolve(fileOperationUnavailable()),
    recoverProjectFileOperations: () => Promise.resolve(fileOperationUnavailable()),
    readAppearance: () => appearance.readAppearance(undefined, appearanceAccess()),
    saveAppearance: (request) => appearance.saveAppearance(request, appearanceAccess()),
    getSettingsSummary: () => Promise.resolve({ code: 2000, msg: 'ok', data: saved }),
    testConnection: (request: ConnectionSettingsInput) => {
      if (/fail-timeout/i.test(request.model)) {
        return Promise.resolve({ code: 1404, msg: '连接测试超时' })
      }
      if (/fail/i.test(request.model)) {
        return Promise.resolve({ code: 1405, msg: '无法连接模型服务' })
      }
      const result: AjaxResult<ConnectionTest> = {
        code: 2000,
        msg: 'ok',
        data: { available: true }
      }
      return Promise.resolve(result)
    },
    saveSettings: (request) => {
      saved = {
        providerId: request.providerId,
        baseUrl: request.baseUrl,
        model: request.model,
        contextWindow: request.contextWindow,
        maxOutputTokens: request.maxOutputTokens,
        temperature: request.temperature,
        topP: request.topP,
        hasApiKey: request.apiKey.kind === 'replace' ? true : (saved?.hasApiKey ?? false),
        hasExtension:
          request.extension?.kind === 'set'
            ? true
            : request.extension?.kind === 'clear'
              ? false
              : (saved?.hasExtension ?? false)
      }
      return Promise.resolve({ code: 2000, msg: 'ok', data: saved })
    },
    listModels: (request: ListModels) => {
      if (/fail/i.test(request.baseUrl)) {
        return Promise.resolve({ code: 1405, msg: '无法连接模型服务' })
      }
      const result: AjaxResult<ModelList> = {
        code: 2000,
        msg: 'ok',
        data: { models: ['demo-chat', 'demo-long'] }
      }
      return Promise.resolve(result)
    },
    listVersionHistory: (request) => {
      if (!historyFixture) return Promise.resolve(versionHistoryUnavailable())
      if (historyMode === 'slow') {
        const { promise, resolve } = Promise.withResolvers<AjaxResult<VersionHistoryPage>>()
        window.setTimeout(() => resolve(historyFixture.listHistory(request)), 1600)
        return promise
      }
      return Promise.resolve(historyFixture.listHistory(request))
    },
    undoVersionHistoryEntry: (request) =>
      Promise.resolve(
        historyFixture ? historyFixture.undoHistoryEntry(request) : versionHistoryUnavailable()
      ),
    clearVersionHistory: (request) =>
      Promise.resolve(
        historyFixture ? historyFixture.clearHistory(request) : versionHistoryUnavailable()
      ),
    startSceneGeneration: (request) =>
      generationFixture
        ? Promise.resolve(generationFixture.start(request))
        : Promise.resolve(sceneGenerationUnavailable()),
    retrySceneGenerationRepair: (request) =>
      generationFixture
        ? Promise.resolve(generationFixture.retryRepair(request))
        : Promise.resolve(sceneGenerationUnavailable()),
    getSceneGenerationStatus: (request) =>
      generationFixture
        ? Promise.resolve(generationFixture.status(request))
        : Promise.resolve(sceneGenerationUnavailable()),
    getLatestSceneGeneration: () => Promise.resolve(sceneGenerationUnavailable()),
    replySceneGeneration: (request) =>
      generationFixture
        ? Promise.resolve(generationFixture.reply(request))
        : Promise.resolve(sceneGenerationUnavailable()),
    pauseSceneGeneration: (request) =>
      generationFixture
        ? Promise.resolve(generationFixture.pause(request))
        : Promise.resolve(sceneGenerationUnavailable()),
    resumeSceneGeneration: (request) =>
      generationFixture
        ? Promise.resolve(generationFixture.resume(request))
        : Promise.resolve(sceneGenerationUnavailable()),
    cancelSceneGeneration: (request) =>
      generationFixture
        ? Promise.resolve(generationFixture.cancel(request))
        : Promise.resolve(sceneGenerationUnavailable()),
    listSceneGenerationHistory: (request) =>
      generationFixture
        ? Promise.resolve(generationFixture.listHistory(request))
        : Promise.resolve(sceneGenerationUnavailable()),
    readSceneGenerationCheckpoint: (request) =>
      generationFixture
        ? Promise.resolve(generationFixture.readCheckpoint(request))
        : Promise.resolve(sceneGenerationUnavailable()),
    forkSceneGeneration: (request) =>
      generationFixture
        ? Promise.resolve(generationFixture.fork(request))
        : Promise.resolve(sceneGenerationUnavailable()),
    openSceneGenerationPreview: () => Promise.resolve(sceneGenerationUnavailable()),
    closeSceneGenerationPreview: () => Promise.resolve(sceneGenerationUnavailable()),
    subscribeSceneGenerationProgress: (request) => {
      if (generationFixture) {
        generationFixture.subscribeProgress(request, (event) => {
          generationListeners.forEach((listener) => listener(event))
        })
        return Promise.resolve({ code: ErrorCodes.success, msg: '已订阅', data: null })
      }
      return Promise.resolve(sceneGenerationUnavailable())
    },
    onSceneGenerationProgress: (listener) => {
      generationListeners.add(listener)
      return () => {
        generationListeners.delete(listener)
      }
    },
    readScenePreviewAvailability: () => Promise.resolve(scenePreviewUnavailable()),
    openScenePreview: () => Promise.resolve(scenePreviewUnavailable()),
    preparePreviewStage: () => Promise.resolve(scenePreviewUnavailable()),
    previewDialogueDraft: () => Promise.resolve(scenePreviewUnavailable()),
    saveDialogueChanges: () => Promise.resolve(scenePreviewUnavailable()),
    readDialogueSaveSettlement: () => Promise.resolve(scenePreviewUnavailable()),
    selectPreviewDialogue: () => Promise.resolve(scenePreviewUnavailable()),
    playPreviousDialogue: () => Promise.resolve(scenePreviewUnavailable()),
    playNextDialogue: () => Promise.resolve(scenePreviewUnavailable()),
    closeScenePreview: () => Promise.resolve(scenePreviewUnavailable()),
    subscribeScenePreviewRuntime: () => Promise.resolve(scenePreviewUnavailable()),
    onScenePreviewRuntime: () => () => undefined,
    readCandidatePreview: () => Promise.resolve(scenePreviewUnavailable()),
    readCandidatePreviewEvent: () => Promise.resolve(scenePreviewUnavailable()),
    onCandidatePreviewReady: () => () => undefined,
    onCandidatePreviewStageFailed: () => () => undefined,
    onCandidatePreviewInvalidated: () => () => undefined,
    exportSavedScene: () => Promise.resolve(sceneExportUnavailable()),
    readLatestSavedSceneVersion: () => Promise.resolve(latestSavedSceneVersionUnavailable()),
    chooseSceneExportDirectory: () => Promise.resolve(chooseExportDirectoryUnavailable()),
    checkForUpdate: () => Promise.resolve(appUpdateUnavailable()),
    downloadUpdate: () => Promise.resolve(appUpdateUnavailable()),
    installUpdate: () => Promise.resolve(appUpdateUnavailable()),
    readUpdateStatus: () =>
      Promise.resolve({
        code: ErrorCodes.success,
        msg: '更新状态已读取',
        data: { phase: 'idle', currentVersion: __APP_VERSION__, supported: false }
      }),
    onAppUpdateStatus: () => () => undefined,
    openDirectory: () => Promise.resolve(systemPathUnavailable())
  }
}
