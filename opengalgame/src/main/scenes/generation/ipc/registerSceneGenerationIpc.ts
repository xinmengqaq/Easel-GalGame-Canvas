import type { BrowserWindow, IpcMainInvokeEvent } from 'electron'
import {
  registerIpcHandlers,
  createIpcRequestAccess,
  isTrustedIpcSender,
  parseRequest
} from '@main/ipc'
import { desktopBridgeChannels } from '@shared/channels'
import type { SceneGenerationRenderProgressEvent } from '@shared/sceneGenerationRender'
import { sceneGenerationProgressSchema } from './SceneGenerationRequestSchema'
import type { SceneGenerationHandlers } from './SceneGenerationHandlers'
const { invoke: invokeChannels, event: eventChannels } = desktopBridgeChannels

interface SceneGenerationIpcBinding {
  sceneGeneration: SceneGenerationHandlers
  getWindow: () => BrowserWindow | null
  rendererUrl: string
}

interface SceneGenerationSubscription {
  senderId: number
  unsubscribe: () => void
}

interface SceneGenerationIpcScope {
  readonly subscriptions: Map<number, SceneGenerationSubscription>
}

export function registerSceneGenerationIpc(options: SceneGenerationIpcBinding): () => void {
  const access = createIpcRequestAccess(options)
  const scope: SceneGenerationIpcScope = { subscriptions: new Map() }
  const handlers: Record<string, (event: IpcMainInvokeEvent, input: unknown) => Promise<unknown>> =
    {
      [invokeChannels.startSceneGeneration]: (event, input) =>
        options.sceneGeneration.start(input, access(event)),
      [invokeChannels.retrySceneGenerationRepair]: (event, input) =>
        options.sceneGeneration.retryRepair(input, access(event)),
      [invokeChannels.getSceneGenerationStatus]: (event, input) =>
        options.sceneGeneration.status(input, access(event)),
      [invokeChannels.getLatestSceneGeneration]: (event, input) =>
        options.sceneGeneration.latest(input, access(event)),
      [invokeChannels.replySceneGeneration]: (event, input) =>
        options.sceneGeneration.reply(input, access(event)),
      [invokeChannels.pauseSceneGeneration]: (event, input) =>
        options.sceneGeneration.pause(input, access(event)),
      [invokeChannels.resumeSceneGeneration]: (event, input) =>
        options.sceneGeneration.resume(input, access(event)),
      [invokeChannels.cancelSceneGeneration]: (event, input) =>
        options.sceneGeneration.cancel(input, access(event)),
      [invokeChannels.listSceneGenerationHistory]: (event, input) =>
        options.sceneGeneration.listHistory(input, access(event)),
      [invokeChannels.readSceneGenerationCheckpoint]: (event, input) =>
        options.sceneGeneration.readCheckpoint(input, access(event)),
      [invokeChannels.forkSceneGeneration]: (event, input) =>
        options.sceneGeneration.fork(input, access(event)),
      [invokeChannels.openSceneGenerationPreview]: (event, input) =>
        options.sceneGeneration.openPreview(input, access(event)),
      [invokeChannels.closeSceneGenerationPreview]: (event, input) =>
        options.sceneGeneration.closePreview(input, access(event)),
      [invokeChannels.subscribeSceneGenerationProgress]: (event, input) =>
        subscribeSceneGenerationProgress(options, event, input, scope)
    }
  const detachHandlers = registerIpcHandlers(handlers)
  return () => {
    detachHandlers()
    releaseSceneGenerationSubscriptions(scope)
  }
}

function releaseSceneGenerationSubscriptions(scope: SceneGenerationIpcScope): void {
  for (const subscription of scope.subscriptions.values()) subscription.unsubscribe()
  scope.subscriptions.clear()
}

async function subscribeSceneGenerationProgress(
  options: SceneGenerationIpcBinding,
  event: IpcMainInvokeEvent,
  input: unknown,
  scope: SceneGenerationIpcScope
): Promise<unknown> {
  const requestAccess = createIpcRequestAccess(options)(event)
  const accepted = await options.sceneGeneration.subscribe(input, requestAccess)
  if (accepted.code !== 2000 || !event.sender || event.sender.isDestroyed()) return accepted
  const request = parseRequest(sceneGenerationProgressSchema, input, requestAccess)
  const publish = (progress: SceneGenerationRenderProgressEvent): void => {
    if (
      event.sender.isDestroyed() ||
      !isTrustedIpcSender(event, options) ||
      progress.operationId !== request.operationId ||
      progress.threadId !== request.threadId ||
      progress.branchId !== request.branchId
    ) {
      return
    }
    event.sender.send(eventChannels.onSceneGenerationProgress, progress)
  }
  scope.subscriptions.get(event.sender.id)?.unsubscribe()
  const unsubscribe = options.sceneGeneration.watchProgress(request, publish)
  scope.subscriptions.set(event.sender.id, { senderId: event.sender.id, unsubscribe })
  event.sender.once('destroyed', () => {
    unsubscribe()
    if (!event.sender.isDestroyed()) scope.subscriptions.delete(event.sender.id)
  })
  return accepted
}
