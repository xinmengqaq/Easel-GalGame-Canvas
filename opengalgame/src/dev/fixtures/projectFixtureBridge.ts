import type { AjaxResult } from '@shared/result'
import type { DesktopBridge } from '@client/DesktopBridge'
import type {
  ProjectListEntry,
  ProjectOperationOutcome,
  ProjectProgress,
  ProjectSaveLocation
} from '@shared/projects'

import { createProjectPickers } from './domPickers'
import { createProjectFixtureStore, readFixtureMode } from './projectFixtures'
import { fixturePathForDroppedFile } from './workbenchCatalogFixture'

export type FixtureProjectMethods = Pick<
  DesktopBridge,
  | 'chooseSaveLocation'
  | 'clearSaveLocation'
  | 'createProject'
  | 'importProject'
  | 'listProjects'
  | 'openProject'
  | 'renameProject'
  | 'ensureProjectWorkspace'
  | 'inspectProjectWorkspace'
  | 'unregisterProject'
  | 'chooseProjectFiles'
  | 'pathForDroppedFile'
  | 'onProjectProgress'
>

export function createFixtureProjectBridge(search: URLSearchParams): FixtureProjectMethods {
  const listeners = new Set<(progress: ProjectProgress) => void>()
  const workspaceMode = search.get('workspace')
  const homeFailure = search.get('homeFailure')
  let workspaceNotReady =
    workspaceMode === 'not-ready' ||
    workspaceMode === 'rebuilding' ||
    workspaceMode === 'rebuild-fail'
  let pendingCreate: string | null = null
  let createdCount = 0
  let importedCount = 0
  const entries = createProjectFixtureStore()
  const { pickDirectory, pickProjectFiles } = createProjectPickers()

  function emit(progress: ProjectProgress): void {
    listeners.forEach((listener) => listener(progress))
  }

  async function runProject(
    operationId: string,
    kind: 'created' | 'imported',
    mapResult: (folder: string) => AjaxResult<ProjectOperationOutcome>,
    presetFolder?: string | null
  ): Promise<AjaxResult<ProjectOperationOutcome>> {
    emit({ operationId, stage: 'selecting' })
    const folder = presetFolder ?? (await pickDirectory())
    if (!folder) return { code: 2000, msg: '已取消', data: { status: 'cancelled' } }
    emit({ operationId, stage: 'inspecting' })
    emit({ operationId, stage: kind === 'created' ? 'initializing' : 'registering' })
    const result = mapResult(folder)
    if (result.code === 2000 && result.data?.status === 'completed') {
      emit({
        operationId,
        stage: 'completed',
        projectId: result.data.projectId,
        event: kind
      })
    }
    return result
  }

  return {
    chooseSaveLocation: async (): Promise<AjaxResult<ProjectSaveLocation | null>> => {
      const folder = await pickDirectory()
      if (!folder) return { code: 2000, msg: '已取消选择', data: null }
      pendingCreate = folder
      return { code: 2000, msg: '已选择保存位置', data: { directory: folder } }
    },
    clearSaveLocation: (): Promise<AjaxResult<null>> => {
      pendingCreate = null
      return Promise.resolve({ code: 2000, msg: '操作成功', data: null })
    },
    createProject: (request) => {
      if (!request.name.trim()) {
        return Promise.resolve({ code: 1101, msg: '项目名称不能为空' })
      }
      const chosen = pendingCreate
      return runProject(
        request.operationId,
        'created',
        (folder) => {
          if (/fail|disk-full/i.test(folder)) {
            return { code: 1302, msg: '创建未完成：磁盘空间不足' }
          }
          const projectId = `browser-create-${++createdCount}`
          entries.set(projectId, {
            status: 'available',
            id: projectId,
            name: request.name.trim(),
            synopsis: request.synopsis ?? ''
          })
          if (homeFailure === 'create-with-id' || homeFailure === 'create-without-id') {
            if (homeFailure === 'create-without-id')
              return { code: 1309, msg: 'D:/secret/.git 损坏，锁文件无法读取' }
            return {
              code: 1309,
              msg: 'D:/secret/.git 损坏，锁文件无法读取',
              data: { status: 'completed', projectId, name: request.name.trim() }
            }
          }
          return {
            code: 2000,
            msg: '已创建',
            data: { status: 'completed', projectId, name: request.name.trim() }
          }
        },
        chosen
      ).then((result) => {
        if (result.code === 2000 && result.data?.status === 'completed') pendingCreate = null
        return result
      })
    },
    importProject: (request) =>
      runProject(request.operationId, 'imported', (folder) => {
        if (/fail|disk-full/i.test(folder)) {
          return { code: 1302, msg: '导入未完成：磁盘空间不足' }
        }
        const projectId = `browser-import-${++importedCount}`
        entries.set(projectId, { status: 'available', id: projectId, name: folder, synopsis: '' })
        if (homeFailure === 'import')
          return { code: 1309, msg: 'D:/secret/.git 损坏，锁文件无法读取' }
        return {
          code: 2000,
          msg: '已导入',
          data: { status: 'completed', projectId, name: folder }
        }
      }),
    listProjects: (request) => {
      if (readFixtureMode() === 'fail') {
        return Promise.resolve({ code: 5102, msg: '项目列表加载失败，请重试' })
      }
      const page = [...entries.values()].slice(request.offset, request.offset + request.limit)
      return Promise.resolve({
        code: 2000,
        msg: '项目列表读取成功',
        data: {
          entries: page,
          total: entries.size,
          offset: request.offset,
          limit: request.limit
        }
      })
    },
    openProject: (request) => {
      const entry = entries.get(request.id)
      if (!entry || entry.status !== 'available') {
        return Promise.resolve({
          code: entry ? entry.code : 1209,
          msg: entry ? entry.msg : '该项目未在本机列表中'
        })
      }
      return Promise.resolve({
        code: 2000,
        msg: '项目已打开',
        data: { id: entry.id, name: entry.name, synopsis: entry.synopsis }
      })
    },
    renameProject: (request) => {
      const name = request.name.trim()
      if (!name) return Promise.resolve({ code: 1101, msg: '项目名称不能为空' })
      const entry = entries.get(request.id)
      if (!entry || entry.status !== 'available') {
        return Promise.resolve({
          code: entry ? entry.code : 1209,
          msg: entry ? entry.msg : '该项目未在本机列表中'
        })
      }
      const updated: ProjectListEntry = { ...entry, name, synopsis: request.synopsis ?? '' }
      entries.set(request.id, updated)
      return Promise.resolve({
        code: 2000,
        msg: '项目已重命名',
        data: { id: updated.id, name: updated.name, synopsis: updated.synopsis }
      })
    },
    ensureProjectWorkspace: (request) => {
      if (workspaceNotReady) {
        const hold = workspaceMode === 'rebuilding' || workspaceMode === 'rebuild-fail'
        if (hold) {
          const { promise, resolve } =
            Promise.withResolvers<
              AjaxResult<{ projectId: string; sceneId: string; canvasId: string }>
            >()
          window.setTimeout(
            () =>
              resolve({
                code: 1309,
                msg: 'D:/secret/.git 损坏，锁文件无法读取'
              }),
            800
          )
          return promise
        }
        workspaceNotReady = false
      }
      const entry = entries.get(request.projectId)
      if (!entry || entry.status !== 'available') {
        return Promise.resolve({
          code: entry ? entry.code : 1209,
          msg: entry ? entry.msg : '该项目未在本机列表中'
        })
      }
      return Promise.resolve({
        code: 2000,
        msg: '工程工作区已核对',
        data: { projectId: request.projectId, sceneId: 'scene-1', canvasId: 'canvas-1' }
      })
    },
    inspectProjectWorkspace: (request) => {
      const entry = entries.get(request.projectId)
      if (!entry || entry.status !== 'available') {
        return Promise.resolve({
          code: entry ? entry.code : 1209,
          msg: entry ? entry.msg : '该项目未在本机列表中'
        })
      }
      return Promise.resolve({
        code: 2000,
        msg: '工程工作区已检查',
        data: workspaceNotReady
          ? { ready: false, sceneId: 'scene-1', canvasId: 'canvas-1' }
          : { ready: true, sceneId: 'scene-1', canvasId: 'canvas-1' }
      })
    },
    unregisterProject: (request) => {
      if (!entries.delete(request.id)) {
        return Promise.resolve({ code: 1209, msg: '该项目未在本机列表中' })
      }
      return Promise.resolve({ code: 2000, msg: '已从列表移出', data: { id: request.id } })
    },
    chooseProjectFiles: async (request) => {
      const files = await pickProjectFiles(request?.mediaKinds)
      if (!files) {
        return { code: 2000, msg: '已取消选择', data: null }
      }
      return { code: 2000, msg: '已选择文件', data: files.map((file) => file.name) }
    },
    pathForDroppedFile: async (file) => fixturePathForDroppedFile(file),
    onProjectProgress: (listener) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    }
  }
}
