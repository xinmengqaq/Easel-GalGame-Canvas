import { createHash } from 'node:crypto'

import { ErrorCodes } from '@common/errors/ErrorCodes'

import { fail } from './rules'
import type {
  CommitVersionOperation,
  FileChangesInput,
  ImmutableCandidateInput,
  VersionBoundRetention
} from './types'

export function fingerprintOf(request: CommitVersionOperation): string {
  const hash = createHash('sha256')
  const write = (value: string): void => {
    hash.update(value)
    hash.update('\0')
  }
  write(request.saveMode)
  write(request.contentSource)
  write(request.title)
  write(request.summary)
  if (request.input.kind === 'candidate') {
    write('candidate')
    write(request.input.candidateRef)
    for (const change of sortedChanges(request.input.changes)) {
      write(change.relativePath)
      write(change.action)
    }
  } else {
    write('files')
    for (const change of sortedChanges(request.input.changes)) {
      write(change.relativePath)
      write(change.action)
      if (change.action === 'delete') continue
      if (change.content.kind === 'bytes') {
        write('bytes')
        hash.update(change.content.bytes)
        hash.update('\0')
      } else {
        write('prepared')
        write(change.content.contentRef)
      }
    }
  }
  return hash.digest('hex')
}

export function requireMatchingRetentions(
  input: FileChangesInput | ImmutableCandidateInput,
  retentions: readonly VersionBoundRetention[]
): void {
  if (retentions.length !== input.changes.length) {
    fail(ErrorCodes.internalError, '内容保留与声明变更不一致')
  }
  for (const [index, retention] of retentions.entries()) {
    const change = input.changes[index]
    if (
      !change ||
      retention.relativePath !== change.relativePath ||
      retention.action !== change.action
    ) {
      fail(ErrorCodes.internalError, '内容保留与声明变更不一致')
    }
    if (change.action === 'delete') {
      if (retention.retentionRef !== null) {
        fail(ErrorCodes.internalError, '删除不保留内容凭据')
      }
      continue
    }
    if (typeof retention.retentionRef !== 'string' || retention.retentionRef.trim() === '') {
      fail(ErrorCodes.internalError, '内容保留与声明变更不一致')
    }
  }
}

function sortedChanges<T extends { relativePath: string }>(changes: readonly T[]): T[] {
  return [...changes].sort((left, right) =>
    left.relativePath < right.relativePath ? -1 : left.relativePath > right.relativePath ? 1 : 0
  )
}
