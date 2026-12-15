import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import path from 'node:path'

import { assertRelativePath, resolveContained } from '@infrastructure/git/containedPath'
import { resolveSceneAssetReference } from '@main/webgal/assetPath'
import {
  DEFAULT_GAME_CONFIG,
  DEFAULT_USER_STYLE_SHEET
} from '@main/webgal/runtime/defaultWebgalAssets'

import type { SavedSceneExportSource } from '../source'
import { exportFs } from './exportFs'
import { normalizeSourceAssets, type SourceAssetDigest } from './manifest'
import { writeCopiedTemplatePanicGuard } from './panicGuard'
import {
  TERRE_WINDOWS_RELEASE,
  assertOrdinaryDirectory,
  extractOfficialTemplates
} from './template'

const require = createRequire(import.meta.url)
const { cp, mkdir, readFile, rm, stat, writeFile } = exportFs.promises

type AsarPackager = {
  createPackageWithOptions(
    source: string,
    destination: string,
    options: { unpack: string }
  ): Promise<unknown>
}

/**
 * 解出官方模板，组装单个已保存场景，并生成 resources/app.asar。
 * @returns 实际复制进产物的素材来源摘要，供发布前复核。
 */
export async function assembleOfficialWindowsExport(
  releaseZip: string,
  exportDir: string,
  source: SavedSceneExportSource,
  projectRoot: string
): Promise<readonly SourceAssetDigest[]> {
  const extracted = path.join(exportDir, '.release')
  await extractOfficialTemplates(releaseZip, extracted)
  const electronTemplate = path.join(
    extracted,
    ...TERRE_WINDOWS_RELEASE.electronTemplate.split('/')
  )
  const webgalTemplate = path.join(extracted, ...TERRE_WINDOWS_RELEASE.webgalTemplate.split('/'))
  await assertOrdinaryDirectory(electronTemplate, 'WebGAL.exe')
  await assertOrdinaryDirectory(webgalTemplate, path.join('game', 'config.txt'))
  await cp(electronTemplate, exportDir, { recursive: true })
  const appDir = path.join(exportDir, 'resources', 'app')
  const publicDir = path.join(appDir, 'public')
  await cp(webgalTemplate, publicDir, { recursive: true })
  await renameManifest(path.join(publicDir, 'manifest.json'))
  await rm(path.join(publicDir, 'webgal-serviceworker.js'), { force: true })
  const sourceAssets = await writeSingleScene(publicDir, source, projectRoot)
  await maximizeCopiedTemplateWindow(path.join(appDir, 'main.js'))
  await writeCopiedTemplateBaseStyle(publicDir)
  await writeCopiedTemplatePanicGuard(publicDir)
  const asar = require(require.resolve('@electron/asar')) as AsarPackager
  await asar.createPackageWithOptions(appDir, path.join(exportDir, 'resources', 'app.asar'), {
    unpack: '**/node_modules/steamworks.js/dist/**'
  })
  await rm(appDir, { recursive: true, force: true })
  await rm(extracted, { recursive: true, force: true })
  const packed = await stat(path.join(exportDir, 'resources', 'app.asar'))
  if (!packed.isFile() || packed.size <= 0) throw new Error('empty asar')
  return sourceAssets
}

/** 把复制模板的主进程窗口改为铺满并最大化，同时拒绝模板已变化或替换不完整。 */
export async function maximizeCopiedTemplateWindow(mainPath: string): Promise<void> {
  const current = await readFile(mainPath, 'utf8')
  if (
    !current.includes('width: 1600') ||
    !current.includes('height: 900') ||
    !current.includes('useContentSize: true')
  ) {
    throw new Error('template window unchanged')
  }
  const next = current
    .replace(/\s*width:\s*1600,?/u, '')
    .replace(/\s*height:\s*900,?/u, '')
    .replace(/\s*useContentSize:\s*true,?/u, '')
    .replace(
      'win.loadFile',
      "const area = require('electron').screen.getPrimaryDisplay().workArea; win.setBounds(area); win.maximize();\n  win.loadFile"
    )
  if (
    next === current ||
    next.includes('width: 1600') ||
    next.includes('height: 900') ||
    next.includes('useContentSize')
  ) {
    throw new Error('template window unchanged')
  }
  await writeFile(mainPath, next)
}

export async function writeCopiedTemplateBaseStyle(publicDir: string): Promise<void> {
  const stylePath = path.join(publicDir, 'game', 'userStyleSheet.css')
  await writeFile(stylePath, DEFAULT_USER_STYLE_SHEET)
}

async function renameManifest(manifestPath: string): Promise<void> {
  const current = await readFile(manifestPath, 'utf8')
  const next = current.replaceAll('WebGAL DEMO', '当前场景').replaceAll('WebGAL', '当前场景')
  if (next === current || next.includes('WebGAL')) throw new Error('manifest unchanged')
  await writeFile(manifestPath, next)
}

/**
 * 用当前已保存正文替换模板场景，只保留模板动画、模板、tex 和样式，
 * 并逐字节复制正式引用素材。返回实际复制的素材摘要。
 */
export async function writeSingleScene(
  publicDir: string,
  source: SavedSceneExportSource,
  projectRoot: string
): Promise<readonly SourceAssetDigest[]> {
  const gameDir = path.join(publicDir, 'game')
  const templateSupport = path.join(publicDir, '.template-game')
  await cp(gameDir, templateSupport, { recursive: true })
  await rm(gameDir, { recursive: true, force: true })
  await mkdir(gameDir, { recursive: true })
  for (const name of ['animation', 'template', 'tex', 'userStyleSheet.css']) {
    await cp(path.join(templateSupport, name), path.join(gameDir, name), { recursive: true })
  }
  await rm(templateSupport, { recursive: true, force: true })
  const entry = assertRelativePath(source.entryRelativePath)
  if (!entry.startsWith('game/')) throw new Error('entry outside game')
  const entryInsideGame = entry.slice('game/'.length)
  await mkdir(path.dirname(path.join(gameDir, entryInsideGame)), { recursive: true })
  await writeFile(path.join(gameDir, 'config.txt'), DEFAULT_GAME_CONFIG)
  await writeFile(path.join(gameDir, entryInsideGame), source.sceneText)
  if (source.referencedAssets.length === 0) return []
  const assetDigests = new Map<string, string>()
  for (const asset of source.referencedAssets) {
    const sourcePath = assertRelativePath(asset.sourcePath)
    const packagePath = assertRelativePath(asset.packagePath)
    const resolved = resolveSceneAssetReference({
      sourcePath: packagePath,
      runtimeDirectory: packagePath.startsWith('game/')
        ? (packagePath.slice('game/'.length).split('/')[0] ?? '')
        : ''
    })
    if (resolved.canonicalPath !== packagePath) throw new Error('unresolved asset')
    const contained = await resolveContained(projectRoot, sourcePath)
    const sourceBytes = await readFile(contained)
    assetDigests.set(sourcePath, createHash('sha256').update(sourceBytes).digest('hex'))
    const destination = path.join(gameDir, packagePath.slice('game/'.length))
    await mkdir(path.dirname(destination), { recursive: true })
    await writeFile(destination, sourceBytes)
  }
  return normalizeSourceAssets(
    [...assetDigests].map(([sourcePath, sha256]) => ({ sourcePath, sha256 }))
  )
}
