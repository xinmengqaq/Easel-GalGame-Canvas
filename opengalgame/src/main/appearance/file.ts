import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'

import { AppException } from '@common/errors/AppException'
import type { LoggerGateway } from '@main/logging/LoggerGateway'
import {
  mapStorageFailure,
  parseJsonDocumentContent,
  writeJsonDocument,
  type StorageFailure
} from '@main/storage/jsonDocument'
import { parseUnknownValue } from '@main/validation/parseUnknownValue'
import {
  AppearanceErrorCodes,
  AppearanceErrorMessages,
  type AppearanceErrorCode,
  type AppearanceSettings
} from '@shared/appearance'

import { readAppearance, saveAppearance, type AppearanceStorage } from './appearance'
import type { AppearanceActions } from './handlers'

const APPEARANCE_SETTINGS_FILE_NAME = 'appearance.json'
const APPEARANCE_SETTINGS_FORMAT_VERSION = 1

const appearanceSettingsDocumentSchema = z.strictObject({
  formatVersion: z.literal(APPEARANCE_SETTINGS_FORMAT_VERSION),
  fontPresetId: z.string(),
  bodyTextSize: z.number(),
  glassOpacity: z.number(),
  highContrast: z.boolean(),
  reducedMotion: z.enum(['system', 'on', 'off']),
  themePreset: z.string()
})

type AppearanceSettingsDocument = z.infer<typeof appearanceSettingsDocumentSchema>

const corruptFailure: StorageFailure = {
  code: AppearanceErrorCodes.corruptAppearanceSettings,
  msg: AppearanceErrorMessages[AppearanceErrorCodes.corruptAppearanceSettings]
}
const unsupportedVersionFailure: StorageFailure = {
  code: AppearanceErrorCodes.unsupportedAppearanceSettingsVersion,
  msg: AppearanceErrorMessages[AppearanceErrorCodes.unsupportedAppearanceSettingsVersion]
}

function ioFailure(code: AppearanceErrorCode): StorageFailure {
  const msg = AppearanceErrorMessages[code]
  return { code, msg, diskFull: { code, msg }, notWritable: { code, msg } }
}

const readFailure = ioFailure(AppearanceErrorCodes.appearanceSettingsReadFailed)
const saveFailure = ioFailure(AppearanceErrorCodes.appearanceSettingsSaveFailed)

function readFormatVersion(value: unknown): number {
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    throw new AppException(corruptFailure)
  if (!('formatVersion' in value)) throw new AppException(corruptFailure)
  const version = value.formatVersion
  if (typeof version !== 'number' || !Number.isInteger(version))
    throw new AppException(corruptFailure)
  return version
}

export function createFileAppearanceStorage(userDirectory: string): AppearanceStorage {
  const filePath = join(userDirectory, APPEARANCE_SETTINGS_FILE_NAME)
  return {
    async read(): Promise<AppearanceSettings | null> {
      let content: string
      try {
        content = await readFile(filePath, 'utf8')
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
        throw mapStorageFailure(error, readFailure)
      }
      const value = parseJsonDocumentContent(content, corruptFailure)
      if (readFormatVersion(value) !== APPEARANCE_SETTINGS_FORMAT_VERSION)
        throw new AppException(unsupportedVersionFailure)
      const document = parseUnknownValue(
        appearanceSettingsDocumentSchema,
        value,
        AppearanceErrorCodes.corruptAppearanceSettings,
        AppearanceErrorMessages[AppearanceErrorCodes.corruptAppearanceSettings]
      )
      return {
        fontPresetId: document.fontPresetId,
        bodyTextSize: document.bodyTextSize,
        glassOpacity: document.glassOpacity,
        highContrast: document.highContrast,
        reducedMotion: document.reducedMotion,
        themePreset: document.themePreset
      }
    },
    async save(settings: AppearanceSettings): Promise<void> {
      const document: AppearanceSettingsDocument = {
        formatVersion: APPEARANCE_SETTINGS_FORMAT_VERSION,
        fontPresetId: settings.fontPresetId,
        bodyTextSize: settings.bodyTextSize,
        glassOpacity: settings.glassOpacity,
        highContrast: settings.highContrast,
        reducedMotion: settings.reducedMotion,
        themePreset: settings.themePreset
      }
      await writeJsonDocument(filePath, document, saveFailure)
    }
  }
}

export function createFileAppearanceActions(
  userDirectory: string,
  logger: LoggerGateway
): AppearanceActions {
  const storage = createFileAppearanceStorage(userDirectory)
  return {
    read: () => readAppearance(storage, logger),
    save: (request) => saveAppearance(storage, request)
  }
}
