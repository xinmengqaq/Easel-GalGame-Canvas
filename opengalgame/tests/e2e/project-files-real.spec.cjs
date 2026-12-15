const { test, expect } = require('@playwright/test')
const { execFileSync, spawn } = require('node:child_process')
const { mkdir, mkdtemp, readFile, rm, writeFile } = require('node:fs/promises')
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
  '2026-12-14-project-files'
)
const projectId = 'p-files'
const sourceId = 'doc-notes'
const sceneId = 'scene-1'
const canvasId = 'canvas-1'

let world
let baseUrl
const children = new Set()

function hex(value) {
  return Buffer.from(value, 'utf8').toString('hex')
}

function descriptorPath(projectRoot) {
  return join(projectRoot, '.opengalgame', 'inputs', 'sources', `${hex(sourceId)}.json`)
}

function bodyPath(projectRoot) {
  return join(projectRoot, '.opengalgame', 'inputs', 'documents', `${hex(sourceId)}.md`)
}

async function writeSource(projectRoot, body) {
  await writeFile(
    descriptorPath(projectRoot),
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
  await writeFile(bodyPath(projectRoot), body)
}

async function seedWorld() {
  const root = await mkdtemp(join(tmpdir(), 'project-files-r24-'))
  const userDirectory = join(root, 'userhome')
  const projectRoot = join(root, 'project')
  await mkdir(userDirectory, { recursive: true })
  await mkdir(join(projectRoot, '.opengalgame', 'inputs', 'sources'), { recursive: true })
  await mkdir(join(projectRoot, '.opengalgame', 'inputs', 'documents'), { recursive: true })
  await mkdir(join(projectRoot, '.opengalgame', 'canvases', hex(sceneId)), { recursive: true })
  await mkdir(join(projectRoot, 'game', 'scene'), { recursive: true })

  await writeFile(
    join(projectRoot, '.opengalgame', 'project.json'),
    JSON.stringify({ id: projectId, name: '工程文件验收', synopsis: '' })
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
    JSON.stringify({
      formatVersion: 1,
      projectId,
      folders: [],
      placements: []
    })
  )
  await writeFile(join(projectRoot, 'game', 'scene', 'start.txt'), '旁白:工程文件验收;\n')
  await writeSource(projectRoot, '# 初始正文\n')
  await writeFile(
    join(projectRoot, '.opengalgame', 'canvases', hex(sceneId), `${hex(canvasId)}.json`),
    JSON.stringify({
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
          title: '笔记',
          summary: '',
          usage: { targetIds: [] },
          layout: { x: 60, y: 60, width: 320, height: 220 }
        }
      ],
      relations: []
    })
  )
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
  await expect(page.getByTestId('input-catalog')).toBeVisible({ timeout: 30000 })
  await expect(
    page
      .locator('[data-testid="input-folder-row"], [data-testid="input-source-row"]')
      .first()
  ).toBeVisible({ timeout: 60000 })
}

async function openProjects(page) {
  await page.getByRole('button', { name: '返回项目页' }).click()
  await expect(page.getByRole('heading', { name: '项目' })).toBeVisible({ timeout: 15000 })
}

async function submitFolderName(page, name) {
  await page.getByRole('button', { name: '新建文件夹' }).click()
  await expect(page.getByRole('heading', { name: '新建文件夹' })).toBeVisible()
  await page.locator('#catalog-name-draft').fill(name)
  await page.getByRole('button', { name: '确定' }).click()
}

async function createFolder(page, name) {
  await submitFolderName(page, name)
  await expect(page.getByText('已新建文件夹')).toBeVisible({ timeout: 15000 })
  await expect(page.getByTestId('input-folder-row').filter({ hasText: name })).toBeVisible()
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

test('工作台新建文件夹和文档，重开后仍能看到结果', async ({ page }) => {
  await openWorkbench(page)
  await createFolder(page, '章节')
  await page.getByTestId('input-folder-row').filter({ hasText: '章节' }).dblclick()
  await page.getByRole('button', { name: '新建素材' }).click()
  await expect(page.getByRole('heading', { name: '新建素材' })).toBeVisible()
  await page.getByRole('button', { name: /新建空文档/ }).click()
  const editor = page.getByTestId('empty-document-editor')
  await expect(editor).toBeVisible()
  await page.locator('#empty-document-name').fill('新章节.md')
  await editor.locator('[contenteditable="true"]').first().fill('# 新章节正文')
  await page.getByRole('button', { name: '保存到工程' }).click()
  await expect(page.getByText('已创建文档')).toBeVisible({ timeout: 15000 })
  await expect(page.getByTestId('input-source-row').filter({ hasText: '新章节.md' })).toBeVisible()
  const sourceFiles = await page.evaluate(async () => {
    const response = await fetch('/__opengalgame/dev/call', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        method: 'listProjectInputSources',
        input: { projectId: 'p-files' }
      })
    })
    return (await response.json()).data.sources.map((source) => source.name)
  })
  expect(sourceFiles).toContain('新章节.md')
  await page.screenshot({ path: join(evidenceDir, '01-catalog-changed.png'), fullPage: true })

  await openProjects(page)
  await page.getByTestId('project-card').first().click()
  await expect(page.getByRole('heading', { name: '工作区' })).toBeVisible({ timeout: 30000 })
  await page.getByTestId('input-folder-row').filter({ hasText: '章节' }).dblclick()
  await expect(page.getByTestId('input-source-row').filter({ hasText: '新章节.md' })).toBeVisible()
  await page.screenshot({ path: join(evidenceDir, '02-reopen-persisted.png'), fullPage: true })
})

async function appendExternalFolder() {
  const path = join(world.projectRoot, '.opengalgame', 'inputs', 'catalog.json')
  const original = await readFile(path, 'utf8')
  const catalog = JSON.parse(original)
  await writeFile(
    path,
    JSON.stringify({
      ...catalog,
      folders: [
        ...catalog.folders,
        { folderId: 'folder-external', parentFolderId: null, name: '外部目录' }
      ]
    })
  )
  return { path, original }
}

test('目录被外部改写后保存被拒绝，刷新看到外部结果', async ({ page }) => {
  await openWorkbench(page)
  const external = await appendExternalFolder()
  await submitFolderName(page, '冲突创建')
  await expect(page.getByText('目录已变化，请重新核对')).toBeVisible({ timeout: 15000 })
  await expect(page.getByTestId('input-folder-row').filter({ hasText: '冲突创建' })).toHaveCount(0)
  await page.screenshot({ path: join(evidenceDir, '03-conflict-rejected.png'), fullPage: true })

  await page.getByRole('button', { name: '取消' }).click()
  await page.getByRole('button', { name: '刷新来源' }).click()
  await expect(page.getByTestId('input-folder-row').filter({ hasText: '外部目录' })).toBeVisible({
    timeout: 15000
  })
  await page.screenshot({ path: join(evidenceDir, '04-conflict-reloaded.png'), fullPage: true })
  await writeFile(external.path, external.original)
})

test('提交不明时阻止继续写，重开工程结算后恢复', async ({ page }) => {
  const aborted = { createProjectFolder: 0, recoverProjectFileOperations: 0 }
  await page.route('**/__opengalgame/dev/call', async (route) => {
    const payload = route.request().postDataJSON()
    if (payload?.method === 'createProjectFolder') {
      aborted.createProjectFolder += 1
      await route.abort()
      return
    }
    if (payload?.method === 'recoverProjectFileOperations') {
      aborted.recoverProjectFileOperations += 1
      await route.abort()
      return
    }
    await route.continue()
  })
  await openWorkbench(page)
  await submitFolderName(page, '待恢复')
  await expect(
    page.getByText('文件操作结果仍无法核对，请重新打开工程恢复。').first()
  ).toBeVisible({ timeout: 15000 })
  expect(aborted.createProjectFolder).toBeGreaterThan(0)
  await page.screenshot({ path: join(evidenceDir, '05-recovery-blocked.png'), fullPage: true })

  await page.unroute('**/__opengalgame/dev/call')
  await page.reload()
  await openWorkbench(page)
  await createFolder(page, '恢复后新建')
  await page.screenshot({ path: join(evidenceDir, '06-recovery-completed.png'), fullPage: true })
})
