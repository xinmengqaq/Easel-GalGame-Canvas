import type { SceneIdentity } from '@main/scenes/SceneIdentity'
import type { SceneParseDiagnostic, ParsedScene } from '@main/scenes/ParsedScene'
import type { SceneReferenceFact } from '@main/scenes/SceneReferenceFact'
import type { SceneSourceLocation } from '@main/scenes/SceneSourceLocation'
import type { SceneSourceSnapshot } from '@main/scenes/SceneSourceSnapshot'
import type { SceneAssetReferenceGateway } from '@main/scenes/SceneAssetReferenceGateway'
import type { SceneScriptParserGateway } from '@main/scenes/SceneScriptParserGateway'
import type { SceneSourceReaderGateway } from '@main/scenes/SceneSourceReaderGateway'
import type { SceneLocationResolver } from '@main/scenes/SceneLocationResolver'
import type {
  SceneContentBasis,
  ScenePreviewIssueCode,
  ScenePreviewIssue,
  ScenePreviewLockState
} from '@shared/scene-preview'
import { AppException } from '@common/errors/AppException'
import { ErrorCodes } from '@common/errors/ErrorCodes'
import { readSceneLock } from '@main/scenes/sceneLockReader'
import { sceneReadException } from '@main/scenes/sceneReadErrors'
import { isRealWorkspaceFile } from '@main/projects/projectWorkspaceFiles'
import {
  installedPackageVersion,
  WEBGAL_COMPATIBILITY_PROFILE
} from '@main/webgal/compatibility/WebgalCompatibilityProfile'

const SAFE_READ_FAILURE = '当前场景内容无法读取'

export type ScenePreviewDialogueFact = {
  readonly dialogueId: string
  readonly text: string
  readonly located: boolean
}

export type ScenePreviewSourceFact = {
  readonly location: SceneSourceLocation
  readonly snapshot: SceneSourceSnapshot
  readonly parsed: ParsedScene
  readonly references: readonly SceneReferenceFact[]
  readonly contentBasis: SceneContentBasis
  readonly lockState: ScenePreviewLockState
  readonly sceneName: string
  readonly dialogues: readonly ScenePreviewDialogueFact[]
  readonly issues: readonly ScenePreviewIssue[]
}

export interface ScenePreviewSourceGateway {
  readScenePreviewSource(scene: SceneIdentity): Promise<ScenePreviewSourceFact>
}

export type ScenePreviewArtifactReport =
  | { readonly status: 'available' }
  | { readonly status: 'missing' }
  | { readonly status: 'unreadable' }

export interface ScenePreviewArtifactGateway {
  readSceneArtifact(scene: SceneIdentity): Promise<ScenePreviewArtifactReport>
}

export class LocalScenePreviewSourceGateway implements ScenePreviewSourceGateway {
  constructor(
    private readonly locations: SceneLocationResolver,
    private readonly sources: SceneSourceReaderGateway,
    private readonly parser: SceneScriptParserGateway,
    private readonly references: SceneAssetReferenceGateway
  ) {}

  async readScenePreviewSource(scene: SceneIdentity): Promise<ScenePreviewSourceFact> {
    const location = await this.locate(scene)
    const relativePath = `${location.sceneDirectory}/${location.entryFile}`
    let snapshot
    try {
      snapshot = await this.sources.readSceneSource({
        projectRoot: location.projectRoot,
        entryFile: relativePath
      })
    } catch (error) {
      throw safeReadFailure(error)
    }
    if (snapshot.digest.trim() === '' || snapshot.entryFile.relativePath !== relativePath) {
      throw safeReadFailure()
    }
    const parsed = this.parser.parseSceneScript(snapshot, relativePath)
    if (
      parsed.contentDigest !== snapshot.digest ||
      parsed.sourceFile.relativePath !== relativePath
    ) {
      throw safeReadFailure()
    }
    const references = await this.references.checkSceneAssetReferences(snapshot, parsed)
    const lock = await readSceneLock(location)
    const lockState = previewLockState(lock)
    const issues = [
      ...(snapshot.missingMetadataFiles.includes('.opengalgame/scene-locks.json')
        ? [{ code: 'lockMetadataMissing' as const, message: '场景锁定事实缺失' }]
        : []),
      ...previewIssuesFromRead(parsed.diagnostics, references)
    ]
    return {
      location,
      snapshot,
      parsed,
      references,
      contentBasis: {
        digest: snapshot.digest,
        parserVersion: installedPackageVersion(WEBGAL_COMPATIBILITY_PROFILE.parserPackage),
        engineVersion: installedPackageVersion(WEBGAL_COMPATIBILITY_PROFILE.enginePackage)
      },
      lockState,
      sceneName: location.entryFile.replace(/\.txt$/u, ''),
      dialogues: parsed.sentences.flatMap((sentence) => {
        if (sentence.command !== 'say' || sentence.isLineBreakHolder) return []
        return [
          {
            dialogueId: String(sentence.sequence),
            text: sentence.rawContent,
            located: sentence.contentRange !== undefined
          }
        ]
      }),
      issues
    }
  }

  private async locate(scene: SceneIdentity): Promise<ScenePreviewSourceFact['location']> {
    try {
      return await this.locations.resolveRegisteredScene(scene)
    } catch (error) {
      if (error instanceof AppException && error.code === ErrorCodes.forbidden) {
        throw new AppException({ code: ErrorCodes.forbidden, msg: '当前场景不可用', cause: error })
      }
      throw new AppException({
        code: ErrorCodes.invalidRequest,
        msg: '当前场景不可用',
        cause: error
      })
    }
  }
}

export class LocalScenePreviewArtifactGateway implements ScenePreviewArtifactGateway {
  constructor(
    private readonly locations: SceneLocationResolver,
    private readonly sources: SceneSourceReaderGateway,
    private readonly parser: SceneScriptParserGateway
  ) {}

  async readSceneArtifact(scene: SceneIdentity): Promise<ScenePreviewArtifactReport> {
    let location
    try {
      location = await this.locations.resolveRegisteredScene(scene)
    } catch (error) {
      if (error instanceof AppException && error.code === ErrorCodes.invalidRequest)
        return { status: 'missing' }
      if (error instanceof AppException && error.code === ErrorCodes.forbidden)
        return { status: 'unreadable' }
      return { status: 'unreadable' }
    }
    const relativePath = `${location.sceneDirectory}/${location.entryFile}`
    let present: boolean
    try {
      present = await isRealWorkspaceFile(location.projectRoot, relativePath)
    } catch {
      return { status: 'unreadable' }
    }
    if (!present) return { status: 'missing' }
    try {
      const snapshot = await this.sources.readSceneSource({
        projectRoot: location.projectRoot,
        entryFile: relativePath,
        metadataFiles: []
      })
      if (snapshot.entryFile.size === 0 || snapshot.entryFile.text?.trim() === '')
        return { status: 'missing' }
      const parsed = this.parser.parseSceneScript(snapshot, relativePath)
      const previewable = parsed.sentences.some(
        (sentence) =>
          sentence.command === 'say' &&
          !sentence.isLineBreakHolder &&
          sentence.content.trim() !== ''
      )
      return previewable ? { status: 'available' } : { status: 'missing' }
    } catch (error) {
      if (error instanceof AppException && error.code === ErrorCodes.forbidden)
        return { status: 'unreadable' }
      return { status: 'unreadable' }
    }
  }
}

const diagnosticIssues: Record<
  SceneParseDiagnostic['kind'],
  { code: ScenePreviewIssueCode; message: string }
> = {
  'unknown-command': { code: 'unsupportedStatement', message: '有一条语句当前不能识别' },
  'unsupported-command': { code: 'unsupportedStatement', message: '有一条语句当前不能播放' },
  'invalid-argument': { code: 'unsupportedParameter', message: '有一条语句使用了当前不支持的参数' },
  'unsupported-dialogue': {
    code: 'unsupportedStatement',
    message: '生成对白必须使用显式 say，旁白必须使用 -clear'
  }
}

const referenceIssues: Partial<
  Record<SceneReferenceFact['status'], { code: ScenePreviewIssueCode; message: string }>
> = {
  missing: { code: 'missingAsset', message: '缺少素材' },
  'invalid-path': { code: 'invalidAssetReference', message: '素材引用无效' }
}

export function previewIssuesFromRead(
  diagnostics: readonly SceneParseDiagnostic[],
  references: readonly SceneReferenceFact[]
): readonly ScenePreviewIssue[] {
  return [
    ...diagnostics.map((diagnostic) => diagnosticIssues[diagnostic.kind]),
    ...references.flatMap((reference) => {
      const issue = referenceIssues[reference.status]
      return issue ? [issue] : []
    })
  ]
}

function previewLockState(lock: 'locked' | 'unlocked' | 'unknown'): ScenePreviewLockState {
  if (lock === 'unlocked') return 'editable'
  if (lock === 'locked') return 'locked'
  return 'unknown'
}

function safeReadFailure(cause?: unknown): AppException {
  return sceneReadException(
    cause instanceof AppException
      ? new AppException({ code: cause.code, msg: SAFE_READ_FAILURE, cause })
      : new AppException({ code: ErrorCodes.internalError, msg: SAFE_READ_FAILURE, cause })
  )
}
