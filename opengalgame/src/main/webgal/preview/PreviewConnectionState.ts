import { WebgalInfrastructureError } from '../WebgalInfrastructureError'
import type { WebgalPreviewConnection, WebgalRuntimeHost } from '../runtime/WebgalRuntimeHost'

import {
  cancellationError,
  isProtocolEnvelope,
  requestId,
  sceneLabel,
  SUPPORTED_PREVIEW_COMMANDS,
  type StageSnapshot
} from './previewProtocol'

type PendingResponse = {
  readonly connection: WebgalPreviewConnection
  readonly resolve: (payload: unknown) => void
  readonly reject: (error: Error) => void
  readonly timer: ReturnType<typeof setTimeout>
  readonly removeAbort?: () => void
}

type SnapshotWaiter = {
  readonly connection: WebgalPreviewConnection
  readonly sceneName: string
  readonly sentenceId: number | undefined
  readonly minimum: boolean
  readonly resolve: (snapshot: StageSnapshot) => void
  readonly reject: (error: Error) => void
  readonly cleanup: () => void
}

type ConnectionWaiter = {
  readonly resolve: (connection: WebgalPreviewConnection) => void
  readonly reject: (error: Error) => void
  readonly cleanup: () => void
}

type ReadyWaiter = {
  readonly resolve: () => void
  readonly reject: (error: Error) => void
  readonly cleanup: () => void
}

export interface PreviewConnectionStateOptions {
  readonly host: WebgalRuntimeHost
  readonly gameId?: string
  readonly embeddedLaunchId?: string
  readonly timeoutMs: number
}

/**
 * 管理一条预览连接上的注册、就绪、请求响应和舞台快照等待。
 * 新连接会先断开旧连接；销毁时先摘除宿主监听再关闭连接，避免回调复活已释放状态。
 */
export class PreviewConnectionState {
  private readonly timeoutMs: number
  private readonly pending = new Map<string, PendingResponse>()
  private readonly snapshotWaiters = new Set<SnapshotWaiter>()
  private connection: WebgalPreviewConnection | undefined
  private removeConnectionMessage: (() => void) | undefined
  private removeConnectionClose: (() => void) | undefined
  private readonly removeHostConnection: () => void
  private registered = false
  private ready = false
  private disposed = false
  private connectionWaiters: ConnectionWaiter[] = []
  private readyWaiters: ReadyWaiter[] = []
  private registrationWaiters: ReadyWaiter[] = []
  private readonly stageListeners = new Set<(snapshot: StageSnapshot) => void>()
  private readonly sentCommandListeners = new Set<(command: string) => void>()

  constructor(private readonly options: PreviewConnectionStateOptions) {
    this.timeoutMs = options.timeoutMs
    this.removeHostConnection = options.host.onPreviewConnection((connection) =>
      this.attachConnection(connection)
    )
  }

  get isDisposed(): boolean {
    return this.disposed
  }

  onStageSnapshot(listener: (snapshot: StageSnapshot) => void): () => void {
    this.stageListeners.add(listener)
    return () => {
      this.stageListeners.delete(listener)
    }
  }

  onSentCommand(listener: (command: string) => void): () => void {
    this.sentCommandListeners.add(listener)
    return () => {
      this.sentCommandListeners.delete(listener)
    }
  }

  async waitUntilReady(signal: AbortSignal): Promise<WebgalPreviewConnection> {
    if (this.disposed) throw new WebgalInfrastructureError('preview-cancelled', '预览会话已销毁')
    const connection = await this.waitForConnection(signal)
    if (this.disposed) throw new WebgalInfrastructureError('preview-cancelled', '预览会话已销毁')
    if (this.connection !== connection)
      throw new WebgalInfrastructureError('preview-disconnected', 'WebGAL 预览连接已替换')
    if (this.ready) return connection
    await new Promise<void>((resolve, reject) => {
      let settled = false
      const abort = (): void => {
        if (settled) return
        settled = true
        this.readyWaiters = this.readyWaiters.filter((item) => item !== waiter)
        waiter.cleanup()
        reject(cancellationError(signal))
      }
      const waiter: ReadyWaiter = {
        resolve: () => {
          if (settled) return
          settled = true
          waiter.cleanup()
          resolve()
        },
        reject: (error) => {
          if (settled) return
          settled = true
          waiter.cleanup()
          reject(error)
        },
        cleanup: () => signal.removeEventListener('abort', abort)
      }
      this.readyWaiters.push(waiter)
      if (signal.aborted) abort()
      else signal.addEventListener('abort', abort, { once: true })
    })
    return connection
  }

  waitForRegistered(signal: AbortSignal): Promise<void> {
    if (this.registered) return Promise.resolve()
    const { promise, resolve, reject } = Promise.withResolvers<void>()
    const timer = setTimeout(() => {
      stop()
      reject(new WebgalInfrastructureError('preview-not-ready', 'WebGAL 预览尚未注册'))
    }, 12_000)
    const abort = (): void => {
      stop()
      reject(cancellationError(signal))
    }
    const stop = (): void => {
      clearTimeout(timer)
      signal.removeEventListener('abort', abort)
      this.registrationWaiters = this.registrationWaiters.filter((item) => item !== waiter)
    }
    const waiter: ReadyWaiter = {
      resolve: () => {
        stop()
        resolve()
      },
      reject: (error) => {
        stop()
        reject(error)
      },
      cleanup: stop
    }
    this.registrationWaiters.push(waiter)
    if (this.registered) {
      stop()
      resolve()
    } else if (signal.aborted) abort()
    else signal.addEventListener('abort', abort, { once: true })
    return promise
  }

  waitForConnection(
    signal: AbortSignal,
    timeoutMs = this.timeoutMs
  ): Promise<WebgalPreviewConnection> {
    if (this.disposed)
      return Promise.reject(new WebgalInfrastructureError('preview-cancelled', '预览会话已销毁'))
    if (this.connection) return Promise.resolve(this.connection)
    return new Promise<WebgalPreviewConnection>((resolve, reject) => {
      let settled = false
      const abort = (): void => {
        if (settled) return
        settled = true
        this.connectionWaiters = this.connectionWaiters.filter((item) => item !== waiter)
        waiter.cleanup()
        reject(cancellationError(signal))
      }
      const waiter: ConnectionWaiter = {
        resolve: (connection) => {
          if (settled) return
          settled = true
          waiter.cleanup()
          resolve(connection)
        },
        reject: (error) => {
          if (settled) return
          settled = true
          waiter.cleanup()
          reject(error)
        },
        cleanup: () => {
          clearTimeout(timer)
          signal.removeEventListener('abort', abort)
        }
      }
      this.connectionWaiters.push(waiter)
      const timer = setTimeout(() => {
        if (settled) return
        settled = true
        this.connectionWaiters = this.connectionWaiters.filter((item) => item !== waiter)
        waiter.cleanup()
        reject(new WebgalInfrastructureError('preview-not-ready', 'WebGAL 预览尚未就绪'))
      }, timeoutMs)
      if (signal.aborted) abort()
      else signal.addEventListener('abort', abort, { once: true })
    })
  }

  sendRequest(
    connection: WebgalPreviewConnection,
    type: string,
    payload: unknown,
    signal: AbortSignal
  ): Promise<unknown> {
    if (!SUPPORTED_PREVIEW_COMMANDS.has(type)) {
      throw new WebgalInfrastructureError('preview-protocol', `不支持的 WebGAL 预览命令：${type}`)
    }
    if (this.disposed) throw new WebgalInfrastructureError('preview-cancelled', '预览会话已销毁')
    if (connection !== this.connection)
      throw new WebgalInfrastructureError('preview-disconnected', 'WebGAL 预览连接已替换')
    const id = requestId()
    return new Promise((resolve, reject) => {
      let settled = false
      const cleanup = (): void => {
        clearTimeout(timer)
        this.pending.delete(id)
        signal.removeEventListener('abort', abort)
      }
      const abort = (): void => {
        if (settled) return
        settled = true
        cleanup()
        reject(cancellationError(signal))
      }
      const timer = setTimeout(() => {
        if (settled) return
        settled = true
        cleanup()
        reject(new WebgalInfrastructureError('preview-timeout', `WebGAL 预览命令超时：${type}`))
      }, this.timeoutMs)
      if (signal.aborted) {
        clearTimeout(timer)
        reject(cancellationError(signal))
        return
      }
      signal.addEventListener('abort', abort, { once: true })
      this.pending.set(id, {
        connection,
        resolve,
        reject,
        timer,
        removeAbort: () => signal.removeEventListener('abort', abort)
      })
      try {
        connection.send({ kind: 'request', type, requestId: id, payload })
        for (const listener of this.sentCommandListeners) listener(type)
      } catch (error) {
        if (!settled) {
          settled = true
          cleanup()
          reject(error instanceof Error ? error : new Error('无法发送 WebGAL 预览命令'))
        }
      }
    })
  }

  waitForSnapshot(
    connection: WebgalPreviewConnection,
    expectedSceneName: string,
    sentenceId: number | undefined,
    signal: AbortSignal,
    timeoutMs = this.timeoutMs,
    minimum = false
  ): Promise<StageSnapshot> {
    if (this.disposed)
      return Promise.reject(new WebgalInfrastructureError('preview-cancelled', '预览会话已销毁'))
    if (connection !== this.connection)
      return Promise.reject(
        new WebgalInfrastructureError('preview-disconnected', 'WebGAL 预览连接已替换')
      )
    return new Promise((resolve, reject) => {
      let settled = false
      if (signal.aborted) {
        reject(cancellationError(signal))
        return
      }
      const abort = (): void => {
        if (settled) return
        settled = true
        cleanup()
        reject(cancellationError(signal))
      }
      const cleanup = (): void => {
        clearTimeout(timer)
        signal.removeEventListener('abort', abort)
        this.snapshotWaiters.delete(waiter)
      }
      const waiter: SnapshotWaiter = {
        connection,
        sceneName: expectedSceneName,
        sentenceId,
        minimum,
        resolve: (snapshot) => {
          if (settled) return
          settled = true
          cleanup()
          resolve(snapshot)
        },
        reject: (error) => {
          if (settled) return
          settled = true
          cleanup()
          reject(error)
        },
        cleanup
      }
      this.snapshotWaiters.add(waiter)
      const timer = setTimeout(() => {
        if (settled) return
        settled = true
        cleanup()
        reject(new WebgalInfrastructureError('preview-timeout', '等待 WebGAL 舞台状态超时'))
      }, timeoutMs)
      signal.addEventListener('abort', abort, { once: true })
      if (signal.aborted) abort()
    })
  }

  async dispose(cancellation: WebgalInfrastructureError): Promise<void> {
    if (this.disposed) return
    this.disposed = true
    this.removeHostConnection()
    const connection = this.connection
    this.detachConnection('preview disposed')
    connection?.close()
    for (const waiter of this.connectionWaiters.splice(0)) waiter.reject(cancellation)
    for (const waiter of this.readyWaiters.splice(0)) waiter.reject(cancellation)
    for (const waiter of [...this.snapshotWaiters]) waiter.reject(cancellation)
    this.stageListeners.clear()
    this.sentCommandListeners.clear()
    for (const [id, pending] of this.pending) {
      clearTimeout(pending.timer)
      pending.removeAbort?.()
      pending.reject(cancellation)
      this.pending.delete(id)
    }
  }

  private attachConnection(connection: WebgalPreviewConnection): void {
    if (this.disposed) {
      connection.close()
      return
    }
    this.detachConnection('new preview connection')
    this.connection = connection
    this.registered = false
    this.ready = false
    this.removeConnectionMessage = connection.onMessage((message) =>
      this.receive(connection, message)
    )
    this.removeConnectionClose = connection.onClose((reason) =>
      this.detachConnection(reason ?? 'preview disconnected')
    )
    for (const waiter of this.connectionWaiters.splice(0)) waiter.resolve(connection)
  }

  private detachConnection(reason: string): void {
    this.removeConnectionMessage?.()
    this.removeConnectionClose?.()
    this.removeConnectionMessage = undefined
    this.removeConnectionClose = undefined
    const previous = this.connection
    this.connection = undefined
    this.registered = false
    this.ready = false
    if (previous) {
      for (const [id, pending] of this.pending) {
        if (pending.connection !== previous) continue
        clearTimeout(pending.timer)
        pending.removeAbort?.()
        pending.reject(
          new WebgalInfrastructureError('preview-disconnected', `WebGAL 预览连接已断开：${reason}`)
        )
        this.pending.delete(id)
      }
      for (const waiter of [...this.snapshotWaiters]) {
        if (waiter.connection !== previous) continue
        waiter.reject(
          new WebgalInfrastructureError(
            'preview-disconnected',
            `WebGAL 舞台状态连接已断开：${reason}`
          )
        )
      }
    }
    for (const waiter of this.readyWaiters.splice(0))
      waiter.reject(new WebgalInfrastructureError('preview-disconnected', 'WebGAL 预览未就绪'))
  }

  private receive(connection: WebgalPreviewConnection, value: unknown): void {
    if (connection !== this.connection || !isProtocolEnvelope(value)) return
    if (value.kind === 'request' && value.type === 'session.register-preview') {
      try {
        connection.send({
          kind: 'response',
          type: value.type,
          requestId: value.requestId,
          payload: {
            gameId: this.options.gameId,
            embeddedLaunchId: this.options.embeddedLaunchId,
            sessionId: connection.id
          }
        })
        this.registered = true
        for (const waiter of this.registrationWaiters.splice(0)) waiter.resolve()
      } catch {
        this.detachConnection('无法回复注册请求')
      }
      return
    }
    if (value.kind === 'event' && value.type === 'preview.ready.updated') {
      const ready = value.payload as { ready?: unknown } | undefined
      if (this.registered && ready?.ready === true) {
        this.ready = true
        for (const waiter of this.readyWaiters.splice(0)) waiter.resolve()
      }
      return
    }
    if (value.kind === 'event' && value.type === 'preview.event.fast-preview-timeout') {
      for (const waiter of [...this.snapshotWaiters]) {
        if (waiter.connection !== connection) continue
        waiter.reject(
          new WebgalInfrastructureError('preview-no-progress', 'WebGAL 快速预览没有到达目标')
        )
      }
      return
    }
    if (value.kind === 'event' && value.type === 'stage.snapshot.updated') {
      const payload = value.payload as
        { sceneName?: unknown; sentenceId?: unknown; stageState?: unknown } | undefined
      if (typeof payload?.sceneName !== 'string' || typeof payload.sentenceId !== 'number') return
      const snapshot: StageSnapshot = {
        sceneName: payload.sceneName,
        sentenceId: payload.sentenceId,
        stageState: payload.stageState
      }
      for (const listener of this.stageListeners) listener(snapshot)
      for (const waiter of [...this.snapshotWaiters]) {
        if (
          waiter.connection !== connection ||
          (waiter.sceneName !== '' &&
            sceneLabel(waiter.sceneName) !== sceneLabel(snapshot.sceneName)) ||
          (waiter.sentenceId !== undefined &&
            (waiter.minimum
              ? snapshot.sentenceId < waiter.sentenceId
              : snapshot.sentenceId !== waiter.sentenceId))
        )
          continue
        waiter.resolve(snapshot)
      }
      return
    }
    if ((value.kind === 'response' || value.kind === 'error') && value.requestId) {
      const pending = this.pending.get(value.requestId)
      if (!pending || pending.connection !== connection) return
      this.pending.delete(value.requestId)
      clearTimeout(pending.timer)
      pending.removeAbort?.()
      if (value.kind === 'error') {
        pending.reject(
          new WebgalInfrastructureError(
            'runtime-error',
            value.error?.message ?? `WebGAL 预览命令失败：${value.type}`
          )
        )
      } else pending.resolve(value.payload)
    }
  }
}
