import type { ProjectFileAssetKind } from '@shared/project-files'
import { mediaExtensionsForCategories } from '@shared/mediaFileName'

const PROJECT_DOCUMENT_ACCEPT = ['.md', '.markdown', '.txt'] as const
const PROJECT_MEDIA_KINDS = ['image', 'audio', 'video'] as const

/** 每次选择都按本次请求从同一份媒体后缀规则生成 accept；普通导入仍含文档。 */
export function projectFileAcceptFor(mediaKinds?: readonly ProjectFileAssetKind[]): string {
  const requested = mediaKinds && mediaKinds.length > 0 ? mediaKinds : PROJECT_MEDIA_KINDS
  const media = mediaExtensionsForCategories(requested).map((extension) => `.${extension}`)
  const accepted =
    mediaKinds && mediaKinds.length > 0 ? media : [...PROJECT_DOCUMENT_ACCEPT, ...media]
  return accepted.join(',')
}

export interface ProjectPickers {
  pickDirectory(): Promise<string | null>
  pickProjectFiles(mediaKinds?: readonly ProjectFileAssetKind[]): Promise<readonly File[] | null>
}

export function createProjectPickers(): ProjectPickers {
  const picker = document.createElement('input')
  picker.type = 'file'
  picker.multiple = true
  picker.hidden = true
  picker.setAttribute('webkitdirectory', '')
  picker.setAttribute('directory', '')
  picker.setAttribute('data-testid', 'directory-picker')
  document.body.append(picker)
  const filePicker = document.createElement('input')
  filePicker.type = 'file'
  filePicker.multiple = true
  filePicker.hidden = true
  filePicker.accept = projectFileAcceptFor()
  filePicker.setAttribute('data-testid', 'project-file-picker')
  document.body.append(filePicker)

  function pickDirectory(): Promise<string | null> {
    return new Promise((resolve) => {
      const finish = (name: string | null): void => {
        picker.removeEventListener('change', onChange)
        picker.removeEventListener('cancel', onCancel)
        picker.value = ''
        resolve(name)
      }
      const onChange = (): void => {
        const file = picker.files?.[0]
        const relative = file?.webkitRelativePath || file?.name || ''
        finish(relative.split(/[/\\]/)[0] || file?.name || null)
      }
      const onCancel = (): void => finish(null)
      picker.addEventListener('change', onChange)
      picker.addEventListener('cancel', onCancel)
      picker.click()
    })
  }

  function pickProjectFiles(
    mediaKinds?: readonly ProjectFileAssetKind[]
  ): Promise<readonly File[] | null> {
    filePicker.accept = projectFileAcceptFor(mediaKinds)
    const { promise, resolve } = Promise.withResolvers<readonly File[] | null>()
    const finish = (files: readonly File[] | null): void => {
      filePicker.removeEventListener('change', onChange)
      filePicker.removeEventListener('cancel', onCancel)
      filePicker.value = ''
      filePicker.accept = projectFileAcceptFor()
      resolve(files)
    }
    const onChange = (): void => {
      const files = filePicker.files ? [...filePicker.files] : []
      finish(files.length > 0 ? files : null)
    }
    const onCancel = (): void => finish(null)
    filePicker.addEventListener('change', onChange)
    filePicker.addEventListener('cancel', onCancel)
    filePicker.click()
    return promise
  }

  return { pickDirectory, pickProjectFiles }
}
