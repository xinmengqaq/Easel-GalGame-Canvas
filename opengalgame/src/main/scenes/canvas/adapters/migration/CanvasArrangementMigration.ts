import { realpath } from 'node:fs/promises'
import { isAbsolute, join } from 'node:path'

import { enqueueWorkWrite } from '@main/git/workWriteBoundary'
import { digestBytes, digestVersionParts } from '@main/project-files/projectFileStorage'
import {
  decodeStrictUtf8,
  readStableProjectFile,
  StableFileReadError
} from '@main/storage/StableProjectFileReader'

import { arrangementPath } from '@infrastructure/scene-canvas/sceneCanvasPaths'
import { CANVAS_MIGRATION_TOOL_VERSION } from './canvasArrangementBackupManifest'
import {
  ensureBatch,
  writeBytesAtomically,
  writeReport,
  type SourceRead
} from './canvasArrangementMigrationBackup'
import {
  emptyOutcome,
  failedOutcome,
  migratedOutcome,
  outcomeForPlanFailure,
  TARGET_VERSION,
  type CanvasArrangementMigrationInput,
  type CanvasArrangementMigrationOutcome
} from './canvasArrangementMigrationOutcomes'
import { planCanvasArrangementMigration } from './canvasArrangementMigrationPlan'
import {
  projectIdentityMatches,
  recoverOwnWrite,
  verifyWritten
} from './canvasArrangementMigrationVerification'
import {
  isPathInside,
  realPathOfPossiblyMissing,
  resolveInsideRealRoot
} from './canvasMigrationPaths'

export type {
  CanvasArrangementMigrationInput,
  CanvasArrangementMigrationOutcome,
  CanvasMigrationFailureStage,
  CanvasMigrationSkipReason,
  CanvasMigrationTrigger
} from './canvasArrangementMigrationOutcomes'

const BATCH_DIGEST_LABEL = 'canvas-arrangement-migration-v1'

export class CanvasArrangementMigration {
  private readonly backupRoot: string
  private readonly now: () => Date

  constructor(options: { backupRoot: string; now?: () => Date }) {
    this.backupRoot = options.backupRoot
    this.now = options.now ?? (() => new Date())
  }

  async ensureCurrent(
    input: CanvasArrangementMigrationInput
  ): Promise<CanvasArrangementMigrationOutcome> {
    if (input.sceneId.trim() === '' || input.canvasId.trim() === '') {
      return emptyOutcome('skipped', 'invalid')
    }
    let relativePath: string
    try {
      relativePath = arrangementPath(input.sceneId, input.canvasId)
    } catch {
      return emptyOutcome('skipped', 'invalid')
    }
    try {
      return await enqueueWorkWrite(input.directory, () => this.migrate(input, relativePath))
    } catch (error) {
      return failedOutcome('resolve', error)
    }
  }

  private async migrate(
    input: CanvasArrangementMigrationInput,
    relativePath: string
  ): Promise<CanvasArrangementMigrationOutcome> {
    let projectDirectory: string
    try {
      projectDirectory = await realpath(input.directory)
    } catch (error) {
      return failedOutcome('resolve', error)
    }
    if (!isAbsolute(this.backupRoot)) return failedOutcome('backup')
    let backupRoot: string
    try {
      backupRoot = await realPathOfPossiblyMissing(this.backupRoot)
    } catch (error) {
      return failedOutcome('backup', error)
    }
    const source = await this.readSource(projectDirectory, relativePath)
    if ('status' in source) return source
    let value: unknown
    try {
      value = JSON.parse(decodeStrictUtf8(source.bytes))
    } catch {
      return emptyOutcome('skipped', 'damaged')
    }
    const plan = planCanvasArrangementMigration(
      value,
      { projectId: input.projectId, sceneId: input.sceneId, canvasId: input.canvasId },
      source.digest
    )
    if (!plan.ok) return outcomeForPlanFailure(plan)
    if (!(await projectIdentityMatches(projectDirectory, input.projectId))) {
      return emptyOutcome('skipped', 'identity', plan.sourceVersion)
    }
    if (isPathInside(projectDirectory, backupRoot) || isPathInside(backupRoot, projectDirectory)) {
      return failedOutcome('backup', undefined, plan.sourceVersion)
    }
    const batchId = digestVersionParts([
      BATCH_DIGEST_LABEL,
      projectDirectory,
      relativePath,
      source.digest
    ])
    const backupPath = `files/project-0/${relativePath}`
    let batchDir: string
    try {
      batchDir = await resolveInsideRealRoot(backupRoot, batchId)
    } catch (error) {
      return failedOutcome('backup', error, plan.sourceVersion)
    }
    const createdAt = this.now().toISOString()
    try {
      await ensureBatch({
        backupRoot,
        batchDir,
        batchId,
        backupPath,
        projectDirectory,
        originalPath: source.absolutePath,
        relativePath,
        source,
        createdAt
      })
    } catch (error) {
      return failedOutcome('backup', error)
    }
    const current = await this.readSource(projectDirectory, relativePath)
    if ('status' in current || current.digest !== source.digest) {
      return emptyOutcome('skipped', 'changed', plan.sourceVersion, batchId, batchDir)
    }
    const json = JSON.stringify(plan.document)
    const written = Buffer.from(json, 'utf8')
    const writtenDigest = digestBytes(written)
    try {
      await writeBytesAtomically(current.absolutePath, written)
    } catch (error) {
      return failedOutcome('write', error, plan.sourceVersion, batchId, batchDir)
    }
    const verificationError = await verifyWritten(current.absolutePath, plan, writtenDigest)
    if (verificationError !== null) {
      const recovered = await recoverOwnWrite(
        current.absolutePath,
        join(batchDir, ...backupPath.split('/')),
        writtenDigest,
        source.digest
      )
      return {
        ...failedOutcome('verify', verificationError, plan.sourceVersion, batchId, batchDir),
        recovered
      }
    }
    const reportPath = join(batchDir, 'report.json')
    try {
      await writeReport(reportPath, {
        formatVersion: 1,
        kind: 'canvas-arrangement-migration-report',
        batchId,
        toolVersion: CANVAS_MIGRATION_TOOL_VERSION,
        createdAt: this.now().toISOString(),
        trigger: input.trigger,
        projectId: input.projectId,
        sceneId: input.sceneId,
        canvasId: input.canvasId,
        sourceVersion: plan.sourceVersion,
        targetVersion: TARGET_VERSION,
        sourceSha256: source.digest,
        writtenSha256: writtenDigest,
        preserved: plan.preserved,
        defaulted: plan.defaulted,
        normalized: plan.normalized,
        unsupported: plan.unsupported
      })
    } catch {
      return migratedOutcome(plan, batchId, join(batchDir, 'manifest.json'), null)
    }
    return migratedOutcome(plan, batchId, join(batchDir, 'manifest.json'), reportPath)
  }

  private async readSource(
    projectDirectory: string,
    relativePath: string
  ): Promise<SourceRead | CanvasArrangementMigrationOutcome> {
    try {
      const { observation, bytes } = await readStableProjectFile(projectDirectory, relativePath)
      return {
        absolutePath: observation.absolutePath,
        bytes,
        digest: digestBytes(bytes),
        modifiedAt: (observation.stats?.mtime ?? new Date()).toISOString()
      }
    } catch (error) {
      if (error instanceof StableFileReadError && error.kind === 'missing') {
        return emptyOutcome('skipped', 'missing')
      }
      return failedOutcome('resolve', error)
    }
  }
}
