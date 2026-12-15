import type {
  ClearVersionHistory,
  ListVersionHistory,
  UndoVersionHistory,
  VersionHistoryClear,
  VersionHistoryPage,
  VersionHistoryUndo
} from '@shared/project-versioning'
import type { AjaxResult } from '@shared/result'
import { communicationFailureResult } from './communicationFailure'
import {
  parseVersionHistoryClearResult,
  parseVersionHistoryPageResult,
  parseVersionHistoryUndoResult
} from './ProjectVersioningResponseSchema'

async function readVersioningResult<T>(
  action: () => Promise<unknown>,
  parse: (value: unknown) => AjaxResult<T> | null
): Promise<AjaxResult<T>> {
  try {
    const result = parse(await action())
    return result ?? communicationFailureResult()
  } catch {
    return communicationFailureResult()
  }
}

import type { DesktopBridge } from './DesktopBridge'

export class ProjectVersioningClient {
  constructor(private readonly bridge: DesktopBridge) {}

  listHistory(request: ListVersionHistory): Promise<AjaxResult<VersionHistoryPage>> {
    return readVersioningResult(
      () => this.bridge.listVersionHistory(request),
      parseVersionHistoryPageResult
    )
  }

  undoHistoryEntry(request: UndoVersionHistory): Promise<AjaxResult<VersionHistoryUndo>> {
    return readVersioningResult(
      () => this.bridge.undoVersionHistoryEntry(request),
      parseVersionHistoryUndoResult
    )
  }

  clearHistory(request: ClearVersionHistory): Promise<AjaxResult<VersionHistoryClear>> {
    return readVersioningResult(
      () => this.bridge.clearVersionHistory(request),
      parseVersionHistoryClearResult
    )
  }
}
