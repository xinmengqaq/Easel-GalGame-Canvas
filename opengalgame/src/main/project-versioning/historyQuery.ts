import { ErrorCodes } from '@common/errors/ErrorCodes'
import type {
  ClearVersionHistory,
  ListVersionHistory,
  VersionHistoryEntry,
  VersionHistoryPage
} from '@shared/project-versioning'

import { fail, requireSaveMode, requireText, requireContentSource, copyTarget } from './rules'
import type { VersionHistoryFact } from './types'

export function matchesQuery(entry: VersionHistoryFact, request: ListVersionHistory): boolean {
  if (request.sourceModule !== undefined && entry.sourceModule !== request.sourceModule)
    return false
  if (request.saveMode !== undefined && entry.saveMode !== request.saveMode) return false
  if (request.contentSource !== undefined && entry.contentSource !== request.contentSource)
    return false
  if (request.target === undefined) return true
  return entry.targets.some(
    (target) => target.kind === request.target?.kind && target.id === request.target?.id
  )
}

export function pageHistory(
  entries: readonly VersionHistoryFact[],
  request: ListVersionHistory
): VersionHistoryPage {
  let start = 0
  if (request.cursor !== undefined) {
    const index = entries.findIndex((entry) => entry.historyId === request.cursor)
    if (index < 0) fail(ErrorCodes.invalidRequest, '历史游标不正确')
    start = index + 1
  }
  const slice = entries.slice(start, start + request.pageSize)
  const last = slice.at(-1)
  return {
    entries: slice.map(toHistoryEntry),
    nextCursor: last && start + slice.length < entries.length ? last.historyId : null
  }
}

export function selectHistory(
  entries: readonly VersionHistoryFact[],
  selection: ClearVersionHistory['selection']
): readonly VersionHistoryFact[] {
  if (selection.kind === 'entry') {
    requireText(selection.historyId, '历史条目不正确')
    const entry = entries.find((item) => item.historyId === selection.historyId)
    if (!entry) fail(ErrorCodes.invalidRequest, '历史条目不存在')
    return [entry]
  }
  requireText(selection.throughHistoryId, '历史边界不正确')
  requireSaveMode(selection.saveMode)
  if (selection.sourceModule !== undefined) requireText(selection.sourceModule, '来源模块不正确')
  if (selection.target !== undefined) copyTarget(selection.target)
  if (selection.contentSource !== undefined) requireContentSource(selection.contentSource)
  const boundary = entries.findIndex((entry) => entry.historyId === selection.throughHistoryId)
  if (boundary < 0) fail(ErrorCodes.invalidRequest, '历史边界不属于当前工程')
  return entries.filter((entry, index) => index >= boundary && matchesCategory(entry, selection))
}

export function sameHistory(
  current: readonly VersionHistoryFact[],
  rebuilt: readonly VersionHistoryFact[]
): boolean {
  if (current.length !== rebuilt.length) return false
  return current.every((entry, index) => {
    const other = rebuilt[index]
    return (
      other !== undefined &&
      entry.historyId === other.historyId &&
      entry.state === other.state &&
      entry.createdAt === other.createdAt &&
      entry.canUndo === other.canUndo &&
      entry.operationId === other.operationId
    )
  })
}

export function byNewestHistory(left: VersionHistoryFact, right: VersionHistoryFact): number {
  if (left.createdAt !== right.createdAt) return left.createdAt < right.createdAt ? 1 : -1
  return left.historyId < right.historyId ? 1 : left.historyId > right.historyId ? -1 : 0
}

function toHistoryEntry(entry: VersionHistoryFact): VersionHistoryEntry {
  return {
    historyId: entry.historyId,
    sourceModule: entry.sourceModule,
    targets: entry.targets,
    saveMode: entry.saveMode,
    contentSource: entry.contentSource,
    title: entry.title,
    summary: entry.summary,
    createdAt: entry.createdAt,
    state: entry.state,
    canUndo: entry.canUndo,
    canClear: entry.canClear
  }
}

function matchesCategory(
  entry: VersionHistoryFact,
  selection: Extract<ClearVersionHistory['selection'], { kind: 'category' }>
): boolean {
  if (entry.saveMode !== selection.saveMode) return false
  if (selection.sourceModule !== undefined && entry.sourceModule !== selection.sourceModule)
    return false
  if (selection.contentSource !== undefined && entry.contentSource !== selection.contentSource)
    return false
  if (selection.target === undefined) return true
  return entry.targets.some(
    (target) => target.kind === selection.target?.kind && target.id === selection.target?.id
  )
}
