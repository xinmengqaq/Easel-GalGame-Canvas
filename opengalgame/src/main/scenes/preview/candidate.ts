import type { CandidatePreviewSession } from '@main/scenes/CandidatePreviewSession'
import type { SceneParseDiagnostic, ParsedScene } from '@main/scenes/ParsedScene'
import type { SceneReferenceFact } from '@main/scenes/SceneReferenceFact'
import type { SceneSourceSnapshot } from '@main/scenes/SceneSourceSnapshot'
import type { CandidatePreviewSessionGateway } from '@main/scenes/CandidatePreviewSessionGateway'
import type { CandidatePreviewSessionLookup } from '@main/scenes/CandidatePreviewSessionLookup'
import type { SceneAssetReferenceGateway } from '@main/scenes/SceneAssetReferenceGateway'
import type { SceneScriptParserGateway } from '@main/scenes/SceneScriptParserGateway'
import type { SceneSourceReaderGateway } from '@main/scenes/SceneSourceReaderGateway'
import type {
  CandidatePreviewIssue,
  CandidatePreview,
  ReadCandidatePreview
} from '@shared/scene-preview'
import { AppException } from '@common/errors/AppException'
import { ErrorCodes } from '@common/errors/ErrorCodes'
import {
  installedPackageVersion,
  WEBGAL_COMPATIBILITY_PROFILE
} from '@main/webgal/compatibility/WebgalCompatibilityProfile'

import {
  ScenePreviewErrorCodes,
  scenePreviewErrorMessages,
  type ScenePreviewErrorCode
} from './errors'

export type SceneCompatibilityFacts = {
  readonly parserVersion: string
  readonly engineVersion: string
}

export interface SceneCompatibilityGateway {
  readSceneCompatibility(): Promise<SceneCompatibilityFacts>
}

export type CandidatePreviewReadContext = {
  readonly session: CandidatePreviewSession
  readonly snapshot: SceneSourceSnapshot
  readonly parsed: ParsedScene
  readonly references: readonly SceneReferenceFact[]
  readonly issues: readonly CandidatePreviewIssue[]
  readonly compatibility: SceneCompatibilityFacts
}

export type CandidatePreviewDependencies = {
  readonly sessions: CandidatePreviewSessionGateway
  readonly sources: SceneSourceReaderGateway
  readonly parser: SceneScriptParserGateway
  readonly references: SceneAssetReferenceGateway
  readonly compatibility: SceneCompatibilityGateway
}

export function createCandidatePreviewReader(
  deps: CandidatePreviewDependencies
): (request: ReadCandidatePreview) => Promise<CandidatePreview> {
  return (request) => readCandidatePreview(deps, request)
}

export async function readCandidatePreview(
  deps: CandidatePreviewDependencies,
  request: ReadCandidatePreview
): Promise<CandidatePreview> {
  const first = await resolve(deps, request)
  const context = await readResolved(deps, first, request, true)
  const final = await resolve(deps, request)
  if (!sameCandidate(first, final))
    throw candidateSessionRejection({ status: 'rejected', reason: 'mismatch' })
  return toCandidatePreview({ ...context, session: final })
}

async function readResolved(
  deps: CandidatePreviewDependencies,
  session: CandidatePreviewSession,
  request: ReadCandidatePreview,
  allowRetry: boolean
): Promise<CandidatePreviewReadContext> {
  try {
    return await readOnce(deps, session)
  } catch (error) {
    if (!allowRetry || !isCandidateSourceUnavailable(error)) throw candidateSourceFailure(error)
    const resolved = await resolve(deps, request)
    if (!sameCandidate(session, resolved)) {
      throw candidateSessionRejection({ status: 'rejected', reason: 'mismatch' })
    }
    try {
      return await readOnce(deps, resolved)
    } catch (retryError) {
      throw candidateSourceFailure(retryError)
    }
  }
}

async function readOnce(
  deps: CandidatePreviewDependencies,
  session: CandidatePreviewSession
): Promise<CandidatePreviewReadContext> {
  const snapshot = await deps.sources.readSceneSource({
    projectRoot: session.projectRoot,
    entryFile: session.entryFile,
    metadataFiles: session.metadataFiles
  })
  const parsed = deps.parser.parseSceneScript(snapshot, session.entryFile)
  const references = await deps.references.checkSceneAssetReferences(snapshot, parsed)
  let compatibility: CandidatePreviewReadContext['compatibility']
  try {
    compatibility = await deps.compatibility.readSceneCompatibility()
  } catch (error) {
    throw candidateCompatibilityFailure(error)
  }
  return {
    session,
    snapshot,
    parsed,
    references,
    issues: toCandidatePreviewIssues(parsed.diagnostics, references),
    compatibility
  }
}

async function resolve(
  deps: CandidatePreviewDependencies,
  request: ReadCandidatePreview
): Promise<CandidatePreviewSession> {
  const resolution = await deps.sessions.resolveCandidatePreviewSession(request)
  if (resolution.status === 'rejected') throw candidateSessionRejection(resolution)
  return resolution.session
}

function sameCandidate(left: CandidatePreviewSession, right: CandidatePreviewSession): boolean {
  return (
    left.previewSessionId === right.previewSessionId &&
    left.projectId === right.projectId &&
    left.sceneId === right.sceneId &&
    left.candidateSnapshotId === right.candidateSnapshotId &&
    left.projectRoot === right.projectRoot &&
    left.entryFile === right.entryFile
  )
}

export class LocalCandidatePreviewSessionGateway implements CandidatePreviewSessionGateway {
  constructor(
    private readonly lookup: CandidatePreviewSessionLookup,
    private readonly now: () => number = Date.now
  ) {}

  async resolveCandidatePreviewSession(
    request: ReadCandidatePreview
  ): Promise<
    Awaited<ReturnType<CandidatePreviewSessionGateway['resolveCandidatePreviewSession']>>
  > {
    let record
    try {
      record = this.lookup.findCandidatePreviewSession(request.previewSessionId)
    } catch (error) {
      throw new AppException({
        code: ErrorCodes.internalError,
        msg: '候选预览会话暂时无法读取',
        cause: error
      })
    }
    if (!record) return { status: 'rejected', reason: 'missing' }
    if (record.projectId !== request.projectId || record.sceneId !== request.sceneId) {
      return { status: 'rejected', reason: 'mismatch' }
    }
    if (record.state === 'expired' || Date.parse(record.expiresAt) <= this.now()) {
      return { status: 'rejected', reason: 'expired' }
    }
    if (
      record.projectRoot.trim() === '' ||
      record.entryFile.trim() === '' ||
      record.candidateSnapshotId.trim() === ''
    ) {
      throw new AppException({ code: ErrorCodes.internalError, msg: '候选预览会话暂时无法读取' })
    }
    return {
      status: 'resolved',
      session: {
        previewSessionId: record.previewSessionId,
        projectId: record.projectId,
        sceneId: record.sceneId,
        sceneName: record.sceneName,
        candidateSnapshotId: record.candidateSnapshotId,
        projectRoot: record.projectRoot,
        entryFile: record.entryFile,
        metadataFiles: record.metadataFiles,
        expiresAt: record.expiresAt
      }
    }
  }
}

export class InstalledSceneCompatibilityGateway implements SceneCompatibilityGateway {
  async readSceneCompatibility(): Promise<SceneCompatibilityFacts> {
    try {
      return {
        parserVersion: installedPackageVersion(WEBGAL_COMPATIBILITY_PROFILE.parserPackage),
        engineVersion: installedPackageVersion(WEBGAL_COMPATIBILITY_PROFILE.enginePackage)
      }
    } catch (error) {
      throw new AppException({
        code: ScenePreviewErrorCodes.candidateCompatibilityUnavailable,
        msg: scenePreviewErrorMessages[ScenePreviewErrorCodes.candidateCompatibilityUnavailable],
        cause: error
      })
    }
  }
}

const rejectionCodes = {
  missing: ScenePreviewErrorCodes.candidateSessionMissing,
  expired: ScenePreviewErrorCodes.candidateSessionExpired,
  mismatch: ScenePreviewErrorCodes.candidateSessionMismatch
} as const

function candidateSessionRejection(resolution: {
  readonly status: 'rejected'
  readonly reason: 'missing' | 'expired' | 'mismatch'
}): AppException {
  return candidateFailure(rejectionCodes[resolution.reason])
}

function candidateSourceFailure(error: unknown): AppException {
  if (!(error instanceof AppException))
    return candidateFailure(ScenePreviewErrorCodes.candidateSourceUnavailable)
  if (error.code === ErrorCodes.forbidden) {
    return candidateFailure(ScenePreviewErrorCodes.candidateSourceForbidden, error)
  }
  if (error.code === ErrorCodes.operationConflict) {
    return candidateFailure(ScenePreviewErrorCodes.candidateSourceChanged, error)
  }
  return candidateFailure(ScenePreviewErrorCodes.candidateSourceUnavailable, error)
}

function candidateCompatibilityFailure(cause: unknown): AppException {
  return candidateFailure(ScenePreviewErrorCodes.candidateCompatibilityUnavailable, cause)
}

function isCandidateSourceUnavailable(error: unknown): boolean {
  return error instanceof AppException && error.code === ErrorCodes.internalError
}

function candidateFailure(code: ScenePreviewErrorCode, cause?: unknown): AppException {
  return new AppException({ code, msg: scenePreviewErrorMessages[code], cause })
}

const diagnosticMessages: Record<SceneParseDiagnostic['kind'], string> = {
  'unknown-command': '有一条语句当前不能识别',
  'unsupported-command': '有一条语句当前不能播放',
  'invalid-argument': '有一条语句使用了当前不支持的参数',
  'unsupported-dialogue': '生成对白必须使用显式 say，旁白必须使用 -clear'
}

const referenceMessages: Partial<Record<SceneReferenceFact['status'], string>> = {
  missing: '缺少素材',
  external: '素材引用超出当前候选',
  'invalid-path': '素材引用无效'
}

function toCandidatePreviewIssues(
  diagnostics: readonly SceneParseDiagnostic[],
  references: readonly SceneReferenceFact[]
): readonly CandidatePreviewIssue[] {
  return [
    ...diagnostics.map((diagnostic) => ({ message: diagnosticMessages[diagnostic.kind] })),
    ...references.flatMap((reference) => {
      const message = referenceMessages[reference.status]
      if (!message) return []
      const assetName = assetDisplayName(reference.runtimeReference)
      return [assetName === undefined ? { message } : { message, assetName }]
    })
  ]
}

function toCandidatePreview(context: CandidatePreviewReadContext): CandidatePreview {
  return {
    projectId: context.session.projectId,
    sceneId: context.session.sceneId,
    sceneName: context.session.sceneName,
    readOnly: true,
    candidate: {
      previewSessionId: context.session.previewSessionId,
      candidateSnapshotId: context.session.candidateSnapshotId,
      expiresAt: context.session.expiresAt
    },
    contentBasis: {
      digest: context.snapshot.digest,
      parserVersion: context.compatibility.parserVersion,
      engineVersion: context.compatibility.engineVersion
    },
    issues: context.issues
  }
}

function assetDisplayName(reference: string): string | undefined {
  const normalized = reference.replaceAll('\\', '/')
  if (
    normalized.trim() === '' ||
    normalized.includes('/') ||
    normalized.includes('..') ||
    /^[a-z]+:/iu.test(normalized)
  ) {
    return undefined
  }
  return normalized
}
