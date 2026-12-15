import { readFile } from 'node:fs/promises'

import { digestBytes } from '@main/project-files/projectFileStorage'
import { decodeStrictUtf8, readStableProjectFile } from '@main/storage/StableProjectFileReader'
import { sceneCanvasArrangementDocumentSchema } from '@main/scenes/canvas/SceneCanvasArrangementDocument'

import { writeBytesAtomically } from './canvasArrangementMigrationBackup'
import type { CanvasArrangementMigrationPlan } from './canvasArrangementMigrationPlan'

export async function projectIdentityMatches(
  projectDirectory: string,
  projectId: string
): Promise<boolean> {
  try {
    const { bytes } = await readStableProjectFile(projectDirectory, '.opengalgame/manifest.json')
    const value = JSON.parse(decodeStrictUtf8(bytes)) as { projectId?: unknown }
    return value !== null && typeof value === 'object' && value.projectId === projectId
  } catch {
    return false
  }
}

export async function verifyWritten(
  target: string,
  plan: Extract<CanvasArrangementMigrationPlan, { ok: true }>,
  writtenDigest: string
): Promise<Error | null> {
  try {
    const bytes = await readFile(target)
    if (digestBytes(bytes) !== writtenDigest) return new Error('写后摘要不一致')
    const parsed = sceneCanvasArrangementDocumentSchema.safeParse(
      JSON.parse(decodeStrictUtf8(bytes))
    )
    if (!parsed.success) return new Error('写后 schema 校验失败')
    if (JSON.stringify(parsed.data) !== JSON.stringify(plan.document)) {
      return new Error('写后字段与规划不一致')
    }
    return null
  } catch (error) {
    return error instanceof Error ? error : new Error(String(error))
  }
}

export async function recoverOwnWrite(
  target: string,
  backupFile: string,
  writtenDigest: string,
  sourceDigest: string
): Promise<boolean> {
  let current: Buffer
  try {
    current = await readFile(target)
  } catch {
    return false
  }
  if (digestBytes(current) !== writtenDigest) return false
  let backup: Buffer
  try {
    backup = await readFile(backupFile)
  } catch {
    return false
  }
  if (digestBytes(backup) !== sourceDigest) return false
  try {
    await writeBytesAtomically(target, backup)
    return digestBytes(await readFile(target)) === sourceDigest
  } catch {
    return false
  }
}
