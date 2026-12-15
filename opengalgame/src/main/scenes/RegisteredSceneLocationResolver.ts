import { readdir } from 'node:fs/promises'
import { isAbsolute } from 'node:path'

import type { SceneSourceLocation } from '@main/scenes/SceneSourceLocation'
import type { SceneLocationQuery, SceneLocationResolver } from '@main/scenes/SceneLocationResolver'
import type { ProjectListQueryGateway } from '@main/projects/ports/ProjectListQueryGateway'
import type { ProjectStorageGateway } from '@main/projects/ports/ProjectStorageGateway'
import { AppException } from '@common/errors/AppException'
import { ErrorCodes } from '@common/errors/ErrorCodes'
import { Project } from '@main/projects/Project'
import { resolveContained } from '@infrastructure/git/containedPath'
import { encodeStorageKey } from '@main/project-files/projectFileStorage'
import { CANVAS_DIRECTORY } from '@infrastructure/scene-canvas/sceneCanvasPaths'
import { WEBGAL_COMPATIBILITY_PROFILE } from '@main/webgal/compatibility/WebgalCompatibilityProfile'

export class RegisteredSceneLocationResolver implements SceneLocationResolver {
  constructor(
    private readonly projects: ProjectListQueryGateway,
    private readonly storage: ProjectStorageGateway
  ) {}

  async resolveRegisteredScene(scene: SceneLocationQuery): Promise<SceneSourceLocation> {
    if (scene.projectId.trim() === '' || scene.sceneId.trim() === '') {
      throw new AppException({ code: ErrorCodes.invalidRequest, msg: '当前工程场景未登记' })
    }
    const registration = await this.projects.findRegistration(scene.projectId)
    if (!registration) {
      throw new AppException({ code: ErrorCodes.invalidRequest, msg: '当前工程场景未登记' })
    }
    const inspection = await this.storage.inspect({
      directory: registration.directory
    })
    const project = Project.restoreRegisteredProject({
      workspace: inspection,
      identity: { id: registration.id }
    })
    if (project.id !== scene.projectId || !isAbsolute(registration.directory)) {
      throw new AppException({ code: ErrorCodes.forbidden, msg: '当前工程场景未登记' })
    }
    const canvasDirectory = await resolveContained(
      registration.directory,
      `${CANVAS_DIRECTORY}/${encodeStorageKey(scene.sceneId)}`
    )
    let names: string[]
    try {
      names = await readdir(canvasDirectory)
    } catch (error) {
      throw new AppException({
        code: ErrorCodes.invalidRequest,
        msg: '当前工程场景未登记',
        cause: error
      })
    }
    if (!names.some((name) => name.endsWith('.json'))) {
      throw new AppException({ code: ErrorCodes.invalidRequest, msg: '当前工程场景未登记' })
    }
    const entry = WEBGAL_COMPATIBILITY_PROFILE.entryScript
    await resolveContained(registration.directory, entry)
    const separator = entry.lastIndexOf('/')
    return {
      projectId: scene.projectId,
      sceneId: scene.sceneId,
      projectRoot: registration.directory,
      sceneDirectory: entry.slice(0, separator),
      entryFile: entry.slice(separator + 1)
    }
  }
}
