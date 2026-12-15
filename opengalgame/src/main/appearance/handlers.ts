import { z } from 'zod'

import type { AjaxResult } from '@shared/result'
import type { AppearanceSettings, AppearanceSettingsView } from '@shared/appearance'
import {
  type IpcRequestHandler,
  type IpcRequestAccess,
  IpcExceptionHandler,
  createRequestHandler
} from '@main/ipc'
export interface AppearanceActions {
  read(): Promise<AppearanceSettingsView>
  save(request: AppearanceSettings): Promise<AppearanceSettingsView>
}

export interface AppearanceHandlers {
  readAppearance(
    input: unknown,
    access: IpcRequestAccess
  ): Promise<AjaxResult<AppearanceSettingsView>>
  saveAppearance(
    input: unknown,
    access: IpcRequestAccess
  ): Promise<AjaxResult<AppearanceSettingsView>>
}

export const saveAppearanceSettingsSchema = z.strictObject({
  fontPresetId: z.string(),
  bodyTextSize: z.number(),
  glassOpacity: z.number(),
  highContrast: z.boolean(),
  reducedMotion: z.enum(['system', 'on', 'off']),
  themePreset: z.string()
})

export function createAppearanceHandlers(
  actions: AppearanceActions,
  exceptions: IpcExceptionHandler
): AppearanceHandlers {
  const handle: IpcRequestHandler = createRequestHandler(exceptions)
  return {
    readAppearance: (input, access) =>
      handle(z.undefined(), input, access, '外观设置已读取', () => actions.read()),
    saveAppearance: (input, access) =>
      handle(saveAppearanceSettingsSchema, input, access, '外观设置已保存', (request) =>
        actions.save(request)
      )
  }
}
