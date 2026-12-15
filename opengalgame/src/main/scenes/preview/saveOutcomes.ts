import type {
  DialogueSaveRequestIdentity,
  DialogueSaveSettlement,
  PreviewErrorCode,
  PreviewError
} from '@shared/scene-preview'
import { AppException } from '@common/errors/AppException'
import { ErrorCodes } from '@common/errors/ErrorCodes'

import { previewCallerOperationId } from './saveRecord'

export type PreviewSaveRefusalCode = Extract<
  PreviewErrorCode,
  'contentLocked' | 'contentBasisChanged' | 'dialogueObjectInvalid' | 'sessionClosed'
>

export type PreviewSaveIdentity = {
  readonly callerOperationId: string
  readonly request: DialogueSaveRequestIdentity
}

export function previewSaveIdentity(request: {
  projectId: string
  sceneId: string
  requestId: string
}): PreviewSaveIdentity {
  return {
    callerOperationId: previewCallerOperationId(
      request.projectId,
      request.sceneId,
      request.requestId
    ),
    request: {
      projectId: request.projectId,
      sceneId: request.sceneId,
      requestId: request.requestId
    }
  }
}

export function pending(identity: {
  request: DialogueSaveRequestIdentity
}): DialogueSaveSettlement {
  return {
    status: 'pendingVerification',
    request: identity.request,
    failure: {
      code: 'saveOutcomeUnknown',
      message: '保存结果尚未核对',
      recovery: 'querySettlement'
    }
  }
}

export function conflict(identity: {
  request: DialogueSaveRequestIdentity
}): DialogueSaveSettlement {
  return {
    status: 'conflict',
    request: identity.request,
    failure: { code: 'saveRequestReused', message: '同一次保存不能改用不同内容', recovery: 'none' }
  }
}

export function settlementConflict(identity: {
  request: DialogueSaveRequestIdentity
}): DialogueSaveSettlement {
  return {
    status: 'conflict',
    request: identity.request,
    failure: {
      code: 'saveSettlementConflict',
      message: '保存记录与当前场景不一致',
      recovery: 'querySettlement'
    }
  }
}

const refusalMessages = {
  contentLocked: '当前场景已锁定，不能修改',
  contentBasisChanged: '场景内容已经变化，请重新打开',
  dialogueObjectInvalid: '要修改的台词已失效',
  saveRequestReused: '同一次保存不能改用不同内容',
  sessionClosed: '预览会话已关闭'
} as const

export function commitRefusal(code: 'contentLocked' | 'contentBasisChanged'): AppException {
  return new AppException({
    code: ErrorCodes.operationConflict,
    msg: refusalMessages[code],
    cause: code
  })
}

export function isPreviewRefusal(
  error: unknown
): error is AppException & { cause: 'contentLocked' | 'contentBasisChanged' } {
  return (
    error instanceof AppException &&
    error.code === ErrorCodes.operationConflict &&
    (error.cause === 'contentLocked' || error.cause === 'contentBasisChanged')
  )
}

export function isPayloadConflict(error: unknown): boolean {
  return (
    error instanceof AppException &&
    error.code === ErrorCodes.operationConflict &&
    error.message === '同一次保存不能改用不同内容'
  )
}

export function previewRefusal(
  code:
    | 'contentLocked'
    | 'contentBasisChanged'
    | 'dialogueObjectInvalid'
    | 'saveRequestReused'
    | 'sessionClosed'
): PreviewError {
  return {
    code,
    message: refusalMessages[code],
    recovery:
      code === 'contentBasisChanged' || code === 'dialogueObjectInvalid' || code === 'sessionClosed'
        ? 'reopen'
        : 'none'
  }
}

export function refused(
  identity: { request: DialogueSaveRequestIdentity },
  code: PreviewSaveRefusalCode
): DialogueSaveSettlement {
  return { status: 'conflict', request: identity.request, failure: previewRefusal(code) }
}
