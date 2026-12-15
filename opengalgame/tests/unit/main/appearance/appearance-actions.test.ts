import { describe, expect, it, vi } from 'vitest'

import { AppException } from '@common/errors/AppException'
import type { LoggerGateway } from '@main/logging/LoggerGateway'
import {
  AppearanceErrorCodes,
  AppearanceErrorMessages,
  type AppearanceSettings
} from '@shared/appearance'
import {
  createDefaultAppearanceSettings,
  readAppearance,
  saveAppearance
} from '@main/appearance/appearance'
import { appearanceFontPresets } from '@main/appearance/fonts'

const savedSettings: AppearanceSettings = {
  fontPresetId: 'source-han-serif',
  bodyTextSize: 18,
  glassOpacity: 55,
  highContrast: true,
  reducedMotion: 'off',
  themePreset: 'default'
}

const saveRequest: AppearanceSettings = {
  fontPresetId: 'smiley-sans',
  bodyTextSize: 22,
  glassOpacity: 45,
  highContrast: false,
  reducedMotion: 'on',
  themePreset: 'default'
}

interface HarnessOptions {
  saved?: AppearanceSettings | null
  readError?: unknown
}

function createHarness({ saved = null, readError }: HarnessOptions = {}): {
  storage: { read: ReturnType<typeof vi.fn>; save: ReturnType<typeof vi.fn> }
  logger: LoggerGateway
} {
  const storage = {
    read: vi.fn(async () => {
      if (readError !== undefined) throw readError
      return saved
    }),
    save: vi.fn<(settings: AppearanceSettings) => Promise<void>>(async () => undefined)
  }
  const logger = {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn()
  }
  return { storage, logger }
}

const invalidSaveRequests: { name: string; request: AppearanceSettings }[] = [
  {
    name: '字号大于上限',
    request: { ...saveRequest, bodyTextSize: 25 }
  },
  {
    name: '字号非整数',
    request: { ...saveRequest, bodyTextSize: 15.5 }
  },
  {
    name: '透明度不按步长',
    request: { ...saveRequest, glassOpacity: 72 }
  },
  {
    name: '未登记字体',
    request: { ...saveRequest, fontPresetId: 'not-registered' }
  },
  {
    name: '未知主题',
    request: { ...saveRequest, themePreset: 'dark' }
  },
  {
    name: '未登记的动态效果',
    request: {
      ...saveRequest,
      reducedMotion: 'auto' as unknown as AppearanceSettings['reducedMotion']
    }
  },
  {
    name: '缺失字段',
    request: {
      ...saveRequest,
      highContrast: undefined as unknown as boolean
    }
  }
]

const readFallbacks: { name: string; code: number }[] = [
  { name: '文件损坏', code: AppearanceErrorCodes.corruptAppearanceSettings },
  { name: '版本不受支持', code: AppearanceErrorCodes.unsupportedAppearanceSettingsVersion },
  { name: '读取失败', code: AppearanceErrorCodes.appearanceSettingsReadFailed }
]

describe('外观设置读写动作', () => {
  it('文件缺失时返回默认外观，不写盘也不告警', async () => {
    const { storage, logger } = createHarness()

    const view = await readAppearance(storage, logger)

    expect(view).toEqual({
      ...createDefaultAppearanceSettings(),
      fontPresets: appearanceFontPresets
    })
    expect(storage.read).toHaveBeenCalledTimes(1)
    expect(storage.save).not.toHaveBeenCalled()
    expect(logger.warn).not.toHaveBeenCalled()
  })

  it('已保存值返回完整六项和字体目录，不重复读取', async () => {
    const { storage, logger } = createHarness({ saved: savedSettings })

    const view = await readAppearance(storage, logger)

    expect(view).toEqual({ ...savedSettings, fontPresets: appearanceFontPresets })
    expect(storage.read).toHaveBeenCalledTimes(1)
    expect(storage.save).not.toHaveBeenCalled()
    expect(logger.warn).not.toHaveBeenCalled()
  })

  it.each(readFallbacks)('读取$name时回退默认并只告警一次', async ({ code }) => {
    const readError = new AppException({
      code,
      msg: AppearanceErrorMessages[code as keyof typeof AppearanceErrorMessages]
    })
    const { storage, logger } = createHarness({ readError })

    const view = await readAppearance(storage, logger)

    expect(view).toEqual({
      ...createDefaultAppearanceSettings(),
      fontPresets: appearanceFontPresets
    })
    expect(logger.warn).toHaveBeenCalledTimes(1)
    expect(logger.warn).toHaveBeenCalledWith('外观设置读取失败，已使用默认外观', {
      stage: 'appearance:read',
      category: 'appearance',
      errorCode: code,
      errorName: 'AppException'
    })
    expect(storage.save).not.toHaveBeenCalled()
  })

  it('已保存值违反领域规则时回退默认并只告警一次', async () => {
    const { storage, logger } = createHarness({
      saved: { ...savedSettings, glassOpacity: 72 }
    })

    const view = await readAppearance(storage, logger)

    expect(view).toEqual({
      ...createDefaultAppearanceSettings(),
      fontPresets: appearanceFontPresets
    })
    expect(logger.warn).toHaveBeenCalledTimes(1)
    expect(logger.warn).toHaveBeenCalledWith('外观设置读取失败，已使用默认外观', {
      stage: 'appearance:read',
      category: 'appearance',
      errorCode: AppearanceErrorCodes.invalidAppearanceSettings,
      errorName: 'AppException'
    })
    expect(storage.save).not.toHaveBeenCalled()
  })

  it('非 AppException 读取异常直接透传，不伪装成默认外观', async () => {
    const readError = new TypeError('read failed')
    const { storage, logger } = createHarness({ readError })

    await expect(readAppearance(storage, logger)).rejects.toBe(readError)
    expect(logger.warn).not.toHaveBeenCalled()
  })

  it('保存时只校验完整六项并写入一次，不读取旧值', async () => {
    const { storage, logger } = createHarness({ saved: savedSettings })

    const view = await saveAppearance(storage, saveRequest)

    expect(storage.save).toHaveBeenCalledTimes(1)
    expect(storage.save).toHaveBeenCalledWith(saveRequest)
    expect(storage.read).not.toHaveBeenCalled()
    expect(view).toEqual({ ...saveRequest, fontPresets: appearanceFontPresets })
    expect(logger.warn).not.toHaveBeenCalled()
  })

  it('保存时复制六项，不把额外字段传给存储', async () => {
    const { storage } = createHarness()

    await saveAppearance(storage, {
      ...saveRequest,
      fontPresets: appearanceFontPresets
    } as AppearanceSettings)

    expect(storage.save.mock.calls[0]?.[0]).not.toHaveProperty('fontPresets')
  })

  it.each(invalidSaveRequests)('保存时拒绝$name且不写入', async ({ request }) => {
    const { storage } = createHarness()

    await expect(saveAppearance(storage, request)).rejects.toMatchObject({
      code: AppearanceErrorCodes.invalidAppearanceSettings,
      message: AppearanceErrorMessages[AppearanceErrorCodes.invalidAppearanceSettings]
    })
    expect(storage.save).not.toHaveBeenCalled()
  })

  it('保存失败不吞错也不回落默认值', async () => {
    const { storage } = createHarness()
    const saveError = new AppException({
      code: AppearanceErrorCodes.appearanceSettingsSaveFailed,
      msg: AppearanceErrorMessages[AppearanceErrorCodes.appearanceSettingsSaveFailed]
    })
    vi.mocked(storage.save).mockRejectedValueOnce(saveError)

    await expect(saveAppearance(storage, saveRequest)).rejects.toBe(saveError)
    expect(storage.save).toHaveBeenCalledTimes(1)
  })
})
