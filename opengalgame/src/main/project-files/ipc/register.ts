import type { BrowserWindow, IpcMainInvokeEvent } from 'electron'
import { registerIpcHandlers, createIpcRequestAccess } from '@main/ipc'
import { desktopBridgeChannels } from '@shared/channels'

import type { ProjectFilesHandlers } from './handlers'

const { invoke: invokeChannels } = desktopBridgeChannels

export function registerProjectFilesIpc(options: {
  projectFiles: ProjectFilesHandlers
  getWindow: () => BrowserWindow | null
  rendererUrl: string
}): () => void {
  const access = createIpcRequestAccess(options)
  const handlers: Record<string, (event: IpcMainInvokeEvent, input: unknown) => Promise<unknown>> =
    {
      [invokeChannels.inspectProjectFiles]: (event, input) =>
        options.projectFiles.inspectProjectFiles(input, access(event)),
      [invokeChannels.listProjectInputSources]: (event, input) =>
        options.projectFiles.listProjectInputSources(input, access(event)),
      [invokeChannels.readProjectInputSources]: (event, input) =>
        options.projectFiles.readProjectInputSources(input, access(event)),
      [invokeChannels.readProjectMedia]: (event, input) =>
        options.projectFiles.readProjectMedia(input, access(event)),
      [invokeChannels.chooseProjectFiles]: (event, input) =>
        options.projectFiles.chooseProjectFiles(input, access(event)),
      [invokeChannels.importProjectFiles]: (event, input) =>
        options.projectFiles.importProjectFiles(input, access(event)),
      [invokeChannels.openProjectFile]: (event, input) =>
        options.projectFiles.openProjectFile(input, access(event)),
      [invokeChannels.renameProjectFile]: (event, input) =>
        options.projectFiles.renameProjectFile(input, access(event)),
      [invokeChannels.deleteProjectFile]: (event, input) =>
        options.projectFiles.deleteProjectFile(input, access(event)),
      [invokeChannels.createProjectTextFile]: (event, input) =>
        options.projectFiles.createProjectTextFile(input, access(event)),
      [invokeChannels.updateProjectTextFileBody]: (event, input) =>
        options.projectFiles.updateProjectTextFileBody(input, access(event)),
      [invokeChannels.createProjectFolder]: (event, input) =>
        options.projectFiles.createProjectFolder(input, access(event)),
      [invokeChannels.copyProjectFile]: (event, input) =>
        options.projectFiles.copyProjectFile(input, access(event)),
      [invokeChannels.moveProjectFile]: (event, input) =>
        options.projectFiles.moveProjectFile(input, access(event)),
      [invokeChannels.copyProjectFolder]: (event, input) =>
        options.projectFiles.copyProjectFolder(input, access(event)),
      [invokeChannels.renameProjectFolder]: (event, input) =>
        options.projectFiles.renameProjectFolder(input, access(event)),
      [invokeChannels.readProjectFolderDeletionPlan]: (event, input) =>
        options.projectFiles.readProjectFolderDeletionPlan(input, access(event)),
      [invokeChannels.deleteProjectFolder]: (event, input) =>
        options.projectFiles.deleteProjectFolder(input, access(event)),
      [invokeChannels.readProjectFileOperation]: (event, input) =>
        options.projectFiles.readProjectFileOperation(input, access(event)),
      [invokeChannels.recoverProjectFileOperations]: (event, input) =>
        options.projectFiles.recoverProjectFileOperations(input, access(event))
    }

  return registerIpcHandlers(handlers)
}
