import { OPERATION_ID_PATTERN } from '@shared/operationId'

import {
  listVersionDocuments,
  parseVersionValue,
  readVersionValue,
  versionDocumentPath,
  writeVersionValue
} from '../store'
import { readVersionOperation } from './operationRecords'
import {
  CALLER_DIRECTORY,
  callerLinkSchema,
  conflictingOperation,
  safeModule,
  unreadableRecord,
  type CallerLinkDocument
} from './recordDocuments'
import type { VersionCallerOperationLink } from '../types'

export async function readCallerIntentAt(
  projectRoot: string,
  projectId: string,
  sourceModule: string,
  callerOperationId: string
): Promise<VersionCallerOperationLink | null> {
  return readCallerLink(projectRoot, projectId, sourceModule, callerOperationId)
}

export async function listCallerIntentsAt(
  projectRoot: string,
  projectId: string,
  sourceModule: string
): Promise<readonly VersionCallerOperationLink[]> {
  const directory = await versionDocumentPath(
    projectRoot,
    [...CALLER_DIRECTORY, safeModule(sourceModule)],
    '.'
  )
  const names = await listVersionDocuments(directory)
  const links: VersionCallerOperationLink[] = []
  for (const name of names) {
    if (!name.endsWith('.json')) continue
    const callerOperationId = name.slice(0, -'.json'.length)
    if (!OPERATION_ID_PATTERN.test(callerOperationId)) throw unreadableRecord()
    const link = await readCallerLink(projectRoot, projectId, sourceModule, callerOperationId)
    if (link) links.push(link)
  }
  return links
}

export async function markCallerNotStartedAt(
  projectRoot: string,
  projectId: string,
  sourceModule: string,
  callerOperationId: string
): Promise<VersionCallerOperationLink> {
  const path = await callerLinkPath(projectRoot, sourceModule, callerOperationId)
  const value = await readVersionValue(path)
  if (value !== null) {
    const existing = parseVersionValue(callerLinkSchema, value)
    if (
      existing.projectId === projectId &&
      existing.sourceModule === sourceModule &&
      existing.callerOperationId === callerOperationId &&
      existing.state === 'notStarted'
    ) {
      return { ...existing, state: 'notStarted' as const }
    }
    throw conflictingOperation()
  }
  const document: CallerLinkDocument = {
    formatVersion: 1,
    projectId,
    sourceModule,
    callerOperationId,
    operationId: callerOperationId,
    targets: [],
    changePaths: [],
    watchedPaths: [],
    state: 'notStarted'
  }
  parseVersionValue(callerLinkSchema, document)
  await writeVersionValue(path, document)
  return { ...document, state: 'notStarted' as const }
}

export async function setCallerStateAt(
  projectRoot: string,
  projectId: string,
  sourceModule: string,
  callerOperationId: string,
  operationId: string,
  state: 'notStarted' | 'committed' | 'notCommitted'
): Promise<void> {
  const path = await callerLinkPath(projectRoot, sourceModule, callerOperationId)
  const value = await readVersionValue(path)
  if (value !== null) {
    const existing = parseVersionValue(callerLinkSchema, value)
    if (
      existing.projectId !== projectId ||
      existing.sourceModule !== sourceModule ||
      existing.callerOperationId !== callerOperationId ||
      existing.operationId !== operationId
    ) {
      throw conflictingOperation()
    }
    if (existing.state !== undefined && existing.state !== 'pending' && existing.state !== state) {
      throw conflictingOperation()
    }
    if (existing.state === state) return
    await writeVersionValue(path, { ...existing, state })
    return
  }
  const record = await readVersionOperation(projectRoot, operationId)
  if (
    !record ||
    record.projectId !== projectId ||
    record.sourceModule !== sourceModule ||
    record.callerOperationId !== callerOperationId
  ) {
    throw conflictingOperation()
  }
  const document: CallerLinkDocument = {
    formatVersion: 1,
    projectId,
    sourceModule,
    callerOperationId,
    operationId,
    targets: record.targets.map((target) => ({ kind: target.kind, id: target.id })),
    changePaths: [...record.changePaths],
    watchedPaths: [...record.watchedPaths],
    state
  }
  await writeVersionValue(path, document)
}

export async function readCallerLink(
  projectRoot: string,
  projectId: string,
  sourceModule: string,
  callerOperationId: string
): Promise<VersionCallerOperationLink | null> {
  const value = await readVersionValue(
    await callerLinkPath(projectRoot, sourceModule, callerOperationId)
  )
  if (value === null) return null
  const document = parseVersionValue(callerLinkSchema, value)
  if (
    document.projectId !== projectId ||
    document.sourceModule !== sourceModule ||
    document.callerOperationId !== callerOperationId
  ) {
    throw unreadableRecord()
  }
  return {
    projectId: document.projectId,
    sourceModule: document.sourceModule,
    callerOperationId: document.callerOperationId,
    operationId: document.operationId,
    state: document.state ?? 'pending'
  }
}

export function callerLinkPath(
  projectRoot: string,
  sourceModule: string,
  callerOperationId: string
): Promise<string> {
  return versionDocumentPath(
    projectRoot,
    [...CALLER_DIRECTORY, safeModule(sourceModule)],
    `${callerOperationId}.json`
  )
}
