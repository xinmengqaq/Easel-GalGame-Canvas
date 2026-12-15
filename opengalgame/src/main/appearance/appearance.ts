import { AppException } from '@common/errors/AppException'
import type { LoggerGateway } from '@main/logging/LoggerGateway'
import {
  AppearanceErrorCodes,
  AppearanceErrorMessages,
  appearanceFontPresetIds,
  type AppearanceReducedMotion,
  type AppearanceSettings,
  type AppearanceSettingsView
} from '@shared/appearance'

import { appearanceFontPresets } from './fonts'

export interface AppearanceStorage {
  read(): Promise<AppearanceSettings | null>
  save(settings: AppearanceSettings): Promise<void>
}

const allowedReducedMotionValues: Record<AppearanceReducedMotion, true> = {
  system: true,
  on: true,
  off: true
}

const appearanceReadFallbackMessage = '外观设置读取失败，已使用默认外观'

export function createDefaultAppearanceSettings(): AppearanceSettings {
  return {
    fontPresetId: 'system',
    bodyTextSize: 15,
    glassOpacity: 70,
    highContrast: false,
    reducedMotion: 'system',
    themePreset: 'default'
  }
}

export function resolveAppearanceSettings(candidate: AppearanceSettings): AppearanceSettings {
  if (
    !appearanceFontPresetIds.some((id) => id === candidate.fontPresetId) ||
    !Number.isInteger(candidate.bodyTextSize) ||
    candidate.bodyTextSize < 12 ||
    candidate.bodyTextSize > 24 ||
    !Number.isInteger(candidate.glassOpacity) ||
    candidate.glassOpacity < 40 ||
    candidate.glassOpacity > 90 ||
    candidate.glassOpacity % 5 !== 0 ||
    typeof candidate.highContrast !== 'boolean' ||
    allowedReducedMotionValues[candidate.reducedMotion] !== true ||
    candidate.themePreset !== 'default'
  )
    throw new AppException({
      code: AppearanceErrorCodes.invalidAppearanceSettings,
      msg: AppearanceErrorMessages[AppearanceErrorCodes.invalidAppearanceSettings]
    })
  return {
    fontPresetId: candidate.fontPresetId,
    bodyTextSize: candidate.bodyTextSize,
    glassOpacity: candidate.glassOpacity,
    highContrast: candidate.highContrast,
    reducedMotion: candidate.reducedMotion,
    themePreset: candidate.themePreset
  }
}

export function toAppearanceSettingsView(settings: AppearanceSettings): AppearanceSettingsView {
  return {
    fontPresetId: settings.fontPresetId,
    bodyTextSize: settings.bodyTextSize,
    glassOpacity: settings.glassOpacity,
    highContrast: settings.highContrast,
    reducedMotion: settings.reducedMotion,
    themePreset: settings.themePreset,
    fontPresets: appearanceFontPresets
  }
}

export async function readAppearance(
  storage: AppearanceStorage,
  logger: LoggerGateway
): Promise<AppearanceSettingsView> {
  let settings: AppearanceSettings
  try {
    const saved = await storage.read()
    settings = saved === null ? createDefaultAppearanceSettings() : resolveAppearanceSettings(saved)
  } catch (error) {
    if (!(error instanceof AppException)) throw error
    logger.warn(appearanceReadFallbackMessage, {
      stage: 'appearance:read',
      category: 'appearance',
      errorCode: error.code,
      errorName: error.name
    })
    settings = createDefaultAppearanceSettings()
  }
  return toAppearanceSettingsView(settings)
}

export async function saveAppearance(
  storage: AppearanceStorage,
  request: AppearanceSettings
): Promise<AppearanceSettingsView> {
  const settings = resolveAppearanceSettings({
    fontPresetId: request.fontPresetId,
    bodyTextSize: request.bodyTextSize,
    glassOpacity: request.glassOpacity,
    highContrast: request.highContrast,
    reducedMotion: request.reducedMotion,
    themePreset: request.themePreset
  })
  await storage.save(settings)
  return toAppearanceSettingsView(settings)
}
