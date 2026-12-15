import { join } from 'node:path'

import { SCENE_CANVAS_ARRANGEMENT_FORMAT_VERSION } from '@main/scenes/canvas/SceneCanvasArrangementDocument'
import type {
  CanvasArrangementMigrationPlan,
  CanvasMigrationDefaultedField,
  CanvasMigrationNormalizedField
} from './canvasArrangementMigrationPlan'

export type CanvasMigrationTrigger = 'open' | 'save' | 'inspect' | 'generation' | 'cli'

export type CanvasMigrationFailureStage =
  'resolve' | 'parse' | 'validate' | 'backup' | 'write' | 'verify'

export type CanvasMigrationSkipReason =
  'missing' | 'invalid' | 'unsupported' | 'damaged' | 'identity' | 'changed'

export type CanvasArrangementMigrationOutcome = {
  status: 'migrated' | 'current' | 'skipped' | 'failed'
  sourceVersion: 3 | 4 | 5 | null
  targetVersion: 5
  batchId: string | null
  manifestPath: string | null
  reportPath: string | null
  preserved: string[]
  defaulted: CanvasMigrationDefaultedField[]
  normalized: CanvasMigrationNormalizedField[]
  unsupported: string[]
  reason?: CanvasMigrationSkipReason
  failure?: { stage: CanvasMigrationFailureStage; code?: string }
  recovered?: boolean
}

export type CanvasArrangementMigrationInput = {
  projectId: string
  directory: string
  sceneId: string
  canvasId: string
  trigger: CanvasMigrationTrigger
}

export const TARGET_VERSION = SCENE_CANVAS_ARRANGEMENT_FORMAT_VERSION

export function outcomeForPlanFailure(
  plan: Extract<CanvasArrangementMigrationPlan, { ok: false }>
): CanvasArrangementMigrationOutcome {
  if (plan.reason === 'current') {
    return {
      ...emptyOutcome('current'),
      sourceVersion: 5
    }
  }
  return emptyOutcome(
    'skipped',
    plan.reason,
    plan.sourceVersion === 3 || plan.sourceVersion === 4 ? plan.sourceVersion : null
  )
}

export function emptyOutcome(
  status: 'current' | 'skipped',
  reason?: CanvasMigrationSkipReason,
  sourceVersion: 3 | 4 | 5 | null = null,
  batchId: string | null = null,
  batchDir: string | null = null
): CanvasArrangementMigrationOutcome {
  return {
    status,
    ...(reason === undefined ? {} : { reason }),
    sourceVersion,
    targetVersion: TARGET_VERSION,
    batchId,
    manifestPath: batchDir === null ? null : join(batchDir, 'manifest.json'),
    reportPath: null,
    preserved: [],
    defaulted: [],
    normalized: [],
    unsupported: []
  }
}

export function failedOutcome(
  stage: CanvasMigrationFailureStage,
  error?: unknown,
  sourceVersion: 3 | 4 | 5 | null = null,
  batchId: string | null = null,
  batchDir: string | null = null
): CanvasArrangementMigrationOutcome {
  const code = (error as NodeJS.ErrnoException | undefined)?.code
  return {
    status: 'failed',
    sourceVersion,
    targetVersion: TARGET_VERSION,
    batchId,
    manifestPath: batchDir === null ? null : join(batchDir, 'manifest.json'),
    reportPath: null,
    preserved: [],
    defaulted: [],
    normalized: [],
    unsupported: [],
    failure: {
      stage,
      ...(typeof code === 'string' ? { code } : {})
    }
  }
}

export function migratedOutcome(
  plan: Extract<CanvasArrangementMigrationPlan, { ok: true }>,
  batchId: string,
  manifestPath: string,
  reportPath: string | null
): CanvasArrangementMigrationOutcome {
  return {
    status: 'migrated',
    sourceVersion: plan.sourceVersion,
    targetVersion: TARGET_VERSION,
    batchId,
    manifestPath,
    reportPath,
    preserved: plan.preserved,
    defaulted: plan.defaulted,
    normalized: plan.normalized,
    unsupported: plan.unsupported
  }
}
