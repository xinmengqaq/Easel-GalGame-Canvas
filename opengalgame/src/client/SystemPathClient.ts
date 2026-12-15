import type { OpenDirectoryRequest } from '@shared/system-path'
import type { AjaxResult } from '@shared/result'
import { communicationFailureResult } from './communicationFailure'
import { parseOpenDirectoryResult } from './SystemPathResponseSchema'

import type { DesktopBridge } from './DesktopBridge'

export class SystemPathClient {
  constructor(private readonly bridge: DesktopBridge) {}

  async openDirectory(request: OpenDirectoryRequest): Promise<AjaxResult<null>> {
    try {
      return (
        parseOpenDirectoryResult(await this.bridge.openDirectory(request)) ??
        communicationFailureResult()
      )
    } catch {
      return communicationFailureResult()
    }
  }
}
