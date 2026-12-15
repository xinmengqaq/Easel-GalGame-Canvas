import type { CallerOperationState } from '../types'
import { AppException } from '@common/errors/AppException'
import { ProjectVersioningErrorCodes } from '@common/errors/ProjectVersioningErrorCodes'
import type { GitEffects } from '@infrastructure/git/gitEffects'
import { restoreRecordedFiles } from '@main/git/commitCompensation'
import { verifyCompensationBackup } from '@main/git/compensationBackup'
import { repairPublishedMetadata } from '@main/git/commitRecovery'
import {
  assessOperation,
  findPublishedRollback,
  provePublishedOperation
} from '@main/git/operationQuery'
import {
  listOperationRecordIds,
  readOperationRecord,
  type OperationRecord
} from '@main/git/operationRecord'
import { rollbackLimited } from '@main/git/operationRollback'

import {
  listCallerIntentsAt,
  markCallerNotStartedAt,
  setCallerStateAt
} from '../records/callerLinks'
import {
  listVersionOperationsIn,
  readVersionOperation
} from '../records/operationRecords'
import { readSettlement, writeSettlement } from './settlementStore'
import { changedAtOf } from './workRepository'

export async function recoverProjectInside(
  root: string,
  projectId: string,
  sourceModule: string,
  effects: GitEffects
): Promise<void> {
  void projectId
  for (const operationId of await listOperationRecordIds(root)) {
    const read = await readOperationRecord(root, operationId)
    if (read.kind !== 'ok') {
      throw recoveryFailure('技术操作记录缺失或损坏，无法恢复')
    }
    let record = read.record
    if (record.sourceModule === undefined) {
      const stored = await readVersionOperation(root, operationId)
      if (!stored) {
        throw recoveryFailure('技术操作记录来源未知，不能跳过')
      }
      if (stored.sourceModule !== sourceModule) continue
      record = { ...record, sourceModule: stored.sourceModule }
      try {
        await effects.writeRecord(root, record)
      } catch (error) {
        throw recoveryFailure('来源模块记录写入失败', error)
      }
    }
    if (record.sourceModule !== sourceModule) continue
    if (record.forwardCommitId && record.phase !== 'compensated') {
      const publishedRollback = await findPublishedRollback(root, record)
      if (publishedRollback) {
        if (record.rollbackCommitId && record.rollbackCommitId !== publishedRollback) {
          throw recoveryFailure('回退提交记录与历史不一致')
        }
        let repaired = record
        if (record.phase !== 'rolled-back' || record.rollbackCommitId !== publishedRollback) {
          repaired = {
            ...record,
            phase: 'rolled-back' as const,
            rollbackCommitId: publishedRollback
          }
          try {
            await effects.writeRecord(root, repaired)
          } catch (error) {
            throw recoveryFailure('已发布回退记录补写失败', error)
          }
        }
        await ensureRolledBackSettlement(root, repaired, publishedRollback)
        continue
      }
    }
    if (record.phase === 'rolled-back') {
      const state = await assessOperation(root, operationId).catch((error: unknown) => {
        throw recoveryFailure('记录标记已回退但回退提交证据冲突', error)
      })
      if (state.state !== 'rolledBack') {
        throw recoveryFailure('记录标记已回退但没有可证明的回退提交')
      }
      await ensureRolledBackSettlement(root, record, state.rollbackCommitId)
      continue
    }
    if (record.phase === 'compensated') {
      const state = await assessOperation(root, operationId)
      if (state.state !== 'notCommitted') {
        throw recoveryFailure('补偿记录仍包含已发布或不一致的提交证据')
      }
      await ensureUncommittedSettlement(root, record)
      continue
    }
    if (record.phase === 'rollback-required') {
      if (record.sourceModule !== 'project-files') {
        throw recoveryFailure('检测到非 project-files 回退中的操作，保持原失败语义')
      }
      const published = await rollbackLimited(root, operationId, effects, {
        backupBeforeRestore: true
      })
      const repaired = await readOperationRecord(root, operationId)
      if (repaired.kind !== 'ok') {
        throw recoveryFailure('回退恢复后的技术记录无法读取')
      }
      await ensureRolledBackSettlement(root, repaired.record, published.rollbackCommitId)
      continue
    }
    const proof = await provePublishedOperation(root, operationId)
    if (proof.state === 'conflict') throw recoveryFailure(proof.detail)
    if (proof.state === 'committed') {
      const repaired = await repairPublishedMetadata(root, operationId, effects)
      if (repaired === 'conflict') throw recoveryFailure('已发布操作元数据冲突')
      if (repaired === 'write-failed') throw recoveryFailure('已发布操作元数据补写失败')
      await ensureCommittedSettlement(root, record, proof.commitId)
      continue
    }
    if (record.phase === 'published') {
      throw recoveryFailure('记录标记已发布但无法证明提交')
    }
    if (record.phase === 'restoring' && !record.compensationBackupId) {
      throw recoveryFailure('恢复中记录缺少备份关联')
    }
    if (record.compensationBackupId) {
      await verifyCompensationBackup(root, record, record.compensationBackupId)
    }
    await restoreRecordedFiles(root, record, effects, new Map(), {
      backupBeforeRestore: true
    })
    await ensureUncommittedSettlement(root, record)
  }
}

export async function resolveCallerIntentsInside(
  root: string,
  projectId: string,
  sourceModule: string,
  requestedCallerIds: readonly string[] = [],
  excludedCallerId?: string
): Promise<readonly { callerOperationId: string; state: CallerOperationState }[]> {
  const links = await listCallerIntentsAt(root, projectId, sourceModule)
  const records = (await listVersionOperationsIn(root)).filter(
    (record) => record.projectId === projectId && record.sourceModule === sourceModule
  )
  const recordsByCaller = new Map<string, (typeof records)[number]>()
  for (const record of records) {
    if (!record.callerOperationId) continue
    if (recordsByCaller.has(record.callerOperationId)) {
      throw recoveryFailure('同一 caller 身份对应多个版本意图')
    }
    recordsByCaller.set(record.callerOperationId, record)
  }
  const callerIds = new Set<string>([
    ...links.map((link) => link.callerOperationId),
    ...recordsByCaller.keys(),
    ...requestedCallerIds
  ])
  const result: Array<{ callerOperationId: string; state: CallerOperationState }> = []
  for (const callerOperationId of callerIds) {
    const link = links.find((item) => item.callerOperationId === callerOperationId)
    if (
      link?.state === 'notStarted' ||
      link?.state === 'committed' ||
      link?.state === 'notCommitted'
    ) {
      result.push({ callerOperationId, state: link.state })
      continue
    }
    const record = recordsByCaller.get(callerOperationId)
    const operationId = link?.operationId ?? record?.operationId
    if (!operationId) {
      if (callerOperationId === excludedCallerId) {
        result.push({ callerOperationId, state: 'pending' })
        continue
      }
      await markCallerNotStartedAt(root, projectId, sourceModule, callerOperationId)
      result.push({ callerOperationId, state: 'notStarted' })
      continue
    }
    const technical = await readOperationRecord(root, operationId)
    if (technical.kind === 'damaged') {
      throw recoveryFailure('caller 关联的技术记录损坏')
    }
    if (technical.kind === 'missing') {
      if (!record) {
        throw recoveryFailure('caller 关联的版本意图缺失')
      }
      if (callerOperationId === excludedCallerId) {
        result.push({ callerOperationId, state: 'pending' })
        continue
      }
      await setCallerStateAt(
        root,
        projectId,
        sourceModule,
        callerOperationId,
        operationId,
        'notStarted'
      )
      result.push({ callerOperationId, state: 'notStarted' })
      continue
    }
    const settlement = await readSettlement(root, operationId)
    const state =
      settlement?.outcome.state === '已提交' || settlement?.outcome.state === '无变更'
        ? 'committed'
        : settlement?.outcome.state === '未提交'
          ? 'notCommitted'
          : 'pending'
    if (state !== 'pending') {
      await setCallerStateAt(root, projectId, sourceModule, callerOperationId, operationId, state)
    }
    result.push({ callerOperationId, state })
  }
  return result
}

async function ensureUncommittedSettlement(root: string, record: OperationRecord): Promise<void> {
  const fingerprint = await settlementFingerprint(root, record)
  const existing = await readSettlement(root, record.operationId)
  if (existing) {
    if (existing.outcome.state === '未提交' && existing.contentFingerprint === fingerprint) {
      return
    }
    throw recoveryFailure('补偿记录结算与操作状态冲突')
  }
  try {
    await writeSettlement(root, {
      formatVersion: 1,
      operationId: record.operationId,
      contentFingerprint: fingerprint,
      outcome: { state: '未提交' }
    })
  } catch (error) {
    throw recoveryFailure('未提交结算补写失败', error)
  }
}

async function ensureCommittedSettlement(
  root: string,
  record: OperationRecord,
  commitId: string
): Promise<void> {
  const fingerprint = await settlementFingerprint(root, record)
  const existing = await readSettlement(root, record.operationId)
  if (existing) {
    if (
      existing.outcome.state === '已提交' &&
      existing.outcome.revisionRef === commitId &&
      existing.contentFingerprint === fingerprint
    ) {
      return
    }
    throw recoveryFailure('已发布结算与操作记录冲突')
  }
  try {
    const changedAt = await changedAtOf(root, commitId)
    await writeSettlement(root, {
      formatVersion: 1,
      operationId: record.operationId,
      contentFingerprint: fingerprint,
      outcome: { state: '已提交', revisionRef: commitId, changedAt }
    })
  } catch (error) {
    throw recoveryFailure('已发布结算补写失败', error)
  }
}

async function ensureRolledBackSettlement(
  root: string,
  record: OperationRecord,
  rollbackCommitId: string
): Promise<void> {
  const forwardCommitId = record.forwardCommitId
  if (!forwardCommitId) throw recoveryFailure('回退记录缺少前向提交标识')
  const fingerprint = await settlementFingerprint(root, record)
  const existing = await readSettlement(root, record.operationId)
  if (existing) {
    if (existing.contentFingerprint !== fingerprint) {
      throw recoveryFailure('回退结算与操作指纹冲突')
    }
    if (
      existing.outcome.state === '已回退' &&
      existing.outcome.originalRevisionRef === forwardCommitId &&
      existing.outcome.revisionRef === rollbackCommitId
    ) {
      return
    }
    if (existing.outcome.state !== '已提交' && existing.outcome.state !== '已回退') {
      throw recoveryFailure('回退结算与操作状态冲突')
    }
    if (existing.outcome.state === '已提交' && existing.outcome.revisionRef !== forwardCommitId) {
      throw recoveryFailure('回退结算的前向提交与记录不一致')
    }
  }
  try {
    const changedAt = await changedAtOf(root, rollbackCommitId)
    await writeSettlement(root, {
      formatVersion: 1,
      operationId: record.operationId,
      contentFingerprint: fingerprint,
      outcome: {
        state: '已回退',
        originalRevisionRef: forwardCommitId,
        revisionRef: rollbackCommitId,
        changedAt
      }
    })
  } catch (error) {
    throw recoveryFailure('回退结算补写失败', error)
  }
}

async function settlementFingerprint(root: string, record: OperationRecord): Promise<string> {
  const stored = await readVersionOperation(root, record.operationId)
  return stored?.commitIntent?.contentFingerprint ?? record.fingerprint
}

export function recoveryFailure(message: string, cause?: unknown): AppException {
  return new AppException({
    code: ProjectVersioningErrorCodes.gitQueryFailed,
    msg: message,
    cause
  })
}
