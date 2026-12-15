import type { ParsedScene } from '@main/scenes/ParsedScene'

import { WebgalInfrastructureError } from '../WebgalInfrastructureError'
import type { WebgalRuntimeHost } from '../runtime/WebgalRuntimeHost'

import {
  PreviewConnectionState,
  type PreviewConnectionStateOptions
} from './PreviewConnectionState'
import {
  cancellationError,
  errorForFailure,
  sceneName,
  type ScenePreviewEffect,
  type ScenePreviewResult,
  type ScenePreviewTarget,
  type StageSnapshot
} from './previewProtocol'

export interface WebgalPreviewRuntimeAdapterOptions {
  readonly host: WebgalRuntimeHost
  readonly gameId?: string
  readonly embeddedLaunchId?: string
  readonly timeoutMs?: number
}

type ActiveOperation = {
  readonly controller: AbortController
}

export class WebgalPreviewRuntimeAdapter {
  private readonly timeoutMs: number
  private readonly connection: PreviewConnectionState
  private activeOperation: ActiveOperation | undefined
  private disposed = false

  constructor(options: WebgalPreviewRuntimeAdapterOptions) {
    this.timeoutMs = options.timeoutMs ?? 5000
    const connectionOptions: PreviewConnectionStateOptions = {
      host: options.host,
      timeoutMs: this.timeoutMs,
      ...(options.gameId === undefined ? {} : { gameId: options.gameId }),
      ...(options.embeddedLaunchId === undefined
        ? {}
        : { embeddedLaunchId: options.embeddedLaunchId })
    }
    this.connection = new PreviewConnectionState(connectionOptions)
  }

  onStageSnapshot(listener: (snapshot: StageSnapshot) => void): () => void {
    return this.connection.onStageSnapshot(listener)
  }

  onSentCommand(listener: (command: string) => void): () => void {
    return this.connection.onSentCommand(listener)
  }

  async awaitSceneSnapshot(
    expectedSceneName: string,
    signal?: AbortSignal
  ): Promise<{ readonly sceneName: string; readonly sentenceId: number }> {
    const sceneName = expectedSceneName.trim()
    if (sceneName === '') {
      throw new WebgalInfrastructureError('preview-protocol', '候选预览入口无效')
    }
    return this.withOperation(signal, async (operationSignal) => {
      const connection = await this.connection.waitForConnection(operationSignal, 12_000)
      await this.connection.waitForRegistered(operationSignal)
      const snapshot = await this.connection.waitForSnapshot(
        connection,
        '',
        undefined,
        operationSignal,
        12_000
      )
      return { sceneName: snapshot.sceneName, sentenceId: snapshot.sentenceId }
    })
  }

  async syncScene(
    scene: ParsedScene,
    target: ScenePreviewTarget,
    signal?: AbortSignal
  ): Promise<ScenePreviewResult> {
    if (target.contentDigest !== scene.contentDigest) {
      return {
        status: 'failed',
        target,
        failure: { kind: 'content-changed', message: '场景内容摘要已变化，旧定位已失效' }
      }
    }
    try {
      return await this.withOperation(signal, async (operationSignal) => {
        const connection = await this.connection.waitUntilReady(operationSignal)
        const expectedSceneName = sceneName(scene)
        const stopSentenceId = this.engineSentenceId(scene, target) + 1
        const snapshot = this.connection.waitForSnapshot(
          connection,
          expectedSceneName,
          stopSentenceId,
          operationSignal,
          this.timeoutMs,
          true
        )
        await this.connection.sendRequest(
          connection,
          'preview.command.sync-scene',
          {
            sceneName: expectedSceneName,
            sentenceId: stopSentenceId,
            debugVariables: [],
            settleMode: 'normal'
          },
          operationSignal
        )
        const stage = await snapshot
        return {
          status: 'located',
          target,
          snapshot: {
            sceneFile: target.sceneFile,
            sentenceSequence: target.sentenceSequence,
            contentDigest: target.contentDigest,
            stageState: stage.stageState
          }
        }
      })
    } catch (error) {
      return { status: 'failed', target, failure: errorForFailure(error) }
    }
  }

  async runSceneContent(
    scene: ParsedScene,
    contentDigest: string,
    signal?: AbortSignal
  ): Promise<void> {
    if (contentDigest !== scene.contentDigest)
      throw new WebgalInfrastructureError('inconsistent-read', '场景内容摘要已变化')
    await this.runCommand(
      'preview.command.run-scene-content',
      { sceneContent: scene.sourceFile.text ?? '', debugVariables: [], contentDigest },
      signal
    )
  }

  async runSnippet(content: string, contentDigest: string, signal?: AbortSignal): Promise<void> {
    await this.runCommand(
      'preview.command.run-snippet',
      { snippet: content, debugVariables: [], contentDigest },
      signal
    )
  }

  async reloadTemplates(signal?: AbortSignal): Promise<void> {
    await this.runCommand('preview.command.reload-templates', {}, signal)
  }

  async setEffect(effect: ScenePreviewEffect, signal?: AbortSignal): Promise<void> {
    await this.runCommand('preview.command.set-effect', effect, signal)
  }

  async setComponentVisibility(
    visibility: Readonly<Record<string, boolean>>,
    signal?: AbortSignal
  ): Promise<void> {
    await this.runCommand('preview.command.set-component-visibility', visibility, signal)
  }

  async setFontOptimization(enabled: boolean, signal?: AbortSignal): Promise<void> {
    await this.runCommand('preview.command.set-font-optimization', { enabled }, signal)
  }

  async setTextReadMode(enabled: boolean, signal?: AbortSignal): Promise<void> {
    await this.runCommand('preview.command.set-text-read-mode', { isRead: enabled }, signal)
  }

  async dispose(): Promise<void> {
    if (this.disposed) return
    this.disposed = true
    const cancellation = new WebgalInfrastructureError('preview-cancelled', '预览会话已销毁')
    this.activeOperation?.controller.abort(
      new WebgalInfrastructureError('preview-cancelled', '预览会话已销毁')
    )
    await this.connection.dispose(cancellation)
  }

  private async runCommand(type: string, payload: unknown, signal?: AbortSignal): Promise<void> {
    await this.withOperation(signal, async (operationSignal) => {
      const connection = await this.connection.waitUntilReady(operationSignal)
      await this.connection.sendRequest(
        connection,
        type,
        { ...(payload as Record<string, unknown>), sessionId: connection.id },
        operationSignal
      )
    })
  }

  private async withOperation<T>(
    signal: AbortSignal | undefined,
    action: (operationSignal: AbortSignal) => Promise<T>
  ): Promise<T> {
    if (this.disposed) throw new WebgalInfrastructureError('preview-cancelled', '预览会话已销毁')
    if (signal?.aborted) throw cancellationError(signal)
    this.activeOperation?.controller.abort({ kind: 'stale-response' })
    const controller = new AbortController()
    const operation: ActiveOperation = { controller }
    this.activeOperation = operation
    const abort = (): void => controller.abort(signal?.reason)
    signal?.addEventListener('abort', abort, { once: true })
    try {
      return await action(controller.signal)
    } catch (error) {
      if (controller.signal.aborted) throw cancellationError(controller.signal)
      throw error
    } finally {
      signal?.removeEventListener('abort', abort)
      if (this.activeOperation === operation) this.activeOperation = undefined
    }
  }

  private engineSentenceId(scene: ParsedScene, target: ScenePreviewTarget): number {
    const sentence = scene.sentences.find((item) => item.sequence === target.sentenceSequence)
    if (!sentence)
      throw new WebgalInfrastructureError('inconsistent-read', '目标语句不属于当前场景内容')
    return sentence.engineSentenceIndex
  }
}
