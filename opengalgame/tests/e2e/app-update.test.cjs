const { chromium, expect } = require('@playwright/test')
const { strict: assert } = require('node:assert')
const { mkdir, writeFile } = require('node:fs/promises')
const { join, resolve } = require('node:path')
const { before, after, beforeEach, afterEach, test } = require('node:test')

const { buildHomeTestBundle } = require('./support/build-home-test-bundle.cjs')
const { seedGuidePreference } = require('./support/guide-preference.cjs')
const {
  GUIDE_UPDATE_SECTION,
  selectSettingsSection,
  settingsEntry
} = require('./support/settings-center.cjs')

const appRoot = resolve(__dirname, '..', '..')
const evidenceDir = process.env.OPENGALGAME_APP_UPDATE_EVIDENCE_DIR
  ? resolve(process.env.OPENGALGAME_APP_UPDATE_EVIDENCE_DIR)
  : join(appRoot, 'artifacts', 'app-update')

const release = {
  version: '0.3.2',
  releaseName: 'Galgasel Canvas 0.3.2',
  releaseNotes: '修复更新检查与下载稳定性。',
  releasedAt: '2026-12-14T02:00:00.000Z'
}

let browser
let page
let script
let stylesheet
let errors

before(async () => {
  const bundle = await buildHomeTestBundle()
  script = bundle.script
  stylesheet = bundle.stylesheet
  await mkdir(evidenceDir, { recursive: true })
  browser = await chromium.launch()
})

after(async () => {
  await browser?.close()
})

beforeEach(async () => {
  page = await browser.newPage({ viewport: { width: 1400, height: 1000 } })
  errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.route('http://127.0.0.1/', (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: '<html><body><div id="root"></div></body></html>'
    })
  )
  await seedGuidePreference(page)
  await page.goto('http://127.0.0.1/')
  await page.addStyleTag({ content: stylesheet })
})

afterEach(async () => {
  await page?.close()
  assert.deepEqual(errors, [])
})

async function installBridge(update) {
  await page.evaluate(
    (config) => {
      const listeners = []
      window.__appUpdateListeners = listeners
      window.__appUpdateCalls = []
      window.__emitAppUpdate = (status) => {
        for (const listener of [...listeners]) listener(status)
      }
      const unavailable = () => ({ code: 5101, msg: '当前运行形态不支持应用内更新' })
      window.opengalgame = {
        readAppearance: async () => ({
          code: 2000,
          msg: 'ok',
          data: {
            fontPresetId: 'system',
            bodyTextSize: 15,
            glassOpacity: 70,
            highContrast: false,
            reducedMotion: 'system',
            themePreset: 'default',
            fontPresets: [
              {
                id: 'system',
                label: '系统字体',
                family: 'system-ui',
                fallback: 'system-ui, "Microsoft YaHei UI", sans-serif',
                bundled: false,
                roles: ['body', 'dialogue', 'title']
              }
            ]
          }
        }),
        saveAppearance: async (request) => ({
          code: 2000,
          msg: 'ok',
          data: {
            ...request,
            fontPresets: [
              {
                id: 'system',
                label: '系统字体',
                family: 'system-ui',
                fallback: 'system-ui, "Microsoft YaHei UI", sans-serif',
                bundled: false,
                roles: ['body', 'dialogue', 'title']
              }
            ]
          }
        }),
        getSettingsSummary: async () => ({ code: 2000, msg: 'ok', data: null }),
        testConnection: async () => ({ code: 2000, msg: 'ok', data: { available: true } }),
        saveSettings: async () => ({ code: 2000, msg: 'ok', data: { hasApiKey: true } }),
        listModels: async () => ({ code: 2000, msg: 'ok', data: { models: ['demo-chat'] } }),
        chooseSaveLocation: async () => ({
          code: 2000,
          msg: '已选择保存位置',
          data: { directory: 'D:\\games\\Moonlight' }
        }),
        clearSaveLocation: async () => ({ code: 2000, msg: 'ok', data: null }),
        readUpdateStatus: async () => config.initial,
        onAppUpdateStatus: (listener) => {
          listeners.push(listener)
          return () => {
            const index = listeners.indexOf(listener)
            if (index >= 0) listeners.splice(index, 1)
          }
        },
        checkForUpdate: async () => {
          window.__appUpdateCalls.push('check')
          return config.check
        },
        downloadUpdate: async () => {
          window.__appUpdateCalls.push('download')
          return config.download
        },
        installUpdate: async () => {
          window.__appUpdateCalls.push('install')
          return config.install
        },
        onProjectProgress: () => () => {}
      }
    },
    update
  )
}

async function mount() {
  await page.addScriptTag({ content: script })
  await expect(settingsEntry(page)).toBeVisible()
}

async function openUpdateSection() {
  await settingsEntry(page).click()
  const dialog = page.getByRole('dialog', { name: '设置' })
  await expect(dialog).toBeVisible()
  await selectSettingsSection(page, GUIDE_UPDATE_SECTION)
  return dialog
}

async function shot(name) {
  await page.screenshot({ path: join(evidenceDir, `${name}.png`), fullPage: true })
}

async function evidence(name, payload) {
  await writeFile(join(evidenceDir, `${name}.json`), `${JSON.stringify(payload, null, 2)}\n`)
}

test('非安装版显示不可用和手动下载入口', async () => {
  await installBridge({
    initial: {
      code: 2000,
      msg: '更新状态已读取',
      data: { phase: 'idle', currentVersion: '0.3.2', supported: false }
    },
    check: { code: 5101, msg: '当前运行形态不支持应用内更新' },
    download: { code: 5101, msg: '当前运行形态不支持应用内更新' },
    install: { code: 5101, msg: '当前运行形态不支持应用内更新' }
  })
  await mount()
  const dialog = await openUpdateSection()

  await expect(dialog).toContainText('应用内更新不可用')
  await expect(dialog.getByRole('button', { name: '应用内更新不可用' })).toBeDisabled()
  await expect(
    dialog.getByRole('link', { name: /从 GitHub Releases 手动下载/ })
  ).toBeVisible()
  await shot('01-unsupported')

  await evidence('unsupported', {
    boundary: '页面桥固定返回 supported=false；未启动安装版、真实更新源或安装器。',
    title: '应用内更新不可用',
    manualDownloadVisible: true,
    actionDisabled: true
  })
})

test('检查、下载、推送完成和重启安装的状态流转', async () => {
  await installBridge({
    initial: {
      code: 2000,
      msg: '更新状态已读取',
      data: { phase: 'idle', currentVersion: '0.3.0', supported: true }
    },
    check: {
      code: 2000,
      msg: '更新检查完成',
      data: { phase: 'available', currentVersion: '0.3.0', release }
    },
    download: {
      code: 2000,
      msg: '更新下载已开始',
      data: {
        phase: 'downloading',
        currentVersion: '0.3.0',
        supported: true,
        release,
        progress: { percent: 42, transferred: 420, total: 1000, bytesPerSecond: 100 }
      }
    },
    install: { code: 2000, msg: '正在重启安装更新', data: null }
  })
  await mount()
  const dialog = await openUpdateSection()

  await dialog.getByRole('button', { name: '检查更新' }).click()
  await expect(dialog.getByRole('heading', { name: '发现新版本 0.3.2' })).toBeVisible()
  await expect(dialog.getByRole('button', { name: '立即更新' })).toBeEnabled()
  await shot('02-available')

  await dialog.getByRole('button', { name: '立即更新' }).click()
  await expect(dialog.getByRole('heading', { name: '正在下载 42%' })).toBeVisible()
  const progress = dialog.getByRole('progressbar', { name: '更新下载进度' })
  await expect(progress).toHaveAttribute('aria-valuenow', '42')
  await expect(dialog.getByRole('button', { name: '正在下载…' })).toBeDisabled()
  await shot('03-downloading')

  await page.evaluate(() => {
    window.__emitAppUpdate({
      phase: 'downloaded',
      currentVersion: '0.3.0',
      supported: true,
      release: { version: '0.3.2' },
      progress: { percent: 100, transferred: 1000, total: 1000, bytesPerSecond: 100 }
    })
  })
  await expect(dialog.getByRole('heading', { name: '更新已下载，重启后完成安装' })).toBeVisible()
  await expect(dialog.getByRole('button', { name: '重启安装' })).toBeEnabled()
  await shot('04-downloaded')

  await dialog.getByRole('button', { name: '重启安装' }).click()
  await page.evaluate(() => {
    window.__emitAppUpdate({
      phase: 'installing',
      currentVersion: '0.3.0',
      supported: true,
      release: { version: '0.3.2' }
    })
  })
  await expect(dialog.getByRole('heading', { name: '正在安装更新…' })).toBeVisible()
  await expect(dialog.getByRole('button', { name: '正在安装…' })).toBeDisabled()
  await shot('05-installing')

  const calls = await page.evaluate(() => window.__appUpdateCalls)
  expect(calls).toEqual(['check', 'download', 'install'])
  await evidence('state-flow', {
    boundary:
      '页面使用本地桥替身：检查、下载、完成和安装状态均由替身返回或推送；没有下载真实安装包、启动安装器或重启应用。',
    release,
    calls,
    states: ['available', 'downloading', 'downloaded', 'installing'],
    screenshots: ['02-available', '03-downloading', '04-downloaded', '05-installing']
  })
})

test('下载失败推送显示原因、重试和手动下载', async () => {
  await installBridge({
    initial: {
      code: 2000,
      msg: '更新状态已读取',
      data: {
        phase: 'available',
        currentVersion: '0.3.0',
        supported: true,
        release
      }
    },
    check: { code: 2000, msg: '更新检查完成', data: { phase: 'idle', currentVersion: '0.3.0' } },
    download: {
      code: 2000,
      msg: '更新下载已开始',
      data: {
        phase: 'downloading',
        currentVersion: '0.3.0',
        supported: true,
        release,
        progress: { percent: 10, transferred: 100, total: 1000, bytesPerSecond: 50 }
      }
    },
    install: { code: 2000, msg: '正在重启安装更新', data: null }
  })
  await mount()
  const dialog = await openUpdateSection()

  await dialog.getByRole('button', { name: '立即更新' }).click()
  await expect(dialog.getByRole('heading', { name: '正在下载 10%' })).toBeVisible()
  await page.evaluate(() => {
    window.__emitAppUpdate({
      phase: 'failed',
      currentVersion: '0.3.0',
      supported: true,
      release: { version: '0.3.2' },
      failure: { kind: 'download-failed', message: '更新下载失败，请重试' }
    })
  })

  await expect(dialog.getByRole('heading', { name: '更新没有完成' })).toBeVisible()
  await expect(dialog.getByText('下载没有完成，重新检查后会再试一次。')).toBeVisible()
  await expect(dialog.getByRole('button', { name: '重试' })).toBeVisible()
  await expect(
    dialog.getByRole('link', { name: /从 GitHub Releases 手动下载/ })
  ).toBeVisible()

  const errorDialog = page.getByRole('dialog', { name: '更新下载失败' })
  await expect(errorDialog).toBeVisible()
  await expect(errorDialog.getByText('下载没有完成，请重试或手动下载安装包。')).toBeVisible()
  await expect(errorDialog.getByRole('button', { name: '重试' })).toBeVisible()
  await expect(
    errorDialog.getByRole('link', { name: /从 GitHub Releases 手动下载/ })
  ).toBeVisible()
  await shot('06-download-failed')

  await evidence('download-failed', {
    boundary: '下载失败由本地桥推送；没有发起真实网络请求，也没有安装或重启。',
    failureKind: 'download-failed',
    inlineFailureVisible: true,
    errorDialog: {
      title: '更新下载失败',
      retryVisible: true,
      manualDownloadVisible: true
    }
  })
})
