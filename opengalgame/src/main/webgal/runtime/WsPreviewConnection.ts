import type { WebSocket } from 'ws'

import type { WebgalPreviewConnection } from './WebgalRuntimeHost'

export class WsPreviewConnection implements WebgalPreviewConnection {
  readonly id = `preview-${Date.now()}-${Math.random().toString(16).slice(2)}`
  private readonly messageListeners = new Set<(message: unknown) => void>()
  private readonly closeListeners = new Set<(reason?: string) => void>()
  private closed = false

  constructor(private readonly socket: WebSocket) {
    socket.on('message', (data) => {
      let message: unknown
      try {
        message = JSON.parse(data.toString())
      } catch {
        return
      }
      for (const listener of this.messageListeners) listener(message)
    })
    socket.on('close', () => this.finish('socket closed'))
    socket.on('error', (error) => this.finish(error.message))
  }

  send(message: unknown): void {
    if (this.closed || this.socket.readyState !== this.socket.OPEN) {
      throw new Error('WebGAL 预览连接已关闭')
    }
    this.socket.send(JSON.stringify(message))
  }

  onMessage(listener: (message: unknown) => void): () => void {
    this.messageListeners.add(listener)
    return () => this.messageListeners.delete(listener)
  }

  onClose(listener: (reason?: string) => void): () => void {
    this.closeListeners.add(listener)
    return () => this.closeListeners.delete(listener)
  }

  close(): void {
    if (this.closed) return
    this.socket.close()
    this.finish('closed by host')
  }

  private finish(reason?: string): void {
    if (this.closed) return
    this.closed = true
    for (const listener of this.closeListeners) listener(reason)
    this.messageListeners.clear()
    this.closeListeners.clear()
  }
}
