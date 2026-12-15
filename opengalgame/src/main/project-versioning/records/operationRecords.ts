import { OPERATION_ID_PATTERN } from '@shared/operationId'

import {
  listVersionDocuments,
  parseVersionValue,
  readVersionValue,
  versionDocumentPath,
  writeVersionValue
} from '../store'
import {
  OPERATION_DIRECTORY,
  operationDocumentSchema,
  toRecord,
  unreadableRecord
} from './recordDocuments'
import type { VersionOperationRecord } from '../types'

export async function readVersionOperation(
  projectRoot: string,
  operationId: string
): Promise<VersionOperationRecord | null> {
  const value = await readVersionValue(await operationPath(projectRoot, operationId))
  if (value === null) return null
  const document = parseVersionValue(operationDocumentSchema, value)
  if (document.operationId !== operationId) throw unreadableRecord()
  return toRecord(document)
}

export async function writeVersionOperation(
  projectRoot: string,
  record: VersionOperationRecord
): Promise<void> {
  const document = {
    formatVersion: 1 as const,
    projectId: record.projectId,
    operationId: record.operationId,
    sourceModule: record.sourceModule,
    ...(record.callerOperationId === undefined
      ? {}
      : { callerOperationId: record.callerOperationId }),
    targets: record.targets.map((target) => ({ kind: target.kind, id: target.id })),
    changePaths: [...record.changePaths],
    watchedPaths: [...record.watchedPaths],
    baselineRef: record.baselineRef,
    revisionRef: record.revisionRef,
    commitIntent: record.commitIntent
      ? {
          contentFingerprint: record.commitIntent.contentFingerprint,
          historyId: record.commitIntent.historyId,
          saveMode: record.commitIntent.saveMode,
          contentSource: record.commitIntent.contentSource,
          title: record.commitIntent.title,
          summary: record.commitIntent.summary,
          retentions: record.commitIntent.retentions.map((retention) => ({
            relativePath: retention.relativePath,
            action: retention.action,
            retentionRef: retention.retentionRef
          }))
        }
      : null
  }
  parseVersionValue(operationDocumentSchema, document)
  await writeVersionValue(await operationPath(projectRoot, record.operationId), document)
}

export async function listVersionOperationsIn(
  projectRoot: string
): Promise<readonly VersionOperationRecord[]> {
  const directory = await versionDocumentPath(projectRoot, OPERATION_DIRECTORY, '.')
  const names = await listVersionDocuments(directory)
  const records: VersionOperationRecord[] = []
  for (const name of names) {
    if (!name.endsWith('.json')) continue
    const operationId = name.slice(0, -'.json'.length)
    if (!OPERATION_ID_PATTERN.test(operationId)) throw unreadableRecord()
    const record = await readVersionOperation(projectRoot, operationId)
    if (record) records.push(record)
  }
  return records
}

export function operationPath(projectRoot: string, operationId: string): Promise<string> {
  return versionDocumentPath(projectRoot, OPERATION_DIRECTORY, `${operationId}.json`)
}
