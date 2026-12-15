import { AppException } from '@common/errors/AppException'
import { ErrorCodes } from '@common/errors/ErrorCodes'
import type { PreviewErrorCode, PreviewError, PreviewRecoveryAction } from '@shared/scene-preview'

export const ScenePreviewErrorCodes = {
  invalidSceneIdentity: 4501,
  duplicateDialogueId: 4502,
  invalidSnapshotEntry: 4503,
  emptyEditSet: 4504,
  duplicateEditDialogueId: 4505,
  dialogueTargetMissing: 4506,
  dialogueNotEditable: 4507,
  invalidDialogueText: 4508,
  blankDialogueText: 4509,
  blankDialogueId: 4510,
  candidateSessionMissing: 4511,
  candidateSessionExpired: 4512,
  candidateSessionMismatch: 4513,
  candidateSourceForbidden: 4514,
  candidateSourceUnavailable: 4515,
  candidateSourceChanged: 4516,
  candidateCompatibilityUnavailable: 4517
} as const

export type ScenePreviewErrorCode =
  (typeof ScenePreviewErrorCodes)[keyof typeof ScenePreviewErrorCodes]

export const scenePreviewErrorMessages: Record<ScenePreviewErrorCode, string> = {
  [ScenePreviewErrorCodes.invalidSceneIdentity]: '场景身份无效',
  [ScenePreviewErrorCodes.duplicateDialogueId]: '台词身份重复',
  [ScenePreviewErrorCodes.invalidSnapshotEntry]: '台词快照无效',
  [ScenePreviewErrorCodes.emptyEditSet]: '没有要保存的台词正文',
  [ScenePreviewErrorCodes.duplicateEditDialogueId]: '同一次修改不能重复同一句台词',
  [ScenePreviewErrorCodes.dialogueTargetMissing]: '要修改的台词不在当前场景',
  [ScenePreviewErrorCodes.dialogueNotEditable]: '这句台词不能修改',
  [ScenePreviewErrorCodes.invalidDialogueText]: '台词正文无效',
  [ScenePreviewErrorCodes.blankDialogueText]: '台词正文不能为空',
  [ScenePreviewErrorCodes.blankDialogueId]: '台词身份无效',
  [ScenePreviewErrorCodes.candidateSessionMissing]: '候选预览会话不存在',
  [ScenePreviewErrorCodes.candidateSessionExpired]: '候选预览会话已过期',
  [ScenePreviewErrorCodes.candidateSessionMismatch]: '候选预览会话与当前场景不一致',
  [ScenePreviewErrorCodes.candidateSourceForbidden]: '候选源不可读取',
  [ScenePreviewErrorCodes.candidateSourceUnavailable]: '候选源暂时不可用',
  [ScenePreviewErrorCodes.candidateSourceChanged]: '候选内容在读取期间发生了变化',
  [ScenePreviewErrorCodes.candidateCompatibilityUnavailable]: '候选预览版本事实不可用'
}

export const previewErrorMessages: Record<PreviewErrorCode, string> = {
  invalidRequest: '预览请求无效',
  sceneUnavailable: '当前场景不可用',
  sceneArtifactMissing: '当前场景还没有可预览的内容',
  contentUnreadable: '当前场景内容无法读取',
  sessionNotFound: '预览会话不存在',
  sessionClosed: '预览会话已关闭',
  prepareAlreadyDone: '舞台已经准备完成',
  prepareFailed: '舞台准备失败',
  runtimeNotPrepared: '舞台尚未准备',
  runtimeNotReady: '舞台尚未就绪',
  runtimeDisconnected: '舞台连接已断开',
  commandTimeout: '舞台没有及时确认',
  staleRuntimeGeneration: '舞台已经更换，请使用当前舞台',
  branchChoiceRequired: '需要先选择分支',
  locateNotReached: '目标台词没有到达',
  positionCaptureFailed: '未能确认当前播放位置',
  restoreFailed: '预览没有回到原来的位置',
  restoreTargetMissing: '没有可恢复的播放位置',
  restorePositionMismatch: '恢复后的位置与保存前不一致',
  playbackCompleted: '本场已经播放结束',
  contentBasisChanged: '场景内容已经变化，请重新打开',
  contentLocked: '当前场景已锁定，不能修改',
  dialogueObjectInvalid: '要修改的台词已失效',
  saveRequestReused: '同一次保存不能改用不同内容',
  saveOutcomeUnknown: '保存结果尚未核对',
  saveNotConfirmed: '这次保存尚未确认',
  saveSettlementConflict: '保存记录与当前场景不一致',
  previewUpdatePending: '保存后的预览尚未恢复',
  engineCapabilityUnavailable: '当前舞台不能暂停、继续、捕获或恢复'
}

export const previewErrorRecovery: Record<PreviewErrorCode, PreviewRecoveryAction> = {
  invalidRequest: 'none',
  sceneUnavailable: 'reopen',
  sceneArtifactMissing: 'none',
  contentUnreadable: 'reopen',
  sessionNotFound: 'reopen',
  sessionClosed: 'reopen',
  prepareAlreadyDone: 'none',
  prepareFailed: 'prepare',
  runtimeNotPrepared: 'prepare',
  runtimeNotReady: 'retry',
  runtimeDisconnected: 'prepare',
  commandTimeout: 'retry',
  staleRuntimeGeneration: 'none',
  branchChoiceRequired: 'none',
  locateNotReached: 'retry',
  positionCaptureFailed: 'retry',
  restoreFailed: 'retryPreviewUpdate',
  restoreTargetMissing: 'none',
  restorePositionMismatch: 'retryPreviewUpdate',
  playbackCompleted: 'replay',
  contentBasisChanged: 'reopen',
  contentLocked: 'none',
  dialogueObjectInvalid: 'reopen',
  saveRequestReused: 'none',
  saveOutcomeUnknown: 'querySettlement',
  saveNotConfirmed: 'querySettlement',
  saveSettlementConflict: 'querySettlement',
  previewUpdatePending: 'retryPreviewUpdate',
  engineCapabilityUnavailable: 'none'
}

const domainRejectionCodes: Partial<Record<number, PreviewErrorCode>> = {
  [ScenePreviewErrorCodes.duplicateEditDialogueId]: 'dialogueObjectInvalid',
  [ScenePreviewErrorCodes.dialogueTargetMissing]: 'dialogueObjectInvalid',
  [ScenePreviewErrorCodes.dialogueNotEditable]: 'contentLocked',
  [ScenePreviewErrorCodes.invalidDialogueText]: 'dialogueObjectInvalid',
  [ScenePreviewErrorCodes.blankDialogueText]: 'dialogueObjectInvalid',
  [ScenePreviewErrorCodes.blankDialogueId]: 'dialogueObjectInvalid',
  [ScenePreviewErrorCodes.emptyEditSet]: 'invalidRequest',
  [ScenePreviewErrorCodes.invalidSceneIdentity]: 'sceneUnavailable',
  [ScenePreviewErrorCodes.duplicateDialogueId]: 'contentUnreadable',
  [ScenePreviewErrorCodes.invalidSnapshotEntry]: 'contentUnreadable'
}

export function previewError(code: PreviewErrorCode, dialogueId?: string): PreviewError {
  return {
    code,
    message: previewErrorMessages[code],
    recovery: previewErrorRecovery[code],
    ...(dialogueId === undefined ? {} : { dialogueId })
  }
}

export function previewFailure(code: PreviewErrorCode): AppException {
  return new AppException({
    code: ErrorCodes.invalidRequest,
    msg: previewErrorMessages[code],
    cause: code
  })
}

export function rejectionFromDomain(error: unknown): PreviewError | undefined {
  if (!(error instanceof AppException)) return undefined
  const code = domainRejectionCodes[error.code]
  return code === undefined ? undefined : previewError(code)
}

export function openFailureCode(error: unknown): PreviewErrorCode {
  if (error instanceof AppException && error.code === ErrorCodes.forbidden)
    return 'sceneUnavailable'
  if (error instanceof AppException && error.code === ErrorCodes.invalidRequest) {
    return 'sceneUnavailable'
  }
  return 'contentUnreadable'
}

export function requireSceneIdentity(projectId: string, sceneId: string): void {
  if (projectId.trim() === '' || sceneId.trim() === '') throw previewFailure('invalidRequest')
}

export function requireRequestId(requestId: string): void {
  if (requestId.trim() === '') throw previewFailure('invalidRequest')
}
