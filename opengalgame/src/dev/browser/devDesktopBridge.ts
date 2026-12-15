import type { AjaxResult } from '@shared/result'
import { ErrorCodes } from '@common/errors/ErrorCodes'
import type { DesktopBridge } from '@client/DesktopBridge'
import type { SceneGenerationRenderProgressEvent } from '@shared/sceneGenerationRender'
import type { VersionHistoryPage } from '@shared/project-versioning'
import type { ProjectProgress } from '@shared/projects'

import { createProjectPickers } from '@dev/fixtures/domPickers'
import { createVersionHistoryFixture } from '@dev/fixtures/versionHistoryFixture'
import { callDev, readDevMedia, stageDevFile } from './devTransport'

function appUpdateUnavailable(): AjaxResult<never> {
  return { code: ErrorCodes.invalidConfig, msg: '当前运行形态不支持应用内更新' }
}

export function createDevDesktopBridge(search: URLSearchParams): DesktopBridge {
  const listeners = new Set<(progress: ProjectProgress) => void>()
  const generationListeners = new Set<(progress: SceneGenerationRenderProgressEvent) => void>()
  const previewRuntimeListeners = new Set<(event: unknown) => void>()
  const candidateReadyListeners = new Set<(event: unknown) => void>()
  const candidateFailedListeners = new Set<(event: unknown) => void>()
  const candidateInvalidatedListeners = new Set<(event: unknown) => void>()
  let generationSource: EventSource | undefined
  let previewRuntimeSource: EventSource | undefined
  let candidatePreviewSource: EventSource | undefined
  const { pickProjectFiles } = createProjectPickers()

  function ensurePreviewRuntimeSource(): void {
    if (previewRuntimeSource) return
    const source = new EventSource('/__opengalgame/dev/scene-preview-runtime')
    source.onmessage = (message) => {
      let event: unknown
      try {
        event = JSON.parse(message.data)
      } catch {
        return
      }
      previewRuntimeListeners.forEach((listener) => listener(event))
    }
    previewRuntimeSource = source
  }

  function ensureCandidatePreviewSource(): void {
    if (candidatePreviewSource) return
    const source = new EventSource('/__opengalgame/dev/scene-preview-candidate')
    source.onmessage = (message) => {
      let event: unknown
      try {
        event = JSON.parse(message.data)
      } catch {
        return
      }
      if (typeof event !== 'object' || event === null || !('type' in event)) return
      const type = event.type
      const target =
        type === 'ready'
          ? candidateReadyListeners
          : type === 'stageFailed'
            ? candidateFailedListeners
            : type === 'invalidated'
              ? candidateInvalidatedListeners
              : null
      target?.forEach((listener) => listener(event))
    }
    candidatePreviewSource = source
  }

  function subscribeCandidate(
    listeners: Set<(event: unknown) => void>,
    listener: (event: unknown) => void
  ): () => void {
    listeners.add(listener)
    ensureCandidatePreviewSource()
    return () => {
      listeners.delete(listener)
    }
  }

  function listenGenerationProgress(request: {
    projectId: string
    sceneId: string
    operationId: string
    threadId: string
    branchId: string
  }): void {
    generationSource?.close()
    const params = new URLSearchParams({
      projectId: request.projectId,
      sceneId: request.sceneId,
      operationId: request.operationId,
      threadId: request.threadId,
      branchId: request.branchId
    })
    const source = new EventSource(`/__opengalgame/dev/generation-progress?${params}`)
    generationSource = source
    source.onmessage = (message) => {
      const progress = JSON.parse(message.data) as SceneGenerationRenderProgressEvent
      generationListeners.forEach((listener) => listener(progress))
    }
  }

  const historyMode = search.get('history')
  const historyFixture =
    historyMode === 'fixture' || historyMode === 'empty' || historyMode === 'slow'
      ? createVersionHistoryFixture({ empty: historyMode === 'empty' })
      : null

  return {
    chooseSaveLocation: () => callDev('chooseSaveLocation', undefined),
    clearSaveLocation: () => callDev('clearSaveLocation', undefined),
    createProject: (request) => callDev('createProject', request),
    importProject: (request) => callDev('importProject', request),
    listProjects: (request) => callDev('listProjects', request),
    openProject: (request) => callDev('openProject', request),
    renameProject: (request) => callDev('renameProject', request),
    unregisterProject: (request) => callDev('unregisterProject', request),
    ensureProjectWorkspace: (request) => callDev('ensureProjectWorkspace', request),
    inspectProjectWorkspace: (request) => callDev('inspectProjectWorkspace', request),
    inspectProjectFiles: (request) => callDev('inspectProjectFiles', request),
    listProjectInputSources: (request) => callDev('listProjectInputSources', request),
    readProjectInputSources: (request) => callDev('readProjectInputSources', request),
    readProjectMedia: (request) => readDevMedia(request),
    readSceneCanvasArrangement: (request) => callDev('readSceneCanvasArrangement', request),
    createSceneCanvasSourceCard: (request) => callDev('createSceneCanvasSourceCard', request),
    createSceneCanvasPromptCard: (request) => callDev('createSceneCanvasPromptCard', request),
    createSceneCanvasFieldCard: (request) => callDev('createSceneCanvasFieldCard', request),
    editSceneCanvasCard: (request) => callDev('editSceneCanvasCard', request),
    editSceneCanvasPromptBody: (request) => callDev('editSceneCanvasPromptBody', request),
    bindSceneCanvasFieldCardPreset: (request) => callDev('bindSceneCanvasFieldCardPreset', request),
    editSceneCanvasMediaRole: (request) => callDev('editSceneCanvasMediaRole', request),
    copySceneCanvasCard: (request) => callDev('copySceneCanvasCard', request),
    deleteSceneCanvasCard: (request) => callDev('deleteSceneCanvasCard', request),
    connectSceneCanvasCards: (request) => callDev('connectSceneCanvasCards', request),
    disconnectSceneCanvasCards: (request) => callDev('disconnectSceneCanvasCards', request),
    editSceneCanvasRelationName: (request) => callDev('editSceneCanvasRelationName', request),
    attachSceneCanvasRelationRecord: (request) =>
      callDev('attachSceneCanvasRelationRecord', request),
    detachSceneCanvasRelationRecord: (request) =>
      callDev('detachSceneCanvasRelationRecord', request),
    saveSceneCanvasArrangement: (request) => callDev('saveSceneCanvasArrangement', request),
    chooseProjectFiles: async (request) => {
      const files = await pickProjectFiles(request?.mediaKinds)
      if (!files) {
        return { code: ErrorCodes.success, msg: '已取消选择', data: null }
      }
      const paths: string[] = []
      for (const file of files) {
        const staged = await stageDevFile(file)
        if (staged.code !== ErrorCodes.success || staged.data === undefined) {
          return { code: staged.code, msg: staged.msg }
        }
        paths.push(staged.data)
      }
      return { code: ErrorCodes.success, msg: '已选择文件', data: paths }
    },
    importProjectFiles: (request) => callDev('importProjectFiles', request),
    openProjectFile: (request) => callDev('openProjectFile', request),
    renameProjectFile: (request) => callDev('renameProjectFile', request),
    deleteProjectFile: (request) => callDev('deleteProjectFile', request),
    createProjectTextFile: (request) => callDev('createProjectTextFile', request),
    updateProjectTextFileBody: (request) => callDev('updateProjectTextFileBody', request),
    createProjectFolder: (request) => callDev('createProjectFolder', request),
    copyProjectFile: (request) => callDev('copyProjectFile', request),
    moveProjectFile: (request) => callDev('moveProjectFile', request),
    copyProjectFolder: (request) => callDev('copyProjectFolder', request),
    renameProjectFolder: (request) => callDev('renameProjectFolder', request),
    readProjectFolderDeletionPlan: (request) => callDev('readProjectFolderDeletionPlan', request),
    deleteProjectFolder: (request) => callDev('deleteProjectFolder', request),
    readProjectFileOperation: (request) => callDev('readProjectFileOperation', request),
    recoverProjectFileOperations: (request) => callDev('recoverProjectFileOperations', request),
    pathForDroppedFile: (file) => stageDevFile(file),
    readAppearance: () => callDev('readAppearance', undefined),
    saveAppearance: (request) => callDev('saveAppearance', request),
    getSettingsSummary: () => callDev('getSettingsSummary', undefined),
    testConnection: (request) => callDev('testConnection', request),
    saveSettings: (request) => callDev('saveSettings', request),
    listModels: (request) => callDev('listModels', request),
    listVersionHistory: (request) => {
      if (!historyFixture) return callDev('listVersionHistory', request)
      if (historyMode === 'slow') {
        const { promise, resolve } = Promise.withResolvers<AjaxResult<VersionHistoryPage>>()
        window.setTimeout(() => resolve(historyFixture.listHistory(request)), 1600)
        return promise
      }
      return Promise.resolve(historyFixture.listHistory(request))
    },
    undoVersionHistoryEntry: (request) =>
      historyFixture
        ? Promise.resolve(historyFixture.undoHistoryEntry(request))
        : callDev('undoVersionHistoryEntry', request),
    clearVersionHistory: (request) =>
      historyFixture
        ? Promise.resolve(historyFixture.clearHistory(request))
        : callDev('clearVersionHistory', request),
    onProjectProgress: (listener) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    startSceneGeneration: (request) => callDev('startSceneGeneration', request),
    retrySceneGenerationRepair: (request) => callDev('retrySceneGenerationRepair', request),
    getSceneGenerationStatus: (request) => callDev('getSceneGenerationStatus', request),
    getLatestSceneGeneration: (request) => callDev('getLatestSceneGeneration', request),
    replySceneGeneration: (request) => callDev('replySceneGeneration', request),
    pauseSceneGeneration: (request) => callDev('pauseSceneGeneration', request),
    resumeSceneGeneration: (request) => callDev('resumeSceneGeneration', request),
    cancelSceneGeneration: (request) => callDev('cancelSceneGeneration', request),
    listSceneGenerationHistory: (request) => callDev('listSceneGenerationHistory', request),
    readSceneGenerationCheckpoint: (request) => callDev('readSceneGenerationCheckpoint', request),
    forkSceneGeneration: (request) => callDev('forkSceneGeneration', request),
    openSceneGenerationPreview: (request) => callDev('openSceneGenerationPreview', request),
    closeSceneGenerationPreview: (request) => callDev('closeSceneGenerationPreview', request),
    subscribeSceneGenerationProgress: (request) => {
      listenGenerationProgress(request)
      return callDev('subscribeSceneGenerationProgress', request)
    },
    onSceneGenerationProgress: (listener) => {
      generationListeners.add(listener)
      return () => {
        generationListeners.delete(listener)
      }
    },
    readScenePreviewAvailability: (request) => callDev('readScenePreviewAvailability', request),
    openScenePreview: (request) => callDev('openScenePreview', request),
    preparePreviewStage: (request) => callDev('preparePreviewStage', request),
    previewDialogueDraft: (request) => callDev('previewDialogueDraft', request),
    saveDialogueChanges: (request) => callDev('saveDialogueChanges', request),
    readDialogueSaveSettlement: (request) => callDev('readDialogueSaveSettlement', request),
    selectPreviewDialogue: (request) => callDev('selectPreviewDialogue', request),
    playPreviousDialogue: (request) => callDev('playPreviousDialogue', request),
    playNextDialogue: (request) => callDev('playNextDialogue', request),
    closeScenePreview: (request) => callDev('closeScenePreview', request),
    subscribeScenePreviewRuntime: (request) => {
      ensurePreviewRuntimeSource()
      return callDev('subscribeScenePreviewRuntime', request)
    },
    onScenePreviewRuntime: (listener) => {
      previewRuntimeListeners.add(listener)
      ensurePreviewRuntimeSource()
      return () => {
        previewRuntimeListeners.delete(listener)
      }
    },
    readCandidatePreview: (request) => callDev('readCandidatePreview', request),
    readCandidatePreviewEvent: (request) => callDev('readCandidatePreviewEvent', request),
    onCandidatePreviewReady: (listener) => subscribeCandidate(candidateReadyListeners, listener),
    onCandidatePreviewStageFailed: (listener) =>
      subscribeCandidate(candidateFailedListeners, listener),
    onCandidatePreviewInvalidated: (listener) =>
      subscribeCandidate(candidateInvalidatedListeners, listener),
    exportSavedScene: (request) => callDev('exportSavedScene', request),
    readLatestSavedSceneVersion: (request) => callDev('readLatestSavedSceneVersion', request),
    chooseSceneExportDirectory: (request) => callDev('chooseSceneExportDirectory', request),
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
    openDirectory: (request) => callDev('openDirectory', request)
  }
}
