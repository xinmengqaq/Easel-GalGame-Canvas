export type VersionTarget = {
  kind: string
  id: string
}

export type VersionSaveMode = 'manual' | 'system'

export type VersionContentSource = 'operation' | 'ai'

export type ListVersionHistory = {
  projectId: string
  sourceModule?: string
  target?: VersionTarget
  saveMode?: VersionSaveMode
  contentSource?: VersionContentSource
  cursor?: string
  pageSize: number
}

export type UndoVersionHistory = {
  projectId: string
  historyId: string
}

export type ClearVersionHistory = {
  projectId: string
  selection:
    | { kind: 'entry'; historyId: string }
    | {
        kind: 'category'
        saveMode: VersionSaveMode
        throughHistoryId: string
        sourceModule?: string
        target?: VersionTarget
        contentSource?: VersionContentSource
      }
}

export type VersionHistoryEntry = {
  historyId: string
  sourceModule: string
  targets: readonly VersionTarget[]
  saveMode: VersionSaveMode
  contentSource: VersionContentSource
  title: string
  summary: string
  createdAt: string
  state: '已提交' | '已回退'
  canUndo: boolean
  canClear: boolean
}

export type VersionHistoryPage = {
  entries: readonly VersionHistoryEntry[]
  nextCursor: string | null
}

export type VersionHistoryUndo = {
  historyId: string
  state: '已回退'
}

export type VersionHistoryClear = {
  clearedCount: number
}
