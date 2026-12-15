import type { SaveSceneCanvasArrangement } from '@shared/scene-canvas'
import { AppException } from '@common/errors/AppException'
import { ProjectErrorCodes } from '@shared/projects'
import { SceneCanvasErrorCodes } from '@shared/sceneCanvasErrorCodes'
import type { SceneCanvasVersionSettlement } from '../models/SceneCanvasSaveFacts'
import type { SceneCanvasApplicationDependencies } from './sceneCanvasDependencies'
import { requireSameCanvas, sameArrangement, toDomain } from './sceneCanvasMapping'
import { validateSceneCanvasArrangement } from './validateSceneCanvasArrangement'

export type PendingCanvasOperation = { operationId?: string }

export async function saveSceneCanvasArrangement(
  deps: SceneCanvasApplicationDependencies,
  pending: PendingCanvasOperation,
  request: SaveSceneCanvasArrangement
): Promise<void> {
  const arrangement = structuredClone(request.arrangement)
  requireSameCanvas(request, arrangement)
  validateSceneCanvasArrangement(toDomain(arrangement))
  await requirePreviousSettlement(deps, pending)
  await requireReadyWorkspace(deps, request.projectId)
  const current = await deps.persistence.readArrangement(
    request.projectId,
    request.sceneId,
    request.canvasId
  )
  if (current === null || !sameArrangement(current.arrangement, arrangement)) {
    try {
      await deps.persistence.writeArrangement(arrangement, current)
    } catch (error) {
      throw new AppException({
        code: SceneCanvasErrorCodes.persistFailed,
        msg: '编排没能写入',
        cause: error
      })
    }
  }
  const operationId = deps.nextId()
  let settlement: SceneCanvasVersionSettlement
  try {
    settlement = await deps.versions.keepArrangement({
      projectId: request.projectId,
      sceneId: request.sceneId,
      canvasId: request.canvasId,
      reason: request.reason,
      arrangement,
      operationId
    })
  } catch (error) {
    pending.operationId = operationId
    throw new AppException({
      code: SceneCanvasErrorCodes.commitUnknown,
      msg: '编排提交结果尚未查明',
      cause: error
    })
  }
  if (settlement.state === 'kept') return
  if (settlement.state === 'unknown') {
    pending.operationId = operationId
    throw new AppException({
      code: SceneCanvasErrorCodes.commitUnknown,
      msg: '编排提交结果尚未查明'
    })
  }
  throw new AppException({
    code: SceneCanvasErrorCodes.commitFailed,
    msg: '编排已落盘，但还没进入作品修订'
  })
}

async function requirePreviousSettlement(
  deps: SceneCanvasApplicationDependencies,
  pending: PendingCanvasOperation
): Promise<void> {
  const operationId = pending.operationId
  if (operationId === undefined) return
  let settlement: SceneCanvasVersionSettlement
  try {
    settlement = await deps.versions.readSettlement(operationId)
  } catch (error) {
    throw new AppException({
      code: SceneCanvasErrorCodes.commitUnknown,
      msg: '编排提交结果尚未查明',
      cause: error
    })
  }
  if (settlement.state === 'unknown') {
    throw new AppException({
      code: SceneCanvasErrorCodes.commitUnknown,
      msg: '编排提交结果尚未查明'
    })
  }
  pending.operationId = undefined
}

async function requireReadyWorkspace(
  deps: SceneCanvasApplicationDependencies,
  projectId: string
): Promise<void> {
  const inspection = await deps.workspace.inspectProjectWorkspace({ projectId })
  if (inspection.ready) return
  throw new AppException({
    code: ProjectErrorCodes.workspaceNotReady,
    msg: '工程初始化未完成，请重新构建'
  })
}
