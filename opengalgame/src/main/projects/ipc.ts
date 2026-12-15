import type { BrowserWindow, IpcMainInvokeEvent } from 'electron'

import { createIpcRequestAccess, isTrustedIpcSender, registerIpcHandlers } from '@main/ipc'
import { desktopBridgeChannels } from '@shared/channels'
import type { ProjectProgress } from '@shared/projects'

import type { ProjectHandlers } from './handlers'

export { ProjectHandlers } from './handlers'

interface ProjectIpcBinding {
  projects: ProjectHandlers
  getWindow: () => BrowserWindow | null
  rendererUrl: string
}

const { invoke: invokeChannels, event: eventChannels } = desktopBridgeChannels

export function registerProjectIpc(options: ProjectIpcBinding): () => void {
  const access = createIpcRequestAccess(options)
  const progress =
    (event: IpcMainInvokeEvent) =>
    (value: ProjectProgress): void => {
      if (!event.sender.isDestroyed() && isTrustedIpcSender(event, options))
        event.sender.send(eventChannels.onProjectProgress, value)
    }

  const handlers: Record<string, (event: IpcMainInvokeEvent, input: unknown) => Promise<unknown>> =
    {
      [invokeChannels.chooseSaveLocation]: (event, input) =>
        options.projects.chooseSaveLocation(input, access(event)),
      [invokeChannels.clearSaveLocation]: (event, input) =>
        options.projects.clearSaveLocation(input, access(event)),
      [invokeChannels.createProject]: (event, input) =>
        options.projects.createProject(input, access(event), progress(event)),
      [invokeChannels.importProject]: (event, input) =>
        options.projects.importProject(input, access(event), progress(event)),
      [invokeChannels.listProjects]: (event, input) =>
        options.projects.listProjects(input, access(event)),
      [invokeChannels.openProject]: (event, input) =>
        options.projects.openProject(input, access(event)),
      [invokeChannels.renameProject]: (event, input) =>
        options.projects.renameProject(input, access(event)),
      [invokeChannels.unregisterProject]: (event, input) =>
        options.projects.unregisterProject(input, access(event)),
      [invokeChannels.ensureProjectWorkspace]: (event, input) =>
        options.projects.ensureProjectWorkspace(input, access(event)),
      [invokeChannels.inspectProjectWorkspace]: (event, input) =>
        options.projects.inspectProjectWorkspace(input, access(event))
    }

  return registerIpcHandlers(handlers)
}
