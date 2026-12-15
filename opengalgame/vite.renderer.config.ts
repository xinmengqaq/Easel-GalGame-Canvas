import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { readFileSync } from 'node:fs'
import { resolve } from 'path'
import type { UserConfig } from 'vite'

import { browserDevFilesPlugin } from './src/dev/server/plugin'

const rendererRoot = resolve(__dirname, 'src/bootstrap')

function readAppVersion(): string {
  const parsed: unknown = JSON.parse(readFileSync(resolve(__dirname, 'package.json'), 'utf8'))
  if (
    typeof parsed === 'object' &&
    parsed !== null &&
    'version' in parsed &&
    typeof parsed.version === 'string'
  ) {
    return parsed.version
  }
  throw new Error('package.json version is missing')
}

export const appVersion = readAppVersion()

function browserFilesMode(): 'real' | 'fixture' {
  if (process.argv.some((arg) => arg.includes('electron-vite'))) return 'fixture'
  if (process.env.OPENGALGAME_BROWSER_FILES === 'fixture') return 'fixture'
  return 'real'
}

const browserFiles = browserFilesMode()

export const rendererAliases = {
  // 受保护验收入口保留旧路径解析，指向当前实现。
  '@bootstrap/sceneGeneration': resolve(__dirname, 'src/main/scenes/generation/create.ts'),
  '@infrastructure/workflow/WorkflowIdentity': resolve(
    __dirname,
    'src/main/scenes/generation/workflow/WorkflowIdentity.ts'
  ),
  '@domain/project-versioning/errors/ProjectVersioningErrorCodes': resolve(
    __dirname,
    'src/common/errors/ProjectVersioningErrorCodes.ts'
  ),
  '@domain/scene-generation/errors/SceneGenerationErrorCodes': resolve(
    __dirname,
    'src/common/errors/SceneGenerationErrorCodes.ts'
  ),
  '@modules/project-versioning/services/ManageProjectVersioning': resolve(
    __dirname,
    'src/main/project-versioning/ManageProjectVersioning.ts'
  ),
  '@modules/scene-generation/dto/SceneGenerationDTO': resolve(
    __dirname,
    'src/shared/sceneGenerationRequest.ts'
  ),
  '@modules/settings/connections/services/impl/ManageConnectionSettings': resolve(
    __dirname,
    'src/main/connections/ManageConnectionSettings.ts'
  ),
  '@modules/settings/connections/models/ConnectionSettings': resolve(
    __dirname,
    'src/main/connections/ConnectionSettings.ts'
  ),
  '@modules/settings/connections/ports/ModelConnectionGateway': resolve(
    __dirname,
    'src/main/connections/ModelConnectionGateway.ts'
  ),
  '@bootstrap': resolve(__dirname, 'src/bootstrap'),
  '@presentation': resolve(__dirname, 'src/presentation'),
  '@infrastructure': resolve(__dirname, 'src/infrastructure'),
  '@main': resolve(__dirname, 'src/main'),
  '@shared': resolve(__dirname, 'src/shared'),
  '@common': resolve(__dirname, 'src/common'),
  '@dev': resolve(__dirname, 'src/dev'),
  '@client': resolve(__dirname, 'src/client'),
  '@preload': resolve(__dirname, 'src/preload')
}

export const rendererConfig: UserConfig = {
  root: rendererRoot,
  publicDir: resolve(rendererRoot, 'public'),
  define: {
    'import.meta.env.VITE_OPENGALGAME_BROWSER_FILES': JSON.stringify(browserFiles),
    __APP_VERSION__: JSON.stringify(appVersion)
  },
  plugins: [
    react({ exclude: [/\/node_modules\//] }),
    tailwindcss(),
    ...(browserFiles === 'real' ? [browserDevFilesPlugin()] : [])
  ],
  resolve: {
    alias: rendererAliases,
    dedupe: ['react', 'react-dom', 'gsap']
  },
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: true,
    open: false
  }
}

export default rendererConfig
