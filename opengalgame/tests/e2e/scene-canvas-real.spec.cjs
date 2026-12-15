const { test, expect } = require('@playwright/test')
const { execFileSync, spawn } = require('node:child_process')
const { chmod, mkdir, mkdtemp, readFile, readdir, rm, writeFile } = require('node:fs/promises')
const net = require('node:net')
const { tmpdir } = require('node:os')
const { join, resolve } = require('node:path')

const { seedGuidePreference } = require('./support/guide-preference.cjs')

const appRoot = resolve(__dirname, '..', '..')
const evidenceDir = join(
  appRoot,
  '..',
  'harness',
  'handoffs',
  'evidence',
  '2026-12-14-scene-canvas'
)
const projectId = 'p-canvas'
const sceneId = 'scene-1'
const canvasId = 'canvas-1'
const sourceId = 'doc-notes'

let world
let baseUrl
const children = new Set()

function hex(value) {
  return Buffer.from(value, 'utf8').toString('hex')
}

function canvasFile(projectRoot) {
  return join(
    projectRoot,
    '.opengalgame',
    'canvases',
    hex(sceneId),
    `${hex(canvasId)}.json`
  )
}

function sourceDescriptorPath(projectRoot) {
  return join(projectRoot, '.opengalgame', 'inputs', 'sources', `${hex(sourceId)}.json`)
}

function sourceBodyPath(projectRoot) {
  return join(projectRoot, '.opengalgame', 'inputs', 'documents', `${hex(sourceId)}.md`)
}

function currentDocument(title) {
  return {
    formatVersion: 5,
    projectId,
    sceneId,
    canvasId,
    viewport: { x: 0, y: 0, zoom: 1 },
    cards: [
      {
        kind: 'document',
        cardId: 'card-notes',
        sourceId,
        title,
        summary: '',
        usage: { targetIds: [] },
        layout: { x: 60, y: 60, width: 320, height: 220 }
      }
    ],
    relations: []
  }
}

function legacyDocument(title) {
  return {
    formatVersion: 4,
    projectId,
    sceneId,
    canvasId,
    viewport: { x: 0, y: 0, zoom: 1 },
    cards: [
      {
        kind: 'document',
        cardId: 'card-notes',
        sourceId,
        title,
        summary: '',
        layout: { x: 60, y: 60, width: 320, height: 220 }
      }
    ],
    relations: []
  }
}

async function seedWorld() {
  const root = await mkdtemp(join(tmpdir(), 'scene-canvas-r24-'))
  const userDirectory = join(root, 'userhome')
  const projectRoot = join(root, 'project')
  await mkdir(userDirectory, { recursive: true })
  await mkdir(join(projectRoot, '.opengalgame', 'inputs', 'sources'), { recursive: true })
  await mkdir(join(projectRoot, '.opengalgame', 'inputs', 'documents'), { recursive: true })
  await mkdir(join(projectRoot, '.opengalgame', 'canvases', hex(sceneId)), { recursive: true })
  await mkdir(join(projectRoot, 'game', 'scene'), { recursive: true })

  await writeFile(
    join(projectRoot, '.opengalgame', 'project.json'),
    JSON.stringify({ id: projectId, name: '场景画布验收', synopsis: '' })
  )
  await writeFile(
    join(projectRoot, '.opengalgame', 'manifest.json'),
    JSON.stringify({ formatVersion: 2, projectId, operationId: 'op-register' })
  )
  await writeFile(
    join(projectRoot, '.opengalgame', 'scene-locks.json'),
    JSON.stringify({ scenes: [{ sceneId, lockState: 'unlocked' }] })
  )
  await writeFile(
    join(projectRoot, '.opengalgame', 'inputs', 'catalog.json'),
    JSON.stringify({ formatVersion: 1, projectId, folders: [], placements: [] })
  )
  await writeFile(join(projectRoot, 'game', 'scene', 'start.txt'), '旁白:场景画布验收;\n')
  await writeFile(
    sourceDescriptorPath(projectRoot),
    JSON.stringify({
      formatVersion: 1,
      projectId,
      sourceId,
      content: {
        kind: 'document',
        title: '笔记.md',
        topics: [],
        importFormat: 'markdown',
        bodyFile: `${hex(sourceId)}.md`
      }
    })
  )
  await writeFile(sourceBodyPath(projectRoot), '# 初始正文\n')
  await writeFile(canvasFile(projectRoot), JSON.stringify(currentDocument('笔记')))
  await writeFile(
    join(userDirectory, 'projects.json'),
    JSON.stringify({
      registrations: [{ id: projectId, directory: projectRoot, operationId: 'op-register' }]
    })
  )

  execFileSync('git', ['init'], { cwd: projectRoot })
  execFileSync('git', ['config', 'core.autocrlf', 'false'], { cwd: projectRoot })
  execFileSync('git', ['config', 'user.email', 'e2e@example.test'], { cwd: projectRoot })
  execFileSync('git', ['config', 'user.name', 'e2e'], { cwd: projectRoot })
  execFileSync('git', ['add', '-A'], { cwd: projectRoot })
  execFileSync('git', ['commit', '-m', 'seed'], { cwd: projectRoot })
  return { root, userDirectory, projectRoot }
}

function freePort() {
  return new Promise((resolvePort, reject) => {
    const probe = net.createServer()
    probe.unref()
    probe.once('error', reject)
    probe.listen(0, '127.0.0.1', () => {
      const address = probe.address()
      const port = typeof address === 'object' && address !== null ? address.port : 0
      probe.close(() => resolvePort(port))
    })
  })
}

async function waitForHttp(url, timeoutMs) {
  const deadline = Date.now() + timeoutMs
  let lastError
  while (Date.now() < deadline) {
    try {
      const response = await fetch(url)
      if (response.ok) return
    } catch (error) {
      lastError = error
    }
    await new Promise((resolveWait) => setTimeout(resolveWait, 250))
  }
  throw new Error(`Vite 未在 ${timeoutMs}ms 内就绪: ${lastError ?? 'timeout'}`)
}

async function startServer() {
  world = await seedWorld()
  const port = await freePort()
  baseUrl = `http://127.0.0.1:${port}/`
  const env = { ...process.env }
  delete env.OPENGALGAME_BROWSER_FILES
  env.OPENGALGAME_DEV_USER_DIRECTORY = world.userDirectory
  const child = spawn(
    process.execPath,
    [
      join(appRoot, 'node_modules', 'vite', 'bin', 'vite.js'),
      '--config',
      'vite.renderer.config.ts',
      '--port',
      String(port),
      '--open',
      'false'
    ],
    { cwd: appRoot, env, stdio: ['ignore', 'pipe', 'pipe'] }
  )
  let output = ''
  child.stdout.on('data', (chunk) => {
    output += chunk.toString()
  })
  child.stderr.on('data', (chunk) => {
    output += chunk.toString()
  })
  children.add(child)
  try {
    await waitForHttp(baseUrl, 60000)
  } catch (error) {
    throw new Error(`${error.message}\n${output.slice(-2000)}`)
  }
}

async function stopChildren() {
  for (const child of children) {
    if (child.exitCode !== null) continue
    child.kill()
    await Promise.race([
      new Promise((resolveExit) => child.once('exit', resolveExit)),
      new Promise((resolveWait) => setTimeout(resolveWait, 3000))
    ])
    if (child.exitCode === null) {
      try {
        execFileSync('taskkill', ['/pid', String(child.pid), '/t', '/f'], { stdio: 'ignore' })
      } catch {}
    }
  }
  children.clear()
}

async function openWorkbench(page) {
  await seedGuidePreference(page)
  await page.goto(baseUrl)
  await page.waitForLoadState('networkidle')
  await expect(page.getByRole('button', { name: /导入项目/ })).toBeVisible({ timeout: 30000 })
  await page.getByRole('button', { name: '项目选择' }).click()
  await expect(page.getByRole('heading', { name: '项目' })).toBeVisible()
  await page.getByTestId('project-card').first().click()
  await expect(page.getByRole('heading', { name: '工作区' })).toBeVisible({ timeout: 30000 })
  await expect(page.getByTestId('rf__node-card-notes')).toBeVisible({ timeout: 60000 })
}

async function editCardTitle(page, title) {
  await page.getByTestId('rf__node-card-notes').click({ button: 'right' })
  await page.getByRole('menuitem', { name: '编辑标题和简介' }).click()
  await expect(page.getByRole('heading', { name: '编辑输入卡片' })).toBeVisible()
  await page.locator('#edit-card-title').fill(title)
  await page.getByRole('button', { name: '应用', exact: true }).click()
  await expect(page.getByRole('heading', { name: '编辑输入卡片' })).toHaveCount(0)
  await expect(page.getByTestId('rf__node-card-notes')).toContainText(title)
}

async function clickSave(page) {
  await page.getByRole('button', { name: '保存', exact: true }).click()
}

function saveSignal(page) {
  return page.locator('[data-motion="save"] [data-tone]')
}

async function savedFile() {
  return JSON.parse(await readFile(canvasFile(world.projectRoot), 'utf8'))
}

async function waitForFormatVersion(version) {
  await expect
    .poll(async () => (await savedFile()).formatVersion, { timeout: 30000 })
    .toBe(version)
}

test.use({ viewport: { width: 1440, height: 960 } })
test.describe.configure({ mode: 'serial' })
test.setTimeout(120000)

test.beforeAll(async () => {
  await mkdir(evidenceDir, { recursive: true })
  await startServer()
})

test.afterAll(async () => {
  await stopChildren()
  if (world) await rm(world.root, { recursive: true, force: true })
})

test('卡片改名保存后重开工作台内容一致', async ({ page }) => {
  await openWorkbench(page)
  await editCardTitle(page, '重开标题')
  await clickSave(page)
  await expect(saveSignal(page)).toHaveAttribute('data-tone', 'ok', { timeout: 15000 })
  await expect(saveSignal(page)).toContainText('已保存')
  await expect.poll(async () => (await savedFile()).cards[0].title).toBe('重开标题')
  await page.screenshot({ path: join(evidenceDir, '01-saved.png'), fullPage: true })

  await page.reload()
  await openWorkbench(page)
  await expect(page.getByTestId('rf__node-card-notes')).toContainText('重开标题')
  await page.screenshot({ path: join(evidenceDir, '02-reopened.png'), fullPage: true })
})

test('保存冲突不吞本地改动，解除后重试成功', async ({ page }) => {
  await openWorkbench(page)
  await editCardTitle(page, '冲突中的标题')
  const target = canvasFile(world.projectRoot)
  await chmod(target, 0o444)
  await clickSave(page)
  await expect(saveSignal(page)).toHaveAttribute('data-tone', 'danger', { timeout: 15000 })
  await expect(saveSignal(page)).toContainText('未保存')
  await expect(page.getByTestId('rf__node-card-notes')).toContainText('冲突中的标题')
  expect((await savedFile()).cards[0].title).toBe('重开标题')
  await page.screenshot({ path: join(evidenceDir, '03-conflict-kept-edits.png'), fullPage: true })

  await chmod(target, 0o666)
  await clickSave(page)
  await expect(saveSignal(page)).toHaveAttribute('data-tone', 'ok', { timeout: 15000 })
  await expect.poll(async () => (await savedFile()).cards[0].title).toBe('冲突中的标题')
  await page.screenshot({ path: join(evidenceDir, '04-conflict-retried.png'), fullPage: true })
})

test('旧格式卡片打开时迁移到当前格式并保留内容', async ({ page }) => {
  await writeFile(canvasFile(world.projectRoot), JSON.stringify(legacyDocument('旧格式卡片')))
  await page.reload()
  await openWorkbench(page)
  await expect(page.getByTestId('rf__node-card-notes')).toContainText('旧格式卡片')
  await waitForFormatVersion(5)
  const migrated = await savedFile()
  expect(migrated.cards[0].usage).toEqual({ targetIds: [] })

  const backupRoot = join(world.userDirectory, 'migrations', 'scene-canvas')
  const batches = (await readdir(backupRoot)).filter((name) => !name.startsWith('.'))
  expect(batches.length).toBeGreaterThan(0)
  const batch = join(backupRoot, batches[0])
  const manifest = JSON.parse(await readFile(join(batch, 'manifest.json'), 'utf8'))
  expect(manifest.batchId).toBe(batches[0])
  const report = JSON.parse(await readFile(join(batch, 'report.json'), 'utf8'))
  expect(report.sourceVersion).toBe(4)
  expect(report.targetVersion).toBe(5)
  await page.screenshot({ path: join(evidenceDir, '05-legacy-migrated.png'), fullPage: true })
})
