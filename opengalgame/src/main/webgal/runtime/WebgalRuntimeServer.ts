import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { lstat, readFile, realpath } from 'node:fs/promises'
import { isAbsolute, join, resolve } from 'node:path'
import type { Duplex } from 'node:stream'
import { WebSocketServer } from 'ws'

import { isInsideRoot } from '../assetPath'
import {
  assertWebgalRuntimeCompatibility,
  WEBGAL_COMPATIBILITY_PROFILE,
  type WebgalRuntimeBuildEvidence
} from '../compatibility/WebgalCompatibilityProfile'

import {
  buildEngineExtensionScriptTag,
  DEFAULT_SUPPORTED_ENGINE_VERSIONS,
  ENGINE_EXTENSION_SCRIPT_PATH,
  injectEngineExtensionHtml
} from './engineExtension'
import { ENGINE_EXTENSION_SCRIPT } from './engineExtensionScript'
import { contentType, resolveRuntimeFile, safePathname, writeText } from './runtimeHttp'
import {
  SceneTextOverlayState,
  type SceneTextOverlay,
  type SceneTextOverlayScope
} from './sceneTextOverlay'
import type {
  WebgalPreviewConnection,
  WebgalRuntimeHandle,
  WebgalRuntimeHost,
  WebgalRuntimeHostOptions,
  WebgalRuntimeRequest
} from './WebgalRuntimeHost'
import { WsPreviewConnection } from './WsPreviewConnection'

export class WebgalRuntimeServer implements WebgalRuntimeHost {
  private readonly previewListeners = new Set<(connection: WebgalPreviewConnection) => void>()
  private readonly requestListeners = new Set<(request: WebgalRuntimeRequest) => void>()
  private readonly connections = new Set<WsPreviewConnection>()
  private readonly overlayState = new SceneTextOverlayState()
  private server: ReturnType<typeof createServer> | undefined
  private sockets: WebSocketServer | undefined
  private projectRoot: string | undefined
  private engineDist: string | undefined
  private runtimeBuild: WebgalRuntimeBuildEvidence | undefined
  private handle: WebgalRuntimeHandle | undefined

  constructor(private readonly options: WebgalRuntimeHostOptions) {}

  async start(): Promise<WebgalRuntimeHandle> {
    if (this.handle) return this.handle
    const configuredRoot = this.options.projectRoot
    if (configuredRoot !== undefined) {
      this.projectRoot = await realpath(resolve(configuredRoot))
    }
    const engineRoot = await realpath(resolve(this.options.engineRoot))
    this.engineDist = join(engineRoot, 'dist')
    const build = await assertWebgalRuntimeCompatibility(engineRoot)
    this.runtimeBuild = build
    this.server = createServer((request, response) => {
      void this.serve(request, response)
    })
    this.sockets = new WebSocketServer({
      noServer: true,
      handleProtocols: (protocols) =>
        protocols.has(WEBGAL_COMPATIBILITY_PROFILE.previewProtocol)
          ? WEBGAL_COMPATIBILITY_PROFILE.previewProtocol
          : false
    })
    this.server.on('upgrade', (request, socket, head) => this.upgrade(request, socket, head))
    await new Promise<void>((resolveListen, reject) => {
      const server = this.server
      if (!server) return reject(new Error('WebGAL 运行时服务器未创建'))
      const onError = (error: Error): void => {
        server.off('error', onError)
        reject(error)
      }
      server.once('error', onError)
      server.listen(this.options.port ?? 0, this.options.host ?? '127.0.0.1', () => {
        server.off('error', onError)
        resolveListen()
      })
    })
    const address = this.server.address()
    if (!address || typeof address === 'string') throw new Error('无法取得 WebGAL 运行时端口')
    const host = this.options.host ?? '127.0.0.1'
    const baseUrl = `http://${host}:${address.port}`
    this.handle = {
      baseUrl,
      previewUrl: `ws://${host}:${address.port}${WEBGAL_COMPATIBILITY_PROFILE.previewPath}`,
      port: address.port,
      build,
      autoStart: this.engineExtensionEnabled() && this.options.engineExtension?.autoStart === true
    }
    return this.handle
  }

  onPreviewConnection(listener: (connection: WebgalPreviewConnection) => void): () => void {
    this.previewListeners.add(listener)
    return () => this.previewListeners.delete(listener)
  }

  onRequest(listener: (request: WebgalRuntimeRequest) => void): () => void {
    this.requestListeners.add(listener)
    return () => this.requestListeners.delete(listener)
  }
  getHandle(): WebgalRuntimeHandle | undefined {
    return this.handle
  }

  async useProjectRoot(projectRoot: string): Promise<void> {
    if (!isAbsolute(projectRoot)) throw new Error('预览工程根不可用')
    let lexical: string
    let resolved: string
    try {
      lexical = resolve(projectRoot)
      const linked = await lstat(lexical)
      const manifest = await lstat(join(lexical, '.opengalgame', 'manifest.json'))
      if (linked.isSymbolicLink() || !linked.isDirectory() || !manifest.isFile()) {
        throw new Error('预览工程根不可用')
      }
      resolved = await realpath(lexical)
      if (!isInsideRoot(lexical, resolved)) throw new Error('预览工程根不可用')
    } catch (error) {
      if (error instanceof Error && error.message === '预览工程根不可用') throw error
      throw new Error('预览工程根不可用')
    }
    if (this.projectRoot !== resolved) this.overlayState.reset()
    this.projectRoot = resolved
  }

  async setSceneTextOverlay(overlay: SceneTextOverlay): Promise<void> {
    this.overlayState.set(overlay)
  }

  async currentSceneTextOverlayRevision(scope: SceneTextOverlayScope): Promise<number> {
    return this.overlayState.currentRevision(scope)
  }

  async clearSceneTextOverlay(scope: SceneTextOverlayScope): Promise<void> {
    this.overlayState.clear(scope)
  }

  previewConnections(): readonly WebgalPreviewConnection[] {
    return [...this.connections]
  }
  async dispose(): Promise<void> {
    this.overlayState.reset()
    for (const connection of this.connections) connection.close()
    this.connections.clear()
    const sockets = this.sockets
    const server = this.server
    this.sockets = undefined
    this.server = undefined
    this.handle = undefined
    if (sockets) {
      await new Promise<void>((resolveClose, reject) => {
        sockets.close((error) => (error ? reject(error) : resolveClose()))
      })
    }
    if (!server) return
    await new Promise<void>((resolveClose, reject) => {
      server.close((error) => (error ? reject(error) : resolveClose()))
    })
  }

  private async serve(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const pathname = new URL(request.url ?? '/', 'http://127.0.0.1').pathname
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      writeText(response, 405, '运行时只允许 GET 或 HEAD')
      this.notifyRequest(pathname, 405)
      return
    }
    if (pathname === ENGINE_EXTENSION_SCRIPT_PATH) {
      this.serveEngineExtension(request, response, pathname)
      return
    }
    const safePath = safePathname(pathname)
    if (safePath === undefined) {
      writeText(response, 400, '非法运行时路径')
      this.notifyRequest(pathname, 400)
      return
    }
    const acceptedOverlay = this.overlayState.accepted()
    const overlay =
      acceptedOverlay && safePath === `game/scene/${acceptedOverlay.sceneFileName}`
        ? acceptedOverlay
        : undefined
    if (overlay) {
      const content = Buffer.from(overlay.text, 'utf8')
      response.writeHead(200, {
        'Content-Type': contentType(safePath),
        'Content-Length': String(content.byteLength),
        'Cache-Control': 'no-store'
      })
      if (request.method !== 'HEAD') response.end(content)
      else response.end()
      this.notifyRequest(pathname, 200)
      return
    }
    const resolved = await resolveRuntimeFile(safePath, this.engineDist, this.projectRoot)
    if (!resolved) {
      writeText(response, 404, '运行时文件不存在')
      this.notifyRequest(pathname, 404)
      return
    }
    try {
      const responseContentType =
        resolved.kind === 'file' ? contentType(resolved.filePath) : resolved.contentType
      const content =
        resolved.kind === 'file'
          ? this.injectEngineExtension(safePath, await readFile(resolved.filePath))
          : Buffer.from(resolved.body, 'utf8')
      response.writeHead(200, {
        'Content-Type': responseContentType,
        'Content-Length': String(content.byteLength),
        'Cache-Control': 'no-store'
      })
      if (request.method !== 'HEAD') response.end(content)
      else response.end()
      this.notifyRequest(pathname, 200)
    } catch {
      writeText(response, 500, '运行时文件读取失败')
      this.notifyRequest(pathname, 500)
    }
  }

  private upgrade(request: IncomingMessage, socket: Duplex, head: Buffer): void {
    const pathname = new URL(request.url ?? '/', 'http://127.0.0.1').pathname
    const requestedProtocols = request.headers['sec-websocket-protocol']
    const hasPreviewProtocol =
      typeof requestedProtocols === 'string' &&
      requestedProtocols
        .split(',')
        .some((protocol) => protocol.trim() === WEBGAL_COMPATIBILITY_PROFILE.previewProtocol)
    if (pathname !== WEBGAL_COMPATIBILITY_PROFILE.previewPath || !hasPreviewProtocol) {
      socket.destroy()
      return
    }
    this.sockets?.handleUpgrade(request, socket, head, (webSocket) => {
      const connection = new WsPreviewConnection(webSocket)
      this.connections.add(connection)
      connection.onClose(() => this.connections.delete(connection))
      for (const listener of this.previewListeners) listener(connection)
    })
  }

  private notifyRequest(path: string, statusCode: number): void {
    const request = { path, statusCode }
    for (const listener of this.requestListeners) listener(request)
  }

  private engineExtensionEnabled(): boolean {
    return this.options.engineExtension?.enabled !== false
  }

  private engineExtensionScriptTag(): string | undefined {
    const build = this.runtimeBuild
    if (!this.engineExtensionEnabled() || !build) return undefined
    return buildEngineExtensionScriptTag({
      engineVersion: build.engineVersion,
      supportedEngineVersions:
        this.options.engineExtension?.supportedEngineVersions ?? DEFAULT_SUPPORTED_ENGINE_VERSIONS,
      autoStart: this.options.engineExtension?.autoStart === true
    })
  }

  private injectEngineExtension(safePath: string, content: Buffer): Buffer {
    if (safePath !== '' && safePath !== 'index.html') return content
    const tag = this.engineExtensionScriptTag()
    if (!tag) return content
    const injected = injectEngineExtensionHtml(content.toString('utf8'), tag)
    return injected.injected ? Buffer.from(injected.html, 'utf8') : content
  }

  private serveEngineExtension(
    request: IncomingMessage,
    response: ServerResponse,
    pathname: string
  ): void {
    if (!this.engineExtensionEnabled()) {
      writeText(response, 404, '引擎扩展已关闭')
      this.notifyRequest(pathname, 404)
      return
    }
    const body = Buffer.from(ENGINE_EXTENSION_SCRIPT, 'utf8')
    response.writeHead(200, {
      'Content-Type': 'text/javascript; charset=utf-8',
      'Content-Length': String(body.byteLength),
      'Cache-Control': 'no-store'
    })
    if (request.method !== 'HEAD') response.end(body)
    else response.end()
    this.notifyRequest(pathname, 200)
  }
}
