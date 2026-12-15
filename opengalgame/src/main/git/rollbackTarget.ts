import { AppException } from '@common/errors/AppException'
import { ProjectVersioningErrorCodes } from '@common/errors/ProjectVersioningErrorCodes'
import { decodeBytes, sameContent } from './gitContent'
import { readCommitFile } from './gitTree'
import type { OperationRecord } from './operationRecord'

export function recordedOriginalBytes(path: OperationRecord['paths'][number]): Uint8Array | null {
  const original = path.originalBytesBase64 === null ? null : decodeBytes(path.originalBytesBase64)
  if (path.originalBytesBase64 !== null && original === null) {
    throw new AppException({
      code: ProjectVersioningErrorCodes.gitQueryFailed,
      msg: '提交前的原始字节无法还原'
    })
  }
  return original
}

export async function rollbackTargetBytes(
  projectRoot: string,
  record: OperationRecord,
  path: OperationRecord['paths'][number]
): Promise<Uint8Array | null> {
  const original = recordedOriginalBytes(path)
  const forward = record.forwardCommitId
    ? await readCommitFile({ dir: projectRoot }, record.forwardCommitId, path.relativePath)
    : null
  if (!sameContent(original, forward)) return original
  return readCommitFile({ dir: projectRoot }, record.baselineCommitId, path.relativePath)
}
