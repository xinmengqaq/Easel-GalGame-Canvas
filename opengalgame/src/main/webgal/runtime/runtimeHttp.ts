import type { ServerResponse } from 'node:http'
import { realpath, stat } from 'node:fs/promises'
import { resolve } from 'node:path'

import { isInsideRoot, projectPathsForGameRequest } from '../assetPath'

import { defaultRuntimeAssetFor } from './defaultRuntimeAssets'

export type ResolvedRuntimeFile =
  | { readonly kind: 'file'; readonly filePath: string }
  | { readonly kind: 'default-asset'; readonly body: string; readonly contentType: string }

const contentTypes: Record<string, string> = {
  html: 'text/html; charset=utf-8',
  js: 'text/javascript; charset=utf-8',
  css: 'text/css; charset=utf-8',
  json: 'application/json; charset=utf-8',
  txt: 'text/plain; charset=utf-8',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
  svg: 'image/svg+xml',
  mp3: 'audio/mpeg',
  ogg: 'audio/ogg',
  wav: 'audio/wav',
  mp4: 'video/mp4',
  webm: 'video/webm'
}

export function contentType(path: string): string {
  const extension = path.slice(path.lastIndexOf('.') + 1).toLowerCase()
  return contentTypes[extension] ?? 'application/octet-stream'
}

export function safePathname(pathname: string): string | undefined {
  let decoded: string
  try {
    decoded = decodeURIComponent(pathname)
  } catch {
    return undefined
  }
  if (decoded.includes('\0') || decoded.includes('\\')) return undefined
  const normalized = decoded.replace(/^\/+/, '')
  if (normalized.split('/').some((part) => part === '..')) return undefined
  return normalized
}

export function writeText(response: ServerResponse, statusCode: number, body: string): void {
  response.writeHead(statusCode, {
    'Content-Type': 'text/plain; charset=utf-8',
    'Cache-Control': 'no-store'
  })
  response.end(body)
}

/**
 * 只把引擎 dist 与工程的 game/、assets/ 映射为可读文件。
 * 工程文件优先于同类默认资源；其它缺失保持 404，不暴露工程根或用户目录。
 */
export async function resolveRuntimeFile(
  pathname: string,
  engineDist: string | undefined,
  projectRoot: string | undefined
): Promise<ResolvedRuntimeFile | undefined> {
  if (!engineDist) return undefined
  if (!pathname.startsWith('game/')) {
    const filePath = await resolveContainedFile(
      engineDist,
      resolve(engineDist, pathname || 'index.html')
    )
    return filePath ? { kind: 'file', filePath } : undefined
  }
  if (projectRoot) {
    for (const relativePath of projectPathsForGameRequest(pathname.slice('game/'.length))) {
      const filePath = await resolveContainedFile(
        projectRoot,
        resolve(projectRoot, relativePath)
      )
      if (filePath) return { kind: 'file', filePath }
    }
  }
  const defaultAsset = defaultRuntimeAssetFor(pathname)
  if (!defaultAsset) return undefined
  return {
    kind: 'default-asset',
    body: defaultAsset.body,
    contentType: defaultAsset.contentType
  }
}

async function resolveContainedFile(root: string, candidate: string): Promise<string | undefined> {
  if (!isInsideRoot(root, candidate)) return undefined
  try {
    const resolved = await realpath(candidate)
    if (!isInsideRoot(root, resolved)) return undefined
    const file = await stat(resolved)
    return file.isFile() ? resolved : undefined
  } catch {
    return undefined
  }
}
