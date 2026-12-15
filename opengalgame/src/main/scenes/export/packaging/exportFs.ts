import * as fs from 'node:fs'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)

/**
 * Electron 主进程必须使用 original-fs：导出的 app.asar 处在待发布目录中，
 * 用普通 fs 会把 asar 当文件读取或把内部路径当目录。
 */
export const exportFs: typeof fs = process.versions.electron ? require('original-fs') : fs
