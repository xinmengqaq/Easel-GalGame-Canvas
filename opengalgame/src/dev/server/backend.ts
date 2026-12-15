import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

import { createProjectServices } from '@main/projects/create'
import { createSceneExport } from '@main/scenes/export/create'
import { createScenePreview } from '@main/scenes/preview/create'
import { diagnosticReference } from '@main/scenes/generation/diagnosticHash'
import { assertUserDirectory } from '@main/config/userDirectory'
import { AppException } from '@common/errors/AppException'
import { ErrorCodes } from '@common/errors/ErrorCodes'
import { errorFacts } from '@shared/errorFacts'
import type { AjaxResult } from '@shared/result'
import { AiProjectFileSystem } from '@infrastructure/ai/AiProjectFileSystem'
import { FileConfigurationGateway } from '@main/config/FileConfigurationGateway'
import { PinoLogger } from '@main/logging/PinoLogger'
import { type IpcRequestAccess, IpcExceptionHandler, parseRequest } from '@main/ipc'
import { createFileAppearanceActions } from '@main/appearance/file'
import { createAppearanceHandlers, type AppearanceHandlers } from '@main/appearance/handlers'
import { ConnectionSettingsHandlers } from '@main/connections/handlers'
import { ProjectFilesHandlers } from '@main/project-files/ipc/handlers'
import { ProjectVersioningHandlers } from '@main/project-versioning/ipc/ProjectVersioningHandlers'
import { ProjectHandlers } from '@main/projects/handlers'
import { SceneCanvasHandlers } from '@main/scenes/canvas/ipc/handlers'
import { SceneExportHandlers } from '@main/scenes/export/ipc/SceneExportHandlers'
import {
  diagnosticFactPayload,
  FAILURE_CAUSE_NAME,
  recordedFailureOf
} from '@main/scenes/generation/failureFacts'
import { SceneGenerationHandlers } from '@main/scenes/generation/ipc/SceneGenerationHandlers'
import { sceneGenerationProgressSchema } from '@main/scenes/generation/ipc/SceneGenerationRequestSchema'
import { GitCandidatePreviewGateway } from '@main/scenes/generation/interaction/previewGateway'
import { ScenePreviewHandlers } from '@main/scenes/preview/ipc/ScenePreviewHandlers'
import { createSystemPathHandlers, type SystemPathHandlers } from '@main/system-path/system-path'
import { WebgalRuntimeServer } from '@main/webgal/runtime/WebgalRuntimeServer'
import type { ConnectionSettingsInfo } from '@main/connections/ConnectionSettings'
import type {
  SceneGenerationCandidatePreviewEvent,
  SceneGenerationRenderProgressEvent
} from '@shared/sceneGenerationRender'
import type { PreviewRuntimeEvent } from '@shared/scene-preview'
import {
  BrowserDevSecretCipher,
  NodeProjectFileDialogGateway,
  browserCipherKey,
  openPathWithSystem,
  pickDirectoryWithSystem,
  safeUploadName
} from './system'
import {
  recoverLegacyUserDirectory,
  type DevUserDirectoryRecoveryResult
} from './userDirectoryRecovery'

type DevCall = (input: unknown, access: IpcRequestAccess) => Promise<AjaxResult<unknown>>

export interface DevFileBackend {
  call(method: string, input: unknown): Promise<AjaxResult<unknown>>
  stageFile(fileName: string, bytes: Uint8Array): Promise<AjaxResult<string>>
  readMedia(input: unknown): Promise<AjaxResult<unknown>>
  watchGenerationProgress(
    input: unknown,
    publish: (event: SceneGenerationRenderProgressEvent) => void
  ): Promise<{ result: AjaxResult<null>; stop: () => void }>
  subscribeScenePreviewEvents(publish: (event: PreviewRuntimeEvent) => void): () => void
  subscribeCandidatePreviewEvents(
    publish: (event: SceneGenerationCandidatePreviewEvent) => void
  ): () => void
  close(): Promise<void>
}

export async function createDevFileBackend(
  userDirectory: string,
  recovery?: DevUserDirectoryRecoveryResult
): Promise<DevFileBackend> {
  const logger = new PinoLogger(
    join(userDirectory, 'logs'),
    new FileConfigurationGateway(join(userDirectory, 'runtime-config.json')).getSnapshot()
  )
  if (recovery && recovery.recovered > 0) {
    logger.info(
      `恢复旧用户目录登记 ${recovery.recovered} 项${
        recovery.skippedConflicts > 0 ? `，跳过冲突 ${recovery.skippedConflicts} 项` : ''
      }`
    )
  }
  const services = createProjectServices({
    userDirectory,
    dialogs: new NodeProjectFileDialogGateway(),
    logger,
    openPath: openPathWithSystem
  })
  const exceptions = new IpcExceptionHandler(logger)
  const candidatePreviewGateway = new GitCandidatePreviewGateway(
    new AiProjectFileSystem(userDirectory),
    join(userDirectory, 'ai'),
    Date.now,
    undefined,
    undefined,
    { logger }
  )
  const candidateEventSinks = new Set<(event: SceneGenerationCandidatePreviewEvent) => void>()
  const stopCandidateEvents = candidatePreviewGateway.subscribeCandidatePreviewEvents((event) => {
    for (const sink of candidateEventSinks) sink(event)
  })
  const projects = new ProjectHandlers(services.projects, exceptions)
  const files = new ProjectFilesHandlers(services.projectFiles, exceptions, {
    chooseProjectFiles: () => Promise.resolve(null)
  })
  const canvas = new SceneCanvasHandlers(services.sceneCanvas, exceptions)
  const versioning = new ProjectVersioningHandlers(services.versioning, exceptions)
  const config = new FileConfigurationGateway(
    join(userDirectory, 'runtime-config.json')
  ).getSnapshot()
  let generationHandlers: SceneGenerationHandlers | undefined
  let generationClose: (() => Promise<void>) | undefined
  let connectionsHandlers: ConnectionSettingsHandlers | undefined
  let appearanceHandlers: AppearanceHandlers | undefined
  let loadConnectionSettings: (() => Promise<ConnectionSettingsInfo | null>) | undefined
  let previewHandlers: ScenePreviewHandlers | undefined
  let exportHandlers: SceneExportHandlers | undefined
  let systemPathHandlers: SystemPathHandlers | undefined
  let previewHost: { dispose(): Promise<void> } | undefined
  const previewSubscriptionStops: Array<() => void> = []
  const previewEventSinks = new Set<(event: PreviewRuntimeEvent) => void>()

  async function ensureConnections(): Promise<ConnectionSettingsHandlers> {
    if (connectionsHandlers) return connectionsHandlers
    // 连接设置在首次打开时才装配；Pi 适配模块随这条懒加载链进入，不拖慢启动。
    const { createConnectionSettings } = await import('@main/connections/create')
    const created = createConnectionSettings({
      userDirectory,
      cipher: new BrowserDevSecretCipher(browserCipherKey(userDirectory)),
      timeoutMs: config.requestTimeoutMs,
      documents: { models: 'browser-models.json', credentials: 'browser-credentials.json' }
    })
    loadConnectionSettings = () => created.store.loadSettings()
    connectionsHandlers = new ConnectionSettingsHandlers(created.service, exceptions)
    return connectionsHandlers
  }

  function ensureAppearance(): AppearanceHandlers {
    if (appearanceHandlers) return appearanceHandlers
    appearanceHandlers = createAppearanceHandlers(
      createFileAppearanceActions(userDirectory, logger),
      exceptions
    )
    return appearanceHandlers
  }

  async function ensureGeneration(): Promise<SceneGenerationHandlers> {
    if (generationHandlers) return generationHandlers
    await ensureConnections()
    const { createSceneGeneration } = await import('@main/scenes/generation/create')
    const { RegisteredSceneProductionContext } =
      await import('@main/scenes/generation/start/productionContext')
    const resourceRoot = [
      join(process.cwd(), 'resources/ai'),
      join(process.cwd(), 'opengalgame/resources/ai')
    ].find((path) => existsSync(join(path, 'prompts')))
    if (!resourceRoot || !loadConnectionSettings) {
      throw new AppException({ code: ErrorCodes.invalidConfig, msg: '生成提示词目录不存在' })
    }
    const created = await createSceneGeneration({
      userStateRoot: userDirectory,
      promptRoot: join(resourceRoot, 'prompts'),
      loadSettings: loadConnectionSettings,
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
      versioning: services.versioning,
      projects: services.projects,
      render: {
        canvasVersions: services.canvasVersions,
        saveArrangement: (request) => services.sceneCanvas.saveSceneCanvasArrangement(request),
        readCurrentArrangement: (request) =>
          services.sceneCanvas.readSceneCanvasArrangement(request),
        production: new RegisteredSceneProductionContext(services.sceneLocations),
        preview: candidatePreviewGateway
      }
    })
    if (!created.launch || !created.renderQuery || !created.control || !created.candidatePreview) {
      throw new AppException({ code: ErrorCodes.invalidConfig, msg: '场景生成应用服务未装配' })
    }
    generationClose = () => created.close()
    generationHandlers = new SceneGenerationHandlers(
      {
        launch: created.launch,
        renderQuery: created.renderQuery,
        control: created.control,
        history: created.history,
        preview: created.candidatePreview,
        generation: created.generation
      },
      exceptions
    )
    return generationHandlers
  }

  async function ensurePreview(): Promise<ScenePreviewHandlers> {
    if (previewHandlers) return previewHandlers
    const requireFromDevBackend = createRequire(import.meta.url)
    const engineRoot = dirname(requireFromDevBackend.resolve('webgal-engine/package.json'))
    const host = new WebgalRuntimeServer({
      engineRoot,
      engineExtension: { autoStart: true }
    })
    const previewServices = createScenePreview({
      userDirectory,
      versioning: services.versioning,
      sessionLookup: candidatePreviewGateway,
      host
    })
    previewHost = host
    previewHandlers = new ScenePreviewHandlers(
      previewServices.currentScenePreview,
      previewServices.candidatePreview,
      exceptions,
      candidatePreviewGateway
    )
    const exportServices = createSceneExport({
      userDirectory,
      logger,
      versioning: services.versioning,
      versionRecords: services.versionRecords,
      sources: previewServices.currentScene.sources,
      chooseDirectory: pickDirectoryWithSystem
    })
    exportHandlers = new SceneExportHandlers(exportServices, exceptions)
    return previewHandlers
  }

  async function ensureExport(): Promise<SceneExportHandlers> {
    await ensurePreview()
    if (!exportHandlers) {
      throw new AppException({ code: ErrorCodes.internalError, msg: '场景导出未装配' })
    }
    return exportHandlers
  }

  function ensureSystemPath(): SystemPathHandlers {
    if (!systemPathHandlers) {
      systemPathHandlers = createSystemPathHandlers(openPathWithSystem, exceptions)
    }
    return systemPathHandlers
  }

  const methods: Record<string, DevCall> = {
    chooseSaveLocation: (input, access) => projects.chooseSaveLocation(input, access),
    clearSaveLocation: (input, access) => projects.clearSaveLocation(input, access),
    createProject: (input, access) => projects.createProject(input, access),
    importProject: (input, access) => projects.importProject(input, access),
    listProjects: (input, access) => projects.listProjects(input, access),
    openProject: (input, access) => projects.openProject(input, access),
    renameProject: (input, access) => projects.renameProject(input, access),
    unregisterProject: (input, access) => projects.unregisterProject(input, access),
    ensureProjectWorkspace: (input, access) => projects.ensureProjectWorkspace(input, access),
    inspectProjectWorkspace: (input, access) => projects.inspectProjectWorkspace(input, access),
    inspectProjectFiles: (input, access) => files.inspectProjectFiles(input, access),
    listProjectInputSources: (input, access) => files.listProjectInputSources(input, access),
    readProjectInputSources: (input, access) => files.readProjectInputSources(input, access),
    readProjectMedia: (input, access) => files.readProjectMedia(input, access),
    importProjectFiles: (input, access) => files.importProjectFiles(input, access),
    openProjectFile: (input, access) => files.openProjectFile(input, access),
    renameProjectFile: (input, access) => files.renameProjectFile(input, access),
    deleteProjectFile: (input, access) => files.deleteProjectFile(input, access),
    createProjectTextFile: (input, access) => files.createProjectTextFile(input, access),
    updateProjectTextFileBody: (input, access) => files.updateProjectTextFileBody(input, access),
    createProjectFolder: (input, access) => files.createProjectFolder(input, access),
    copyProjectFile: (input, access) => files.copyProjectFile(input, access),
    moveProjectFile: (input, access) => files.moveProjectFile(input, access),
    copyProjectFolder: (input, access) => files.copyProjectFolder(input, access),
    renameProjectFolder: (input, access) => files.renameProjectFolder(input, access),
    readProjectFolderDeletionPlan: (input, access) =>
      files.readProjectFolderDeletionPlan(input, access),
    deleteProjectFolder: (input, access) => files.deleteProjectFolder(input, access),
    readProjectFileOperation: (input, access) => files.readProjectFileOperation(input, access),
    recoverProjectFileOperations: (input, access) =>
      files.recoverProjectFileOperations(input, access),
    readSceneCanvasArrangement: (input, access) => canvas.readSceneCanvasArrangement(input, access),
    createSceneCanvasSourceCard: (input, access) => canvas.createSourceCard(input, access),
    createSceneCanvasPromptCard: (input, access) => canvas.createPromptCard(input, access),
    createSceneCanvasFieldCard: (input, access) => canvas.createFieldCard(input, access),
    editSceneCanvasCard: (input, access) => canvas.editCard(input, access),
    editSceneCanvasPromptBody: (input, access) => canvas.editPromptBody(input, access),
    bindSceneCanvasFieldCardPreset: (input, access) => canvas.bindFieldCardPreset(input, access),
    editSceneCanvasMediaRole: (input, access) => canvas.editMediaRole(input, access),
    copySceneCanvasCard: (input, access) => canvas.copyCard(input, access),
    deleteSceneCanvasCard: (input, access) => canvas.deleteCard(input, access),
    connectSceneCanvasCards: (input, access) => canvas.connectCards(input, access),
    disconnectSceneCanvasCards: (input, access) => canvas.disconnectCards(input, access),
    editSceneCanvasRelationName: (input, access) => canvas.editRelationName(input, access),
    attachSceneCanvasRelationRecord: (input, access) => canvas.attachRelationRecord(input, access),
    detachSceneCanvasRelationRecord: (input, access) => canvas.detachRelationRecord(input, access),
    saveSceneCanvasArrangement: (input, access) => canvas.saveSceneCanvasArrangement(input, access),
    listVersionHistory: (input, access) => versioning.listHistory(input, access),
    undoVersionHistoryEntry: (input, access) => versioning.undoHistoryEntry(input, access),
    clearVersionHistory: (input, access) => versioning.clearHistory(input, access),
    readScenePreviewAvailability: async (input, access) =>
      (await ensurePreview()).readAvailability(input, access),
    openScenePreview: async (input, access) => (await ensurePreview()).open(input, access),
    preparePreviewStage: async (input, access) => (await ensurePreview()).prepare(input, access),
    previewDialogueDraft: async (input, access) =>
      (await ensurePreview()).previewDraft(input, access),
    saveDialogueChanges: async (input, access) => (await ensurePreview()).save(input, access),
    readDialogueSaveSettlement: async (input, access) =>
      (await ensurePreview()).readSettlement(input, access),
    selectPreviewDialogue: async (input, access) =>
      (await ensurePreview()).selectDialogue(input, access),
    playPreviousDialogue: async (input, access) =>
      (await ensurePreview()).previousDialogue(input, access),
    playNextDialogue: async (input, access) => (await ensurePreview()).nextDialogue(input, access),
    closeScenePreview: async (input, access) => {
      const controller = await ensurePreview()
      const result = await controller.close(input, access)
      if (result.code === ErrorCodes.success) {
        for (const stop of previewSubscriptionStops.splice(0)) stop()
      }
      return result
    },
    subscribeScenePreviewRuntime: async (input, access) => {
      const controller = await ensurePreview()
      const subscribed = await controller.subscribe(input, access, (event) => {
        for (const sink of previewEventSinks) sink(event)
      })
      if (subscribed.accepted.code === ErrorCodes.success && subscribed.unsubscribe) {
        previewSubscriptionStops.push(subscribed.unsubscribe)
      }
      return subscribed.accepted
    },
    readCandidatePreview: async (input, access) =>
      (await ensurePreview()).readCandidate(input, access),
    readCandidatePreviewEvent: async (input, access) =>
      (await ensurePreview()).readCandidateEvent(input, access),
    exportSavedScene: async (input, access) =>
      (await ensureExport()).exportSavedScene(input, access),
    readLatestSavedSceneVersion: async (input, access) =>
      (await ensureExport()).readLatestSavedSceneVersion(input, access),
    chooseSceneExportDirectory: async (input, access) =>
      (await ensureExport()).chooseSceneExportDirectory(input, access),
    openDirectory: async (input, access) => ensureSystemPath().openDirectory(input, access),
    getSettingsSummary: async (input, access) =>
      (await ensureConnections()).getSettingsSummary(input, access),
    testConnection: async (input, access) =>
      (await ensureConnections()).testConnection(input, access),
    saveSettings: async (input, access) => (await ensureConnections()).saveSettings(input, access),
    listModels: async (input, access) => (await ensureConnections()).listModels(input, access),
    readAppearance: (input, access) => ensureAppearance().readAppearance(input, access),
    saveAppearance: (input, access) => ensureAppearance().saveAppearance(input, access),
    startSceneGeneration: async (input, access) => (await ensureGeneration()).start(input, access),
    retrySceneGenerationRepair: async (input, access) =>
      (await ensureGeneration()).retryRepair(input, access),
    getSceneGenerationStatus: async (input, access) =>
      (await ensureGeneration()).status(input, access),
    getLatestSceneGeneration: async (input, access) =>
      (await ensureGeneration()).latest(input, access),
    replySceneGeneration: async (input, access) => (await ensureGeneration()).reply(input, access),
    pauseSceneGeneration: async (input, access) => (await ensureGeneration()).pause(input, access),
    resumeSceneGeneration: async (input, access) =>
      (await ensureGeneration()).resume(input, access),
    cancelSceneGeneration: async (input, access) =>
      (await ensureGeneration()).cancel(input, access),
    listSceneGenerationHistory: async (input, access) =>
      (await ensureGeneration()).listHistory(input, access),
    readSceneGenerationCheckpoint: async (input, access) =>
      (await ensureGeneration()).readCheckpoint(input, access),
    forkSceneGeneration: async (input, access) => (await ensureGeneration()).fork(input, access),
    openSceneGenerationPreview: async (input, access) =>
      (await ensureGeneration()).openPreview(input, access),
    closeSceneGenerationPreview: async (input, access) =>
      (await ensureGeneration()).closePreview(input, access),
    subscribeSceneGenerationProgress: async (input, access) =>
      (await ensureGeneration()).subscribe(input, access)
  }

  return {
    call(method, input) {
      const handler = methods[method]
      if (!handler) {
        return Promise.resolve({ code: ErrorCodes.invalidRequest, msg: '请求参数格式不正确' })
      }
      return handler(input, { trusted: true, requestId: randomUUID() })
    },
    readMedia(input) {
      return methods.readProjectMedia!(input, { trusted: true, requestId: randomUUID() })
    },
    async stageFile(fileName, bytes) {
      const name = safeUploadName(fileName)
      if (!name) return { code: ErrorCodes.invalidRequest, msg: '文件名无效' }
      const directory = join(tmpdir(), 'opengalgame-browser-dev', randomUUID())
      await mkdir(directory, { recursive: true })
      const path = join(directory, name)
      await writeFile(path, bytes)
      return { code: ErrorCodes.success, msg: '已暂存导入文件', data: path }
    },
    async watchGenerationProgress(input, publish) {
      const access = { trusted: true, requestId: randomUUID() }
      const generation = await ensureGeneration()
      const result = await generation.subscribe(input, access)
      if (result.code !== ErrorCodes.success) return { result, stop: () => undefined }
      const request = parseRequest(sceneGenerationProgressSchema, input, access)
      const stop = generation.watchProgress(request, (event) => {
        if (
          event.operationId !== request.operationId ||
          event.threadId !== request.threadId ||
          event.branchId !== request.branchId
        ) {
          return
        }
        publish(event)
      })
      return { result, stop }
    },
    subscribeScenePreviewEvents(publish) {
      previewEventSinks.add(publish)
      return () => {
        previewEventSinks.delete(publish)
      }
    },
    subscribeCandidatePreviewEvents(publish) {
      candidateEventSinks.add(publish)
      return () => {
        candidateEventSinks.delete(publish)
      }
    },
    async close() {
      for (const stop of previewSubscriptionStops.splice(0)) stop()
      previewEventSinks.clear()
      candidateEventSinks.clear()
      stopCandidateEvents()
      if (previewHost) await previewHost.dispose()
      if (generationClose) await generationClose()
      else await candidatePreviewGateway.close()
      await services.close()
      await logger.close()
    }
  }
}

let singleton: Promise<DevFileBackend> | undefined

export function loadDevFileBackend(): Promise<DevFileBackend> {
  const directory = assertUserDirectory(
    process.env.OPENGALGAME_DEV_USER_DIRECTORY ?? join(tmpdir(), 'opengalgame-browser-dev-user')
  )
  singleton ??= recoverLegacyUserDirectory(directory).then((recovery) =>
    createDevFileBackend(directory, recovery)
  )
  return singleton
}
