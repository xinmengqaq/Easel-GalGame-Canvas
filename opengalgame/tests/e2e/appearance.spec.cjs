const { test, expect } = require('@playwright/test')
const fs = require('node:fs')
const path = require('node:path')

const { seedGuidePreference } = require('./support/guide-preference.cjs')
const {
  openSettings,
  selectSettingsSection,
  APPEARANCE_SECTION
} = require('./support/settings-center.cjs')
const {
  userDirectory,
  appearanceFilePath
} = require('./support/appearance-isolated-user.cjs')

const evidenceDirectory = path.join(
  __dirname,
  '..',
  '..',
  '..',
  'harness',
  'handoffs',
  'evidence',
  '2026-12-14-appearance'
)

const defaultDocument = {
  formatVersion: 1,
  fontPresetId: 'system',
  bodyTextSize: 15,
  glassOpacity: 70,
  highContrast: false,
  reducedMotion: 'system',
  themePreset: 'default'
}

async function openHome(page) {
  await seedGuidePreference(page)
  await page.goto('/')
  await expect(page.getByRole('button', { name: /导入项目/ })).toBeVisible({ timeout: 10000 })
}

async function openAppearance(page) {
  await openHome(page)
  const settings = await openSettings(page)
  await selectSettingsSection(page, APPEARANCE_SECTION)
  await expect(settings.locator('#appearance-body-size-input')).toBeVisible()
  return settings
}

async function setGlassOpacity(page, settings, target) {
  const slider = settings.locator('#appearance-glass-opacity')
  await slider.focus()
  const current = Number(await slider.inputValue())
  const direction = target > current ? 'ArrowRight' : 'ArrowLeft'
  for (let step = 0; step < Math.abs(target - current) / 5; step += 1) {
    await slider.press(direction)
  }
  await expect(slider).toHaveValue(String(target))
}

async function capture(page, name) {
  fs.mkdirSync(evidenceDirectory, { recursive: true })
  await page.screenshot({ path: path.join(evidenceDirectory, name), fullPage: true })
}

test.beforeEach(() => {
  fs.rmSync(userDirectory, { recursive: true, force: true })
  fs.mkdirSync(userDirectory, { recursive: true })
})

test('隔离目录默认外观且读取不写盘', async ({ page }) => {
  const settings = await openAppearance(page)

  await expect(settings.locator('#appearance-body-size-input')).toHaveValue('15')
  await expect(settings.locator('#appearance-glass-opacity')).toHaveValue('70')
  await expect(settings.getByRole('switch', { name: '清晰高对比' })).toHaveAttribute(
    'aria-checked',
    'false'
  )
  await expect(
    settings.locator('input[name="appearance-reduced-motion"][value="system"]')
  ).toBeChecked()
  await expect(settings.getByText('默认主题', { exact: true })).toBeVisible()
  expect(fs.existsSync(appearanceFilePath)).toBe(false)

  await capture(page, '01-default.png')
})

test('修改并保存后刷新回读同一六项', async ({ page }) => {
  const settings = await openAppearance(page)

  await settings.locator('#appearance-font-preset').click()
  await page.getByRole('option', { name: '霞鹜文楷 GB' }).click()
  await settings.locator('#appearance-body-size-input').fill('20')
  await setGlassOpacity(page, settings, 55)
  await settings.getByRole('switch', { name: '清晰高对比' }).click()
  await expect(settings.getByRole('switch', { name: '清晰高对比' })).toHaveAttribute(
    'aria-checked',
    'true'
  )
  await settings
    .getByRole('radiogroup', { name: '减少动态效果' })
    .getByText('关闭', { exact: true })
    .click()
  await expect(
    settings.locator('input[name="appearance-reduced-motion"][value="off"]')
  ).toBeChecked()

  await settings.locator('[data-appearance-save]').click()
  await expect(settings.getByText('已与已保存外观同步')).toBeVisible()

  const saved = JSON.parse(fs.readFileSync(appearanceFilePath, 'utf8'))
  expect(saved).toEqual({
    formatVersion: 1,
    fontPresetId: 'lxgw-wenkai-gb',
    bodyTextSize: 20,
    glassOpacity: 55,
    highContrast: true,
    reducedMotion: 'off',
    themePreset: 'default'
  })
  await capture(page, '02-saved.png')

  const reopened = await openAppearance(page)
  await expect(reopened.locator('#appearance-font-preset')).toHaveText('霞鹜文楷 GB')
  await expect(reopened.locator('#appearance-body-size-input')).toHaveValue('20')
  await expect(reopened.locator('#appearance-glass-opacity')).toHaveValue('55')
  await expect(reopened.getByRole('switch', { name: '清晰高对比' })).toHaveAttribute(
    'aria-checked',
    'true'
  )
  await expect(
    reopened.locator('input[name="appearance-reduced-motion"][value="off"]')
  ).toBeChecked()
  expect(JSON.parse(fs.readFileSync(appearanceFilePath, 'utf8'))).toEqual(saved)

  await capture(page, '03-reloaded.png')
})

test('损坏文件回退默认且不覆盖原文件', async ({ page }) => {
  const corruptContent = '{broken'
  fs.writeFileSync(appearanceFilePath, corruptContent, 'utf8')

  const settings = await openAppearance(page)

  await expect(settings.locator('#appearance-body-size-input')).toHaveValue('15')
  await expect(settings.locator('#appearance-glass-opacity')).toHaveValue('70')
  expect(fs.readFileSync(appearanceFilePath, 'utf8')).toBe(corruptContent)

  await capture(page, '04-corrupt-fallback.png')
})

test('无效字号就地报错且不写盘', async ({ page }) => {
  const settings = await openAppearance(page)

  await settings.locator('#appearance-body-size-input').fill('25')
  await expect(settings.getByRole('alert')).toContainText('字号需在 12～24 之间')
  await expect(settings.locator('[data-appearance-save]')).toBeDisabled()
  expect(fs.existsSync(appearanceFilePath)).toBe(false)

  await capture(page, '05-invalid-input.png')
})

test('保存失败保留草稿和旧配置', async ({ page }) => {
  fs.writeFileSync(appearanceFilePath, JSON.stringify(defaultDocument), 'utf8')
  const settings = await openAppearance(page)

  await settings.locator('#appearance-body-size-input').fill('20')
  fs.rmSync(appearanceFilePath, { force: true })
  fs.mkdirSync(appearanceFilePath)

  await settings.locator('[data-appearance-save]').click()
  const failure = page.getByRole('dialog', { name: '外观设置保存失败' })
  await expect(failure).toBeVisible()
  await expect(failure).toContainText('外观设置保存失败')
  await expect(failure).toContainText('草稿已保留')
  await expect(settings.locator('#appearance-body-size-input')).toHaveValue('20')
  expect(fs.statSync(appearanceFilePath).isDirectory()).toBe(true)

  await capture(page, '06-save-failure.png')

  fs.rmSync(appearanceFilePath, { recursive: true, force: true })
})
