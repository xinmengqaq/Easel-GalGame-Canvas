import { ErrorCodes } from '@common/errors/ErrorCodes'
import type {
  ClearVersionHistory,
  ListVersionHistory,
  UndoVersionHistory,
  VersionHistoryClear,
  VersionHistoryPage,
  VersionHistoryUndo
} from '@shared/project-versioning'

import type { ProjectVersioningDependencies } from './contracts'
import {
  byNewestHistory,
  matchesQuery,
  pageHistory,
  sameHistory,
  selectHistory
} from './historyQuery'
import { rollbackOperation } from './rollbackOperation'
import { fail, resolveVersionSettlement, toDomainFact } from './rules'
import type { VersionHistoryFact, VersionOperationRecord } from './types'

const SYSTEM_HISTORY_KEEP = 100
const CHANGED_AT_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?Z$/u

export async function listHistory(
  deps: ProjectVersioningDependencies,
  request: ListVersionHistory
): Promise<VersionHistoryPage> {
  const entries = await loadHistory(deps, request.projectId)
  return pageHistory(
    entries.filter((entry) => matchesQuery(entry, request)),
    request
  )
}

export async function undoHistoryEntry(
  deps: ProjectVersioningDependencies,
  request: UndoVersionHistory
): Promise<VersionHistoryUndo> {
  await loadHistory(deps, request.projectId)
  const binding = await deps.history.resolveActive(request.projectId, request.historyId)
  if (!binding) fail(ErrorCodes.invalidRequest, '历史条目不存在或已清理')
  await rollbackOperation(deps, {
    projectId: request.projectId,
    operationId: binding.operationId
  })
  return { historyId: request.historyId, state: '已回退' }
}

export async function clearHistory(
  deps: ProjectVersioningDependencies,
  request: ClearVersionHistory
): Promise<VersionHistoryClear> {
  const entries = await loadHistory(deps, request.projectId)
  const selected = selectHistory(entries, request.selection)
  if (selected.length === 0) return { clearedCount: 0 }
  await deps.history.persistClearMarkers(
    request.projectId,
    selected.map((entry) => entry.historyId)
  )
  const remaining = await rebuildHistory(
    deps,
    request.projectId,
    await hiddenIds(deps, request.projectId)
  )
  await deps.history.writeProjection(request.projectId, remaining)
  return { clearedCount: selected.length }
}

export async function pruneOperationRecords(
  deps: ProjectVersioningDependencies,
  projectId: string
): Promise<void> {
  await loadHistory(deps, projectId)
  await releaseSettledContent(deps, projectId)
  await pruneSystemHistory(deps, projectId)
}

export async function maintainQuietly(
  deps: ProjectVersioningDependencies,
  projectId: string
): Promise<void> {
  try {
    await loadHistory(deps, projectId)
    await releaseSettledContent(deps, projectId)
    await pruneSystemHistory(deps, projectId)
  } catch {
    try {
      await deps.history.markIncomplete(projectId)
    } catch {}
  }
}

async function loadHistory(
  deps: ProjectVersioningDependencies,
  projectId: string
): Promise<readonly VersionHistoryFact[]> {
  const current = await deps.history.readProjection(projectId)
  const rebuilt = await rebuildHistory(deps, projectId, await hiddenIds(deps, projectId))
  if (!current.complete || !sameHistory(current.entries, rebuilt)) {
    await deps.history.writeProjection(projectId, rebuilt)
  }
  return rebuilt
}

async function rebuildHistory(
  deps: ProjectVersioningDependencies,
  projectId: string,
  hidden: ReadonlySet<string>
): Promise<readonly VersionHistoryFact[]> {
  const records = await deps.records.listByProject(projectId)
  const entries: VersionHistoryFact[] = []
  for (const record of records) {
    const entry = await historyEntry(deps, projectId, record, hidden)
    if (entry) entries.push(entry)
  }
  return entries.sort(byNewestHistory)
}

async function historyEntry(
  deps: ProjectVersioningDependencies,
  projectId: string,
  record: VersionOperationRecord,
  hidden: ReadonlySet<string>
): Promise<VersionHistoryFact | null> {
  if (record.projectId !== projectId || !record.commitIntent) return null
  if (hidden.has(record.commitIntent.historyId)) return null
  const snapshot = await deps.transactions.readTransaction(projectId, record.operationId)
  if (!snapshot) return null
  if (snapshot.contentFingerprint !== record.commitIntent.contentFingerprint) {
    fail(ErrorCodes.internalError, '修订历史暂时无法读取')
  }
  const state = resolveVersionSettlement(toDomainFact(snapshot), record.operationId)
  if (state === '无变更' || state === '未提交' || state === '待核对') return null
  if (
    snapshot.outcome.state !== '已提交' &&
    snapshot.outcome.state !== '已回退' &&
    snapshot.outcome.state !== '待回退'
  ) {
    return null
  }
  if (!CHANGED_AT_PATTERN.test(snapshot.outcome.changedAt)) {
    fail(ErrorCodes.internalError, '修订历史暂时无法读取')
  }
  const visibleState = state === '已回退' ? '已回退' : '已提交'
  return {
    historyId: record.commitIntent.historyId,
    projectId,
    operationId: record.operationId,
    sourceModule: record.sourceModule,
    targets: record.targets,
    saveMode: record.commitIntent.saveMode,
    contentSource: record.commitIntent.contentSource,
    title: record.commitIntent.title,
    summary: record.commitIntent.summary,
    createdAt: snapshot.outcome.changedAt,
    state: visibleState,
    canUndo: visibleState === '已提交',
    canClear: true
  }
}

async function hiddenIds(
  deps: ProjectVersioningDependencies,
  projectId: string
): Promise<Set<string>> {
  const markers = await deps.history.readClearMarkers(projectId)
  return new Set(markers.map((marker) => marker.historyId))
}

async function releaseSettledContent(
  deps: ProjectVersioningDependencies,
  projectId: string
): Promise<void> {
  const records = await deps.records.listByProject(projectId)
  for (const record of records) {
    if (!record.commitIntent) continue
    const refs = record.commitIntent.retentions.flatMap((retention) =>
      retention.retentionRef === null ? [] : [retention.retentionRef]
    )
    if (refs.length === 0) continue
    const snapshot = await deps.transactions.readTransaction(projectId, record.operationId)
    const state = snapshot?.outcome.state
    if (state !== '已提交' && state !== '无变更' && state !== '已回退') continue
    try {
      await deps.content.release({
        projectId,
        operationId: record.operationId,
        retentionRefs: refs
      })
      await deps.records.replaceRetentions(
        projectId,
        record.operationId,
        record.commitIntent.retentions.map((retention) => ({ ...retention, retentionRef: null }))
      )
    } catch {}
  }
}

async function pruneSystemHistory(
  deps: ProjectVersioningDependencies,
  projectId: string
): Promise<void> {
  const entries = await rebuildHistory(deps, projectId, await hiddenIds(deps, projectId))
  const excess = entries.filter((entry) => entry.saveMode === 'system').slice(SYSTEM_HISTORY_KEEP)
  if (excess.length === 0) return
  const excessIds = excess.map((entry) => entry.historyId)
  await deps.history.persistClearMarkers(projectId, excessIds)
  const hidden = new Set(excessIds)
  await deps.history.writeProjection(
    projectId,
    entries.filter((entry) => !hidden.has(entry.historyId))
  )
}
