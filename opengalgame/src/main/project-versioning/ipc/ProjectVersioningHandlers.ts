import type { AjaxResult } from '@shared/result'
import type {
  ClearVersionHistory,
  ListVersionHistory,
  UndoVersionHistory,
  VersionHistoryClear,
  VersionHistoryPage,
  VersionHistoryUndo
} from '@shared/project-versioning'
import {
  type IpcRequestHandler,
  type IpcRequestAccess,
  IpcExceptionHandler,
  createRequestHandler
} from '@main/ipc'
import {
  clearVersionHistorySchema,
  listVersionHistorySchema,
  undoVersionHistorySchema
} from './ProjectVersioningRequestSchema'

export type ProjectVersioningHistoryOperations = {
  listHistory(request: ListVersionHistory): Promise<VersionHistoryPage>
  undoHistoryEntry(request: UndoVersionHistory): Promise<VersionHistoryUndo>
  clearHistory(request: ClearVersionHistory): Promise<VersionHistoryClear>
}

export class ProjectVersioningHandlers {
  private readonly handle: IpcRequestHandler

  constructor(
    private readonly versioning: ProjectVersioningHistoryOperations,
    exceptions: IpcExceptionHandler
  ) {
    this.handle = createRequestHandler(exceptions)
  }

  listHistory(input: unknown, access: IpcRequestAccess): Promise<AjaxResult<VersionHistoryPage>> {
    return this.handle(listVersionHistorySchema, input, access, '历史记录读取完成', (request) =>
      this.versioning.listHistory(request)
    )
  }

  undoHistoryEntry(
    input: unknown,
    access: IpcRequestAccess
  ): Promise<AjaxResult<VersionHistoryUndo>> {
    return this.handle(undoVersionHistorySchema, input, access, '这次操作已撤销', (request) =>
      this.versioning.undoHistoryEntry(request)
    )
  }

  clearHistory(
    input: unknown,
    access: IpcRequestAccess
  ): Promise<AjaxResult<VersionHistoryClear>> {
    return this.handle(clearVersionHistorySchema, input, access, '历史记录已清理', (request) =>
      this.versioning.clearHistory(request)
    )
  }
}
