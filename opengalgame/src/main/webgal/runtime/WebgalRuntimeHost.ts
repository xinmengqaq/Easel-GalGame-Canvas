import type { WebgalRuntimeBuildEvidence } from '../compatibility/WebgalCompatibilityProfile'

import type { EngineExtensionOptions } from './engineExtension'
import type { SceneTextOverlay, SceneTextOverlayScope } from './sceneTextOverlay'

export interface WebgalRuntimeRequest {
  readonly path: string
  readonly statusCode: number
}

export interface WebgalPreviewConnection {
  readonly id: string
  send(message: unknown): void
  onMessage(listener: (message: unknown) => void): () => void
  onClose(listener: (reason?: string) => void): () => void
  close(): void
}

export interface WebgalRuntimeHandle {
  readonly baseUrl: string
  readonly previewUrl: string
  readonly port: number
  readonly build: WebgalRuntimeBuildEvidence
  /** 宿主是否启用了受限自动开始；只有启用时才等待真实游戏快照。 */
  readonly autoStart: boolean
}

export interface WebgalRuntimeHost {
  start(): Promise<WebgalRuntimeHandle>
  onPreviewConnection(listener: (connection: WebgalPreviewConnection) => void): () => void
  onRequest(listener: (request: WebgalRuntimeRequest) => void): () => void
  getHandle(): WebgalRuntimeHandle | undefined
  useProjectRoot(projectRoot: string): Promise<void>
  setSceneTextOverlay(overlay: SceneTextOverlay): Promise<void>
  currentSceneTextOverlayRevision(scope: SceneTextOverlayScope): Promise<number>
  clearSceneTextOverlay(scope: SceneTextOverlayScope): Promise<void>
  previewConnections(): readonly WebgalPreviewConnection[]
  dispose(): Promise<void>
}

export interface WebgalRuntimeHostOptions {
  readonly projectRoot?: string
  readonly engineRoot: string
  readonly host?: string
  readonly port?: number
  readonly engineExtension?: EngineExtensionOptions
}
