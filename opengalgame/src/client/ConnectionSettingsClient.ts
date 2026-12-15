import type {
  ConnectionSettingsInput,
  ConnectionSettings,
  ConnectionTest,
  ListModels,
  ModelList
} from '@shared/connections'
import type { DesktopBridge } from '@client/DesktopBridge'
import { invokeAjaxResult } from '@client/communicationFailure'
import type { AjaxResult } from '@shared/result'

export class ConnectionSettingsClient {
  constructor(private readonly bridge: DesktopBridge) {}
  getSettingsSummary(): Promise<AjaxResult<ConnectionSettings | null>> {
    return invokeAjaxResult(() => this.bridge.getSettingsSummary())
  }
  testConnection(request: ConnectionSettingsInput): Promise<AjaxResult<ConnectionTest>> {
    return invokeAjaxResult(() => this.bridge.testConnection(request))
  }
  saveSettings(request: ConnectionSettingsInput): Promise<AjaxResult<ConnectionSettings>> {
    return invokeAjaxResult(() => this.bridge.saveSettings(request))
  }
  listModels(request: ListModels): Promise<AjaxResult<ModelList>> {
    return invokeAjaxResult(() => this.bridge.listModels(request))
  }
}
