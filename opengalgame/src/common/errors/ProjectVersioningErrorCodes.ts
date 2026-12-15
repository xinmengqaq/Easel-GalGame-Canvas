/**
 * 版本管理错误码的数值唯一权威。
 * 领域、应用、基础设施与模块共用这一份，模块边界内直接引用本文件。
 */
export const ProjectVersioningErrorCodes = {
  gitNotRepository: 5201,
  gitUnavailable: 5202,
  gitNoCommits: 5203,
  gitQueryFailed: 5204,
  invalidOperationIdentity: 5301,
  invalidContentFingerprint: 5302,
  contentFingerprintConflict: 5303,
  pathOutOfScope: 5304,
  watchedPathNotWritable: 5305,
  operationOwnershipMismatch: 5306,
  illegalStateTransition: 5307,
  insufficientEvidence: 5308
} as const

export type ProjectVersioningErrorCode =
  (typeof ProjectVersioningErrorCodes)[keyof typeof ProjectVersioningErrorCodes]
