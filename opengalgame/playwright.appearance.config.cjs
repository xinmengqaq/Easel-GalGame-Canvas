const { defineConfig, devices } = require('@playwright/test')
const fs = require('node:fs')
const path = require('node:path')

const { userDirectory } = require('./tests/e2e/support/appearance-isolated-user.cjs')

fs.rmSync(userDirectory, { recursive: true, force: true })
fs.mkdirSync(userDirectory, { recursive: true })

module.exports = defineConfig({
  testDir: path.join(__dirname, 'tests', 'e2e'),
  testMatch: 'appearance.spec.cjs',
  timeout: 60000,
  workers: 1,
  use: {
    baseURL: 'http://127.0.0.1:5173/',
    viewport: { width: 1280, height: 800 },
    locale: 'zh-CN',
    ...devices['Desktop Chrome'],
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure'
  },
  webServer: {
    command: 'npx vite --config vite.renderer.config.ts',
    url: 'http://127.0.0.1:5173/',
    reuseExistingServer: false,
    cwd: __dirname,
    env: {
      ...process.env,
      OPENGALGAME_BROWSER_FILES: 'real',
      OPENGALGAME_DEV_USER_DIRECTORY: userDirectory
    }
  },
  projects: [{ name: 'chromium', use: { browserName: 'chromium' } }]
})
