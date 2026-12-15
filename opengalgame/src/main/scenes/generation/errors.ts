import { AppException } from '@common/errors/AppException'
import { ErrorCodes } from '@common/errors/ErrorCodes'
/* src/modules/scene-generation/errors/SceneGenerationReadInterrupted.ts */

/**
 * 候选修订已保存、但读取候选正文或预览时中断。
 * 写入与完成回执已证明，不能当成失败清理工作区；按类型进入可继续的 reading 边界。
 */
export class SceneGenerationReadInterrupted extends AppException {
  constructor(message: string, cause?: unknown) {
    super({ code: ErrorCodes.operationConflict, msg: message, cause })
  }
}

/* src/modules/scene-generation/errors/SceneGenerationVersionConflict.ts */

export class SceneGenerationVersionConflict extends AppException {
  constructor(message: string, cause?: unknown) {
    super({ code: ErrorCodes.operationConflict, msg: message, cause })
  }
}

/* src/modules/scene-generation/errors/SceneGenerationWriteOutcomeUnknown.ts */

/**
 * 候选文件写入回执不明。只按类型进入待核对，不按错误文案分类；
 * 与正式提交结果不明（commitUnknown）保持不同语义。
 */
export class SceneGenerationWriteOutcomeUnknown extends AppException {
  constructor(message: string, cause?: unknown) {
    super({ code: ErrorCodes.operationConflict, msg: message, cause })
  }
}
