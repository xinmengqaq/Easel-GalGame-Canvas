import type { ManageProjectVersioning } from '@main/project-versioning/ManageProjectVersioning'
import type { CandidatePreviewSessionLookup } from '@main/scenes/CandidatePreviewSessionLookup'
import {
  LocalCandidatePreviewSessionGateway,
  InstalledSceneCompatibilityGateway,
  createCandidatePreviewReader
} from '@main/scenes/preview/candidate'
import { LocalSceneAssetReferenceReader } from '@infrastructure/scenes/LocalSceneAssetReferenceReader'
import { WebgalSceneScriptParser } from '@infrastructure/scenes/WebgalSceneScriptParser'
import { LocalSceneSourceReader } from '@infrastructure/scenes/LocalSceneSourceReader'
import { RegisteredSceneLocationResolver } from '@main/scenes/RegisteredSceneLocationResolver'
import { LocalProjectListQueryGateway } from '@main/projects/adapters/LocalProjectListQueryGateway'
import { LocalProjectStorageGateway } from '@main/projects/adapters/LocalProjectStorageGateway'
import { LocalSceneDialogueRevisionGateway } from '@main/scenes/preview/revision'
import {
  LocalScenePreviewSourceGateway,
  LocalScenePreviewArtifactGateway
} from '@main/scenes/preview/source'
import type { PreviewRuntimeGateway } from '@main/scenes/preview/runtime/protocol'
import {
  createScenePreviewApplication,
  type ScenePreviewApplication
} from '@main/scenes/preview/application'
import { HostPreviewRuntimeGateway } from '@main/scenes/preview/runtime/gateway'
import { WebgalPreviewControlBridge } from '@main/webgal/preview/WebgalPreviewControlBridge'
import type { WebgalRuntimeHost } from '@main/webgal/runtime/WebgalRuntimeHost'
import { randomUUID } from 'node:crypto'

export type ScenePreviewBootstrapOptions = {
  readonly userDirectory: string
  readonly versioning: ManageProjectVersioning
  readonly sessionLookup: CandidatePreviewSessionLookup
  readonly now?: () => number
}

export type ScenePreviewDataServices = {
  readonly candidatePreview: ReturnType<typeof createCandidatePreviewReader>
  readonly currentScene: {
    readonly artifacts: LocalScenePreviewArtifactGateway
    readonly sources: LocalScenePreviewSourceGateway
    readonly revisions: LocalSceneDialogueRevisionGateway
  }
}

export type ScenePreviewRuntimeOptions = ScenePreviewBootstrapOptions & {
  readonly host: WebgalRuntimeHost
  readonly bridge?: WebgalPreviewControlBridge
  readonly nextId?: () => string
}

export type ScenePreviewServices = ScenePreviewDataServices & {
  readonly currentScenePreview: ScenePreviewApplication
  readonly runtime: PreviewRuntimeGateway
  readonly bridge: WebgalPreviewControlBridge
}

export function createScenePreviewData(
  options: ScenePreviewBootstrapOptions
): ScenePreviewDataServices {
  const locations = new RegisteredSceneLocationResolver(
    new LocalProjectListQueryGateway(options.userDirectory),
    new LocalProjectStorageGateway()
  )
  const sources = new LocalSceneSourceReader()
  const parser = new WebgalSceneScriptParser()
  const references = new LocalSceneAssetReferenceReader()
  const previewSources = new LocalScenePreviewSourceGateway(locations, sources, parser, references)
  return {
    candidatePreview: createCandidatePreviewReader({
      sessions: new LocalCandidatePreviewSessionGateway(options.sessionLookup, options.now),
      sources: new LocalSceneSourceReader(),
      parser: new WebgalSceneScriptParser(),
      references: new LocalSceneAssetReferenceReader(),
      compatibility: new InstalledSceneCompatibilityGateway()
    }),
    currentScene: {
      artifacts: new LocalScenePreviewArtifactGateway(locations, sources, parser),
      sources: previewSources,
      revisions: new LocalSceneDialogueRevisionGateway()
    }
  }
}

export function createScenePreview(options: ScenePreviewRuntimeOptions): ScenePreviewServices {
  const data = createScenePreviewData(options)
  const bridge = options.bridge ?? new WebgalPreviewControlBridge(options.host)
  const runtime = new HostPreviewRuntimeGateway({
    host: options.host,
    bridge
  })
  return {
    ...data,
    runtime,
    bridge,
    currentScenePreview: createScenePreviewApplication({
      ...data.currentScene,
      userDirectory: options.userDirectory,
      versioning: options.versioning,
      runtime,
      nextId: options.nextId ?? randomUUID
    })
  }
}
