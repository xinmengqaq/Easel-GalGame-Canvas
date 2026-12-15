import {
  parseUpdateStatusEvent,
  type CheckForUpdateRequest,
  type DownloadUpdateRequest,
  type InstallUpdateRequest,
  type ReadUpdateStatusRequest,
  type UpdateCheck,
  type UpdateStatus
} from '@shared/app-update'
import type { AjaxResult } from '@shared/result'
import { communicationFailureResult } from './communicationFailure'
import {
  parseInstallUpdateResult,
  parseUpdateCheckResult,
  parseUpdateStatusResult
} from './AppUpdateResponseSchema'

import type { DesktopBridge } from './DesktopBridge'

export class AppUpdateClient {
  constructor(private readonly bridge: DesktopBridge) {}

  async checkForUpdate(request: CheckForUpdateRequest): Promise<AjaxResult<UpdateCheck>> {
    try {
      return (
        parseUpdateCheckResult(await this.bridge.checkForUpdate(request)) ??
        communicationFailureResult()
      )
    } catch {
      return communicationFailureResult()
    }
  }

  async downloadUpdate(request: DownloadUpdateRequest): Promise<AjaxResult<UpdateStatus>> {
    try {
      return (
        parseUpdateStatusResult(await this.bridge.downloadUpdate(request)) ??
        communicationFailureResult()
      )
    } catch {
      return communicationFailureResult()
    }
  }

  async installUpdate(request: InstallUpdateRequest): Promise<AjaxResult<null>> {
    try {
      return (
        parseInstallUpdateResult(await this.bridge.installUpdate(request)) ??
        communicationFailureResult()
      )
    } catch {
      return communicationFailureResult()
    }
  }

  async readUpdateStatus(request: ReadUpdateStatusRequest): Promise<AjaxResult<UpdateStatus>> {
    try {
      return (
        parseUpdateStatusResult(await this.bridge.readUpdateStatus(request)) ??
        communicationFailureResult()
      )
    } catch {
      return communicationFailureResult()
    }
  }

  onStatus(listener: (status: UpdateStatus) => void): () => void {
    if (typeof this.bridge.onAppUpdateStatus !== 'function') return () => undefined
    return this.bridge.onAppUpdateStatus((value) => {
      const status = parseUpdateStatusEvent(value)
      if (status !== null) listener(status)
    })
  }
}
