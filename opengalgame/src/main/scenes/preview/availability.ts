import type {
  ReadScenePreviewAvailability,
  ScenePreviewAvailability
} from '@shared/scene-preview'
import { AppException } from '@common/errors/AppException'

import { requireSceneIdentity } from './errors'
import type { ScenePreviewArtifactGateway, ScenePreviewArtifactReport } from './source'

const blockedMessages = {
  noArtifact: '当前场景还没有可预览的内容',
  readUnavailable: '当前场景暂时无法读取'
} as const

export type AvailabilityDependencies = {
  readonly artifacts: ScenePreviewArtifactGateway
}

export async function readScenePreviewAvailability(
  deps: AvailabilityDependencies,
  request: ReadScenePreviewAvailability
): Promise<ScenePreviewAvailability> {
  requireSceneIdentity(request.projectId, request.sceneId)
  let report: ScenePreviewArtifactReport
  try {
    report = await deps.artifacts.readSceneArtifact(request)
  } catch (error) {
    if (error instanceof AppException) {
      return {
        status: 'blocked',
        reason: 'sceneUnavailable',
        message: '当前场景不可用'
      }
    }
    return {
      status: 'blocked',
      reason: 'readUnavailable',
      message: blockedMessages.readUnavailable
    }
  }
  if (report.status === 'available') return { status: 'available' }
  const reason = report.status === 'missing' ? 'noArtifact' : 'readUnavailable'
  return { status: 'blocked', reason, message: blockedMessages[reason] }
}
