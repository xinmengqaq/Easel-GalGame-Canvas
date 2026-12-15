import { useGSAP } from '@gsap/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import gsap from 'gsap'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'

import { AppUpdateClient } from '@client/AppUpdateClient'
import type { DesktopBridge } from '@client/DesktopBridge'
import { AppearanceSettingsClient } from '@client/AppearanceSettingsClient'
import { ConnectionSettingsClient } from '@client/ConnectionSettingsClient'
import { ProjectClient } from '@client/ProjectClient'
import { ProjectFilesClient } from '@client/ProjectFilesClient'
import { ProjectVersioningClient } from '@client/ProjectVersioningClient'
import { SceneCanvasClient } from '@client/SceneCanvasClient'
import { SceneExportClient } from '@client/SceneExportClient'
import { SceneGenerationClient } from '@client/SceneGenerationClient'
import { ScenePreviewClient } from '@client/ScenePreviewClient'
import { SystemPathClient } from '@client/SystemPathClient'
import { App } from '@presentation/app/App'

import '@presentation/effects/base.css'
import '@presentation/effects/ai-elements.css'

gsap.registerPlugin(useGSAP)

const queryClient = new QueryClient({
  defaultOptions: {
    queries: { refetchOnWindowFocus: false, retry: false, staleTime: Infinity }
  }
})

const missingBridgeMessage = '桌面桥未注入，当前环境不能启动应用'

async function loadDesktopBridge(rootElement: HTMLElement): Promise<DesktopBridge> {
  if (window.opengalgame) return window.opengalgame
  if (import.meta.env.DEV) {
    const { createBrowserDesktopBridge } = await import('@dev/browser/BrowserDesktopBridge')
    return createBrowserDesktopBridge()
  }
  rootElement.textContent = missingBridgeMessage
  throw new Error(missingBridgeMessage)
}

async function startRenderer(): Promise<void> {
  const rootElement = document.getElementById('root')
  if (rootElement === null) {
    throw new Error('root element is missing')
  }
  const bridge = await loadDesktopBridge(rootElement)
  const projectClient = new ProjectClient(bridge)
  const appearanceClient = new AppearanceSettingsClient(bridge)
  const connectionClient = new ConnectionSettingsClient(bridge)
  const appUpdateClient = new AppUpdateClient(bridge)
  const projectFilesClient = new ProjectFilesClient(bridge)
  const sceneCanvasClient = new SceneCanvasClient(bridge)
  const projectVersioningClient = new ProjectVersioningClient(bridge)
  const sceneGenerationClient = new SceneGenerationClient(bridge)
  const scenePreviewClient = new ScenePreviewClient(bridge)
  const sceneExportClient = new SceneExportClient(bridge)
  const systemPathClient = new SystemPathClient(bridge)
  createRoot(rootElement).render(
    <StrictMode>
      <QueryClientProvider client={queryClient}>
        <App
          projectClient={projectClient}
          appearanceClient={appearanceClient}
          connectionClient={connectionClient}
          appUpdateClient={appUpdateClient}
          projectFilesClient={projectFilesClient}
          sceneCanvasClient={sceneCanvasClient}
          projectVersioningClient={projectVersioningClient}
          sceneGenerationClient={sceneGenerationClient}
          scenePreviewClient={scenePreviewClient}
          sceneExportClient={sceneExportClient}
          systemPathClient={systemPathClient}
        />
      </QueryClientProvider>
    </StrictMode>
  )
}

void startRenderer()
