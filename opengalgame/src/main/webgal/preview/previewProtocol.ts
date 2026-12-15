import { basename } from 'node:path'

import type { ParsedScene, SceneSourceRange } from '@main/scenes/ParsedScene'

import { WEBGAL_COMPATIBILITY_PROFILE } from '../compatibility/WebgalCompatibilityProfile'
import { WebgalInfrastructureError } from '../WebgalInfrastructureError'

export type PreviewFailureKind =
  | 'not-ready'
  | 'incompatible'
  | 'content-changed'
  | 'timeout'
  | 'no-progress'
  | 'runtime-error'
  | 'disconnected'
  | 'cancelled'
  | 'stale-response'

export interface ScenePreviewTarget {
  readonly sceneFile: string
  readonly sentenceSequence: number
  readonly contentDigest: string
  readonly sourceRange: SceneSourceRange
}

export interface ScenePreviewStageSnapshot {
  readonly sceneFile: string
  readonly sentenceSequence: number
  readonly contentDigest: string
  readonly stageState: unknown
}

export interface ScenePreviewEffect {
  readonly target: string
  readonly phase: 'preview' | 'commit'
  readonly transform: unknown
}

export interface ScenePreviewResult {
  readonly status: 'located' | 'failed'
  readonly target?: ScenePreviewTarget
  readonly snapshot?: ScenePreviewStageSnapshot
  readonly failure?: { readonly kind: PreviewFailureKind; readonly message: string }
}

export type ProtocolKind = 'event' | 'request' | 'response' | 'error'

export interface ProtocolEnvelope {
  readonly kind: ProtocolKind
  readonly type: string
  readonly requestId?: string
  readonly payload?: unknown
  readonly error?: { readonly code: string; readonly message?: string }
}

export type StageSnapshot = {
  readonly sceneName: string
  readonly sentenceId: number
  readonly stageState: unknown
}

export const SUPPORTED_PREVIEW_COMMANDS: ReadonlySet<string> = new Set(
  WEBGAL_COMPATIBILITY_PROFILE.previewCommands
)

export function isProtocolEnvelope(value: unknown): value is ProtocolEnvelope {
  if (!value || typeof value !== 'object') return false
  const envelope = value as Record<string, unknown>
  if (!['event', 'request', 'response', 'error'].includes(String(envelope.kind))) return false
  if (
    typeof envelope.type !== 'string' ||
    (typeof envelope.payload === 'undefined' && envelope.kind !== 'error')
  )
    return false
  if (
    (envelope.kind === 'request' || envelope.kind === 'response' || envelope.kind === 'error') &&
    typeof envelope.requestId !== 'string'
  ) {
    return false
  }
  if (envelope.kind === 'error') {
    const error = envelope.error
    if (
      !error ||
      typeof error !== 'object' ||
      typeof (error as Record<string, unknown>).code !== 'string'
    )
      return false
  }
  return true
}

export function requestId(): string {
  return `req-${Date.now()}-${Math.random().toString(16).slice(2)}`
}

export function sceneName(scene: ParsedScene): string {
  return basename(scene.sourceFile.relativePath.replaceAll('\\', '/'))
}

export function sceneLabel(sceneName: string): string {
  return sceneName.replace(/\.txt$/u, '')
}

export function cancellationError(signal: AbortSignal): WebgalInfrastructureError {
  const reason = signal.reason as { kind?: string } | undefined
  if (reason?.kind === 'stale-response') {
    return new WebgalInfrastructureError('preview-stale', '预览响应已过期，当前请求已取代旧请求')
  }
  return new WebgalInfrastructureError('preview-cancelled', '预览请求已取消')
}

export function errorForFailure(error: unknown): { kind: PreviewFailureKind; message: string } {
  if (error instanceof WebgalInfrastructureError) {
    const kinds: Partial<Record<WebgalInfrastructureError['kind'], PreviewFailureKind>> = {
      'preview-timeout': 'timeout',
      'preview-not-ready': 'not-ready',
      'preview-no-progress': 'no-progress',
      'preview-cancelled': 'cancelled',
      'preview-stale': 'stale-response',
      'preview-disconnected': 'disconnected',
      'incompatible-runtime': 'incompatible',
      'inconsistent-read': 'content-changed',
      'runtime-error': 'runtime-error'
    }
    return { kind: kinds[error.kind] ?? 'runtime-error', message: error.message }
  }
  return {
    kind: 'runtime-error',
    message: error instanceof Error ? error.message : 'WebGAL 预览失败'
  }
}
