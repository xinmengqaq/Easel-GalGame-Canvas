export type AppearanceReducedMotion = 'system' | 'on' | 'off'

export const appearanceFontPresetIds = [
  'system',
  'source-han-sans',
  'source-han-serif',
  'lxgw-wenkai-gb',
  'smiley-sans'
] as const

export type AppearanceFontPresetId = (typeof appearanceFontPresetIds)[number]

export type AppearanceSettings = {
  readonly fontPresetId: string
  readonly bodyTextSize: number
  readonly glassOpacity: number
  readonly highContrast: boolean
  readonly reducedMotion: AppearanceReducedMotion
  readonly themePreset: string
}

export type AppearanceFontRole = 'body' | 'dialogue' | 'title' | 'mono'

export type AppearanceFontPreset = {
  readonly id: string
  readonly label: string
  readonly family: string
  readonly fallback: string
  readonly bundled: boolean
  readonly roles: readonly AppearanceFontRole[]
}

export type AppearanceSettingsView = AppearanceSettings & {
  readonly fontPresets: readonly AppearanceFontPreset[]
}

export const AppearanceErrorCodes = {
  invalidAppearanceSettings: 1501,
  corruptAppearanceSettings: 1502,
  unsupportedAppearanceSettingsVersion: 1503,
  appearanceSettingsReadFailed: 1504,
  appearanceSettingsSaveFailed: 1505
} as const

export type AppearanceErrorCode = (typeof AppearanceErrorCodes)[keyof typeof AppearanceErrorCodes]

export const AppearanceErrorMessages = {
  [AppearanceErrorCodes.invalidAppearanceSettings]: '外观设置值不合法，请重新选择',
  [AppearanceErrorCodes.corruptAppearanceSettings]: '外观设置文件损坏，已使用默认外观',
  [AppearanceErrorCodes.unsupportedAppearanceSettingsVersion]:
    '外观设置版本不受支持，已使用默认外观',
  [AppearanceErrorCodes.appearanceSettingsReadFailed]: '外观设置读取失败，已使用默认外观',
  [AppearanceErrorCodes.appearanceSettingsSaveFailed]: '外观设置保存失败，请检查磁盘空间或写入权限'
} as const satisfies Record<AppearanceErrorCode, string>
