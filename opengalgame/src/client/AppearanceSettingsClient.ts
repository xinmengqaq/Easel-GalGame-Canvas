import type { AppearanceSettings, AppearanceSettingsView } from '@shared/appearance'
import type { AjaxResult } from '@shared/result'
import type { DesktopBridge } from '@client/DesktopBridge'
import { invokeAjaxResult } from '@client/communicationFailure'


export class AppearanceSettingsClient {
  constructor(private readonly bridge: DesktopBridge) {}

  readAppearance(): Promise<AjaxResult<AppearanceSettingsView>> {
    return invokeAjaxResult(() => this.bridge.readAppearance())
  }

  saveAppearance(request: AppearanceSettings): Promise<AjaxResult<AppearanceSettingsView>> {
    return invokeAjaxResult(() => this.bridge.saveAppearance(request))
  }
}
