import { createHash } from 'node:crypto'

export interface SceneTextOverlay {
  readonly previewSessionId: string
  readonly sceneFileName: string
  readonly editRevision: number
  readonly text: string
  readonly digest: string
  readonly runtimeGeneration: number
}

export interface SceneTextOverlayScope {
  readonly previewSessionId: string
  readonly runtimeGeneration?: number
}

export type SceneOverlayUnavailableReason =
  | 'stale-revision'
  | 'stale-generation'
  | 'foreign-session'
  | 'digest-mismatch'
  | 'invalid-overlay'

export class SceneOverlayUnavailable extends Error {
  readonly name = 'SceneOverlayUnavailable'

  constructor(readonly reason: SceneOverlayUnavailableReason) {
    super('场景覆盖不可用')
  }
}

export interface ActiveSceneTextOverlay extends SceneTextOverlay {
  readonly acceptedAt: number
}

/**
 * 只保留当前预览会话接受过的内存场景文本。
 * 校验顺序决定错误原因：会话归属优先于修订新鲜度，摘要不匹配不能覆盖旧内容。
 */
export class SceneTextOverlayState {
  private overlay: ActiveSceneTextOverlay | undefined
  private serial = 0

  set(overlay: SceneTextOverlay): void {
    const fileName = overlay.sceneFileName
    if (
      fileName === '' ||
      fileName === '.' ||
      fileName === '..' ||
      fileName.includes('/') ||
      fileName.includes('\\') ||
      fileName.includes('\0') ||
      !fileName.endsWith('.txt') ||
      overlay.previewSessionId.trim() === '' ||
      !Number.isSafeInteger(overlay.editRevision) ||
      overlay.editRevision <= 0 ||
      !Number.isSafeInteger(overlay.runtimeGeneration) ||
      overlay.runtimeGeneration <= 0
    ) {
      throw new SceneOverlayUnavailable('invalid-overlay')
    }
    if (overlay.digest !== createHash('sha256').update(overlay.text, 'utf8').digest('hex')) {
      throw new SceneOverlayUnavailable('digest-mismatch')
    }
    const current = this.overlay
    if (current && current.previewSessionId !== overlay.previewSessionId) {
      throw new SceneOverlayUnavailable('foreign-session')
    }
    if (current && current.sceneFileName === overlay.sceneFileName) {
      if (overlay.editRevision < current.editRevision) {
        throw new SceneOverlayUnavailable('stale-revision')
      }
      if (overlay.runtimeGeneration < current.runtimeGeneration) {
        throw new SceneOverlayUnavailable('stale-generation')
      }
    }
    this.serial += 1
    this.overlay = { ...overlay, acceptedAt: this.serial }
  }

  currentRevision(scope: SceneTextOverlayScope): number {
    const current = this.overlay
    if (!current || current.previewSessionId !== scope.previewSessionId) return 0
    if (
      scope.runtimeGeneration !== undefined &&
      current.runtimeGeneration !== scope.runtimeGeneration
    ) {
      return 0
    }
    return current.editRevision
  }

  clear(scope: SceneTextOverlayScope): void {
    const current = this.overlay
    if (!current || current.previewSessionId !== scope.previewSessionId) return
    if (
      scope.runtimeGeneration !== undefined &&
      current.runtimeGeneration !== scope.runtimeGeneration
    ) {
      return
    }
    this.overlay = undefined
  }

  reset(): void {
    this.overlay = undefined
  }

  accepted(): ActiveSceneTextOverlay | undefined {
    return this.overlay
  }
}
