import { OPERATION_ID_PATTERN } from '@shared/operationId'
import { AppException } from '@common/errors/AppException'
import { ErrorCodes } from '@common/errors/ErrorCodes'
import { ProjectVersioningErrorCodes } from '@common/errors/ProjectVersioningErrorCodes'
import { readProjectRegistrations } from '@infrastructure/projects/projectRegistrations'
import { resolveProjectWorkRoot } from '@main/projects/projectWorkRoot'
import { enqueueWorkWrite } from '@main/git/workWriteBoundary'

import { requireOperationId } from '../rules'
import { parseVersionValue, readVersionValue, writeVersionValue } from '../store'
import type {
  VersionBoundRetention,
  VersionCallerOperationBinding,
  VersionCallerOperationLink,
  VersionCommitIntent,
  VersionOperationRecord,
  VersionPreparedRecord
} from '../types'
import { callerLinkPath, listCallerIntentsAt, readCallerLink } from './callerLinks'
import {
  listVersionOperationsIn,
  readVersionOperation,
  writeVersionOperation
} from './operationRecords'
import {
  callerLinkSchema,
  conflictingOperation,
  projectLocationMissing,
  repositoryMetadataReadable,
  samePrepared,
  sameScope,
  unreadableRecord,
  type CallerLinkDocument
} from './recordDocuments'

export class FileVersionOperationRecordGateway {
  constructor(private readonly userDirectory: string) {}

  async bindPrepared(record: VersionPreparedRecord): Promise<void> {
    const root = await resolveProjectWorkRoot(this.userDirectory, record.projectId)
    await enqueueWorkWrite(root, async () => {
      requireOperationId(record.operationId)
      const existing = await readVersionOperation(root, record.operationId)
      if (existing) {
        if (!samePrepared(existing, record)) throw conflictingOperation()
        return
      }
      await writeVersionOperation(root, { ...record, commitIntent: null })
    })
  }

  async read(projectId: string, operationId: string): Promise<VersionOperationRecord | null> {
    requireOperationId(operationId)
    const root = await resolveProjectWorkRoot(this.userDirectory, projectId)
    const record = await readVersionOperation(root, operationId)
    if (record && record.projectId !== projectId) throw unreadableRecord()
    return record
  }

  async bindCommitIntent(
    projectId: string,
    operationId: string,
    intent: VersionCommitIntent
  ): Promise<void> {
    requireOperationId(operationId)
    requireOperationId(intent.historyId)
    const root = await resolveProjectWorkRoot(this.userDirectory, projectId)
    await enqueueWorkWrite(root, async () => {
      const existing = await readVersionOperation(root, operationId)
      if (!existing || existing.projectId !== projectId) {
        throw new AppException({ code: ErrorCodes.invalidRequest, msg: '操作尚未准备' })
      }
      if (existing.commitIntent) {
        if (existing.commitIntent.contentFingerprint !== intent.contentFingerprint) {
          throw new AppException({
            code: ProjectVersioningErrorCodes.contentFingerprintConflict,
            msg: '同一操作不能更换内容'
          })
        }
        return
      }
      await writeVersionOperation(root, { ...existing, commitIntent: intent })
    })
  }

  async listByProject(projectId: string): Promise<readonly VersionOperationRecord[]> {
    const root = await resolveProjectWorkRoot(this.userDirectory, projectId)
    const records = await listVersionOperationsIn(root)
    for (const record of records) {
      if (record.projectId !== projectId) throw unreadableRecord()
    }
    return records
  }

  async replaceRetentions(
    projectId: string,
    operationId: string,
    retentions: readonly VersionBoundRetention[]
  ): Promise<void> {
    requireOperationId(operationId)
    const root = await resolveProjectWorkRoot(this.userDirectory, projectId)
    await enqueueWorkWrite(root, async () => {
      const existing = await readVersionOperation(root, operationId)
      if (!existing?.commitIntent || existing.projectId !== projectId) {
        throw new AppException({ code: ErrorCodes.invalidRequest, msg: '操作尚未准备' })
      }
      const current = existing.commitIntent.retentions
      if (
        current.length !== retentions.length ||
        current.some(
          (retention, index) =>
            retention.relativePath !== retentions[index]?.relativePath ||
            retention.action !== retentions[index]?.action
        )
      ) {
        throw conflictingOperation()
      }
      await writeVersionOperation(root, {
        ...existing,
        commitIntent: { ...existing.commitIntent, retentions: [...retentions] }
      })
    })
  }

  async prepareOrClaimCaller(
    record: VersionPreparedRecord,
    callerOperationId: string
  ): Promise<VersionOperationRecord> {
    requireOperationId(record.operationId)
    requireOperationId(callerOperationId)
    const root = await resolveProjectWorkRoot(this.userDirectory, record.projectId)
    return enqueueWorkWrite(root, async () => {
      const occupied = await this.findCallerOperation(record.sourceModule, callerOperationId)
      if (occupied && occupied.projectId !== record.projectId) {
        throw conflictingOperation()
      }
      const records = (await this.listByProject(record.projectId)).filter(
        (item) =>
          item.sourceModule === record.sourceModule && item.callerOperationId === callerOperationId
      )
      if (records.length > 1) throw conflictingOperation()
      const existing = records[0]
      const path = await callerLinkPath(root, record.sourceModule, callerOperationId)
      const value = await readVersionValue(path)
      const link = value === null ? null : parseVersionValue(callerLinkSchema, value)
      if (link?.state === 'notStarted' || link?.state === 'notCommitted') {
        throw new AppException({
          code: ErrorCodes.operationConflict,
          msg: '操作已终止，不能重试'
        })
      }
      if (existing) {
        if (link && link.operationId !== existing.operationId) throw conflictingOperation()
        if (!link) {
          const document: CallerLinkDocument = {
            formatVersion: 1,
            projectId: existing.projectId,
            sourceModule: existing.sourceModule,
            callerOperationId,
            operationId: existing.operationId,
            targets: existing.targets.map((target) => ({ kind: target.kind, id: target.id })),
            changePaths: [...existing.changePaths],
            watchedPaths: [...existing.watchedPaths],
            state: 'pending'
          }
          await writeVersionValue(path, document)
        }
        return existing
      }
      const sameId = await readVersionOperation(root, record.operationId)
      if (sameId) {
        if (sameId.callerOperationId !== undefined) throw conflictingOperation()
        await writeVersionOperation(root, { ...sameId, callerOperationId })
      } else {
        await writeVersionOperation(root, { ...record, callerOperationId, commitIntent: null })
      }
      if (!link) {
        const document: CallerLinkDocument = {
          formatVersion: 1,
          projectId: record.projectId,
          sourceModule: record.sourceModule,
          callerOperationId,
          operationId: record.operationId,
          targets: record.targets.map((target) => ({ kind: target.kind, id: target.id })),
          changePaths: [...record.changePaths],
          watchedPaths: [...record.watchedPaths],
          state: 'pending'
        }
        await writeVersionValue(path, document)
      }
      return readVersionOperation(root, record.operationId).then((stored) => {
        if (!stored) throw conflictingOperation()
        return stored
      })
    })
  }

  async bindCallerOperation(binding: VersionCallerOperationBinding): Promise<void> {
    requireOperationId(binding.callerOperationId)
    requireOperationId(binding.operationId)
    const occupied = await this.findCallerOperation(binding.sourceModule, binding.callerOperationId)
    if (
      occupied &&
      (occupied.projectId !== binding.projectId ||
        (occupied.operationId !== binding.operationId && occupied.state !== 'notStarted'))
    ) {
      throw conflictingOperation()
    }
    const root = await resolveProjectWorkRoot(this.userDirectory, binding.projectId)
    await enqueueWorkWrite(root, async () => {
      const prepared = await readVersionOperation(root, binding.operationId)
      if (
        !prepared ||
        prepared.projectId !== binding.projectId ||
        prepared.sourceModule !== binding.sourceModule ||
        !sameScope(prepared, binding)
      ) {
        throw conflictingOperation()
      }
      const occupiedRecords = (await this.listByProject(binding.projectId)).filter(
        (record) =>
          record.sourceModule === binding.sourceModule &&
          record.callerOperationId === binding.callerOperationId
      )
      if (occupiedRecords.length > 1) throw conflictingOperation()
      if (occupiedRecords[0] && occupiedRecords[0].operationId !== binding.operationId) {
        throw conflictingOperation()
      }
      const path = await callerLinkPath(root, binding.sourceModule, binding.callerOperationId)
      const value = await readVersionValue(path)
      if (value !== null) {
        const existing = parseVersionValue(callerLinkSchema, value)
        if (
          existing.projectId !== binding.projectId ||
          existing.sourceModule !== binding.sourceModule ||
          existing.callerOperationId !== binding.callerOperationId
        ) {
          throw conflictingOperation()
        }
        if (existing.state === 'committed') {
          if (existing.operationId !== binding.operationId) throw conflictingOperation()
          return
        }
        if (existing.state === 'notStarted' || existing.state === 'notCommitted') {
          throw new AppException({
            code: ErrorCodes.operationConflict,
            msg: '操作已终止，不能重试'
          })
        }
        if (existing.operationId !== binding.operationId || !sameScope(existing, binding)) {
          throw conflictingOperation()
        }
        return
      }
      await writeVersionOperation(root, {
        ...prepared,
        callerOperationId: binding.callerOperationId
      })
      const document: CallerLinkDocument = {
        formatVersion: 1,
        projectId: binding.projectId,
        sourceModule: binding.sourceModule,
        callerOperationId: binding.callerOperationId,
        operationId: binding.operationId,
        targets: binding.targets.map((target) => ({ kind: target.kind, id: target.id })),
        changePaths: [...binding.changePaths],
        watchedPaths: [...binding.watchedPaths],
        state: 'pending'
      }
      await writeVersionValue(path, document)
    })
  }

  async readCallerOperation(
    projectId: string,
    sourceModule: string,
    callerOperationId: string
  ): Promise<VersionCallerOperationLink | null> {
    requireOperationId(callerOperationId)
    const root = await resolveProjectWorkRoot(this.userDirectory, projectId)
    return readCallerLink(root, projectId, sourceModule, callerOperationId)
  }

  async listCallerOperations(
    projectId: string,
    sourceModule: string
  ): Promise<readonly VersionCallerOperationLink[]> {
    const root = await resolveProjectWorkRoot(this.userDirectory, projectId)
    return listCallerIntentsAt(root, projectId, sourceModule)
  }

  async findCallerOperation(
    sourceModule: string,
    callerOperationId: string
  ): Promise<VersionCallerOperationLink | null> {
    requireOperationId(callerOperationId)
    if (!OPERATION_ID_PATTERN.test(sourceModule)) throw unreadableRecord()
    const registrations = await readProjectRegistrations(this.userDirectory)
    const matches: VersionCallerOperationLink[] = []
    for (const registration of registrations) {
      let root: string
      try {
        root = await resolveProjectWorkRoot(this.userDirectory, registration.id)
      } catch (error) {
        if (projectLocationMissing(error)) continue
        throw error
      }
      if (!(await repositoryMetadataReadable(root))) continue
      const link = await readCallerLink(root, registration.id, sourceModule, callerOperationId)
      if (link) matches.push(link)
    }
    if (matches.length === 0) return null
    const [first] = matches
    if (!first || matches.some((link) => link.projectId !== first.projectId)) {
      throw conflictingOperation()
    }
    return first
  }
}
