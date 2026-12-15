const { app, BrowserWindow, dialog, safeStorage } = require('electron')
const assert = require('node:assert/strict')
const { mkdtempSync, mkdirSync, readFileSync, existsSync, writeFileSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { pathToFileURL } = require('node:url')

const root = mkdtempSync(join(tmpdir(), 'opengalgame-electron-'))
const data = join(root, 'app')
const userDirectory = join(root, '.opengalgame')
const workspace = join(root, '测试作品')
mkdirSync(data)
mkdirSync(workspace)
app.setPath('userData', data)
app.disableHardwareAcceleration()
const timeout = setTimeout(() => {
  process.stderr.write('Electron 验证超时\n')
  app.exit(1)
}, 30000)

app
  .whenReady()
  .then(async () => {
    const { createHomeBackend } = require('../../out/qa/home.cjs')
    const rendererPath = join(__dirname, '../../out/renderer/index.html')
    let window = null
    dialog.showOpenDialog = async (_window, options) => {
      assert.ok(options.properties.includes('openDirectory'))
      assert.ok(!options.properties.includes('openFile'))
      return { canceled: false, filePaths: [workspace] }
    }
    const close = await createHomeBackend({
      getWindow: () => window,
      rendererUrl: pathToFileURL(rendererPath).href,
      userDirectory
    })
    const windowOptions = {
      show: false,
      webPreferences: {
        preload: join(__dirname, '../../out/preload/index.js'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true
      }
    }
    window = new BrowserWindow(windowOptions)
    await window.loadFile(rendererPath)
    const call = (source) => window.webContents.executeJavaScript(source)
    assert.equal(await call('typeof window.opengalgame.createProject'), 'function')
    assert.equal(await call('typeof window.opengalgame.chooseSaveLocation'), 'function')
    assert.equal(await call('typeof window.opengalgame.clearSaveLocation'), 'function')
    assert.equal((await call('window.opengalgame.getSettingsSummary()')).data, null)
    const appearancePath = join(userDirectory, 'appearance.json')
    assert.equal(existsSync(appearancePath), false)
    const appearanceDefault = await call('window.opengalgame.readAppearance()')
    assert.equal(appearanceDefault.code, 2000)
    assert.equal(appearanceDefault.data.bodyTextSize, 15)
    assert.equal(appearanceDefault.data.fontPresets.length, 5)
    assert.equal(existsSync(appearancePath), false)
    const appearanceSaved = await call(`window.opengalgame.saveAppearance({
      fontPresetId: 'source-han-serif',
      bodyTextSize: 18,
      glassOpacity: 55,
      highContrast: true,
      reducedMotion: 'off',
      themePreset: 'default'
    })`)
    assert.equal(appearanceSaved.code, 2000)
    assert.equal(appearanceSaved.data.fontPresets.length, 5)
    const appearanceDocument = JSON.parse(readFileSync(appearancePath, 'utf8'))
    assert.deepEqual(appearanceDocument, {
      formatVersion: 1,
      fontPresetId: 'source-han-serif',
      bodyTextSize: 18,
      glassOpacity: 55,
      highContrast: true,
      reducedMotion: 'off',
      themePreset: 'default'
    })
    const appearanceReread = await call('window.opengalgame.readAppearance()')
    assert.equal(appearanceReread.code, 2000)
    assert.equal(appearanceReread.data.bodyTextSize, 18)
    assert.equal(appearanceReread.data.fontPresetId, 'source-han-serif')
    const appearanceInvalid = await call(`window.opengalgame.saveAppearance({
      fontPresetId: 'source-han-serif',
      bodyTextSize: 18,
      glassOpacity: 55,
      highContrast: true,
      reducedMotion: 'off',
      themePreset: 'default',
      extra: true
    })`)
    assert.equal(appearanceInvalid.code, 4101)
    const corruptAppearance = '{broken'
    writeFileSync(appearancePath, corruptAppearance, 'utf8')
    const appearanceFallback = await call('window.opengalgame.readAppearance()')
    assert.equal(appearanceFallback.code, 2000)
    assert.equal(appearanceFallback.data.bodyTextSize, 15)
    assert.equal(readFileSync(appearancePath, 'utf8'), corruptAppearance)
    assert.equal(
      (
        await call(
          'window.opengalgame.createProject({ operationId: "bad", name: "n", directory: "C:/forbidden" })'
        )
      ).code,
      4101
    )
    const result = await call(`(async () => {
    const progress = []
    const off = window.opengalgame.onProjectProgress(value => progress.push(value))
    const response = await window.opengalgame.createProject({ operationId: 'electron-create', name: '桌面作品' })
    off()
    return { response, progress }
  })()`)
    assert.equal(result.response.code, 2000)
    assert.equal(result.progress.at(-1).stage, 'completed')
    const manifest = JSON.parse(readFileSync(join(workspace, '.opengalgame/manifest.json'), 'utf8'))
    assert.equal(manifest.projectId, result.response.data.projectId)
    assert.ok(!JSON.stringify(result).includes(workspace))
    assert.equal(
      (await call('window.opengalgame.importProject({ operationId: "duplicate" })')).code,
      1205
    )
    const foreign = new BrowserWindow(windowOptions)
    await foreign.loadFile(rendererPath)
    assert.equal(
      (await foreign.webContents.executeJavaScript('window.opengalgame.getSettingsSummary()')).code,
      4102
    )
    assert.equal(
      (await foreign.webContents.executeJavaScript('window.opengalgame.readUpdateStatus({})')).code,
      4102
    )
    foreign.destroy()
    const updateStatus = await call('window.opengalgame.readUpdateStatus({})')
    assert.equal(updateStatus.code, 2000)
    assert.equal(updateStatus.data.phase, 'idle')
    assert.equal(updateStatus.data.supported, false)
    assert.equal(updateStatus.data.currentVersion, app.getVersion())
    const updateSubscription = await call(`(async () => {
      const received = []
      const off = window.opengalgame.onAppUpdateStatus((status) => received.push(status))
      const first = await window.opengalgame.checkForUpdate({ reason: 'manual' })
      await new Promise((resolve) => setTimeout(resolve, 100))
      const whileSubscribed = received.length
      off()
      const second = await window.opengalgame.checkForUpdate({ reason: 'manual' })
      await new Promise((resolve) => setTimeout(resolve, 100))
      return {
        first,
        second,
        whileSubscribed,
        afterUnsubscribe: received.length,
        last: received.at(-1)
      }
    })()`)
    assert.equal(updateSubscription.first.code, 5101)
    assert.equal(updateSubscription.second.code, 5101)
    assert.ok(updateSubscription.whileSubscribed >= 1, '订阅后应收到开发形态的失败状态')
    assert.equal(updateSubscription.last.phase, 'failed')
    assert.equal(updateSubscription.last.failure.kind, 'unsupported')
    assert.equal(updateSubscription.afterUnsubscribe, updateSubscription.whileSubscribed)
    assert.ok(safeStorage.isEncryptionAvailable(), '系统安全存储不可用')
    const saved = await call(
      'window.opengalgame.saveSettings({providerId:"openai-compatible",baseUrl:"http://localhost:9999/v1",model:"smoke",contextWindow:8192,maxOutputTokens:1024,apiKey:{kind:"replace",value:"temporary-smoke-secret"}})'
    )
    assert.equal(saved.code, 2000)
    assert.equal(saved.data.hasApiKey, true)
    assert.ok(!JSON.stringify(saved).includes('temporary-smoke-secret'))
    const summary = await call('window.opengalgame.getSettingsSummary()')
    assert.equal(summary.code, 2000)
    assert.equal(summary.data.hasApiKey, true)
    assert.equal(summary.data.model, 'smoke')
    assert.ok(!JSON.stringify(summary).includes('temporary-smoke-secret'))
    const invalidSave = await call(
      'window.opengalgame.saveSettings({providerId:"openai-compatible",baseUrl:"http://localhost:9999/v1",model:"smoke",contextWindow:8192,maxOutputTokens:1024,apiKey:{kind:"replace",value:"temporary-smoke-secret"},extra:true})'
    )
    assert.equal(invalidSave.code, 4101)
    for (const file of ['models.json', 'credentials.json']) {
      const stored = readFileSync(join(userDirectory, file), 'utf8')
      assert.ok(!stored.includes('temporary-smoke-secret'))
    }
    window.destroy()
    await close()
    clearTimeout(timeout)
    process.stdout.write(
      `Electron ${process.versions.electron}：目录创建、工程文件、外观读写、preload、IPC 来源隔离、应用更新状态与系统密钥加密验证通过\n`
    )
    app.quit()
  })
  .catch((error) => {
    process.stderr.write(`${error.stack}\n`)
    clearTimeout(timeout)
    app.exit(1)
  })
