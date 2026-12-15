import type { AjaxResult } from '@shared/result'
import { ErrorCodes } from '@common/errors/ErrorCodes'
import type { ProjectMedia, ReadProjectMedia } from '@shared/project-files'

export function devBackendUnavailable(): AjaxResult<never> {
  return { code: ErrorCodes.communicationFailed, msg: '开发文件后端不可用' }
}

export function usesRealProjectFiles(search: URLSearchParams): boolean {
  if (import.meta.env.VITE_OPENGALGAME_BROWSER_FILES !== 'real') return false
  const projects = search.get('projects')
  if (projects === 'empty' || projects === 'fail') return false
  const workbench = search.get('workbench')
  return workbench !== 'empty' && workbench !== 'fail' && workbench !== 'damaged'
}

export function callDev<T>(method: string, input: unknown): Promise<AjaxResult<T>> {
  return fetch('/__opengalgame/dev/call', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ method, input })
  })
    .then(async (response) => {
      if (!response.ok) return devBackendUnavailable()
      return (await response.json()) as AjaxResult<T>
    })
    .catch(() => devBackendUnavailable())
}

export function readDevMedia(request: ReadProjectMedia): Promise<AjaxResult<ProjectMedia>> {
  const params = new URLSearchParams({ projectId: request.projectId, sourceId: request.sourceId })
  return fetch(`/__opengalgame/dev/media?${params}`)
    .then(async (response) => {
      if (response.status === 403 || response.status === 405) return devBackendUnavailable()
      const contentType = response.headers.get('content-type') ?? ''
      if (contentType.startsWith('application/json')) {
        return (await response.json()) as AjaxResult<ProjectMedia>
      }
      if (!response.ok) return devBackendUnavailable()
      const bytes = new Uint8Array(await response.arrayBuffer())
      const encodedName = response.headers.get('x-file-name') ?? ''
      let fileName = 'media'
      try {
        fileName = encodedName ? decodeURIComponent(encodedName) : fileName
      } catch {
        fileName = 'media'
      }
      const contentKind = response.headers.get('x-content-kind')
      if (contentKind !== 'image' && contentKind !== 'audio' && contentKind !== 'video') {
        return devBackendUnavailable()
      }
      const media: ProjectMedia = {
        sourceId: request.sourceId,
        contentKind,
        fileName,
        mediaType: contentType,
        bytes
      }
      return { code: ErrorCodes.success, msg: '媒体读取完成', data: media }
    })
    .catch(() => devBackendUnavailable())
}

export function stageDevFile(file: File): Promise<AjaxResult<string>> {
  return fetch('/__opengalgame/dev/stage', {
    method: 'POST',
    headers: {
      'content-type': 'application/octet-stream',
      'x-file-name': encodeURIComponent(file.name)
    },
    body: file
  })
    .then(async (response) => {
      if (!response.ok) return devBackendUnavailable()
      return (await response.json()) as AjaxResult<string>
    })
    .catch(() => devBackendUnavailable())
}
