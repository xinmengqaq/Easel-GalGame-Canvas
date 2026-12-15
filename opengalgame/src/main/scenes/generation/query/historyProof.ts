import type {
  SceneGenerationExecution,
  SceneGenerationCheckpoint
} from '@main/scenes/generation/state'
import type { DurableEffectRecord } from '@main/scenes/generation/workflow/DurableEffectRecord'
import * as fs from 'node:fs'
import * as git from 'isomorphic-git'
import { digestBytes } from '@main/git/gitContent'
import { readCommitFiles, resolveRefIfExists, type GitLocation } from '@main/git/gitTree'
/* src/infrastructure/scene-generation/history/LegacyReviewReplyProof.ts */

const SUPPORTED_REVIEW_REPLIES: Record<string, true> = {
  accept: true,
  revise: true,
  discard: true
}

export interface LegacyReviewReplyEvidence {
  readonly replyable: boolean
  readonly reason?: string
}

/**
 * 旧 LangGraph 审阅边界没有 canReply。只有当前执行记录、检查点、输入、候选、
 * 工作区、写账本和审阅授权都能相互证明时才允许回复；任何一项算不出都拒绝。
 */
export function assessLegacyReviewReply(input: {
  readonly checkpointId: string
  readonly checkpointExecution: SceneGenerationExecution
  readonly checkpointTimestamp?: string
  readonly record?: SceneGenerationExecution
  readonly checkpointContinuable: boolean
  readonly inputDigestProven: boolean
  readonly candidateRevisionProven: boolean
  readonly workspaceMatchesRevision: boolean
  readonly entryPresent: boolean
  readonly effects: readonly DurableEffectRecord[]
}): LegacyReviewReplyEvidence {
  const candidateSnapshotId = input.checkpointExecution.candidateSnapshotId
  if (!input.checkpointContinuable) return { replyable: false, reason: '检查点本身不能继续' }
  if (!candidateSnapshotId) return { replyable: false, reason: '等待审阅缺少候选修订' }
  const record = input.record
  if (!record) return { replyable: false, reason: '旧等待缺少当前执行记录' }
  if (
    record.projectId !== input.checkpointExecution.projectId ||
    record.sceneId !== input.checkpointExecution.sceneId ||
    record.operationId !== input.checkpointExecution.operationId ||
    record.threadId !== input.checkpointExecution.threadId ||
    record.branchId !== input.checkpointExecution.branchId
  )
    return { replyable: false, reason: '执行记录身份与检查点不一致' }
  if (record.checkpointId !== input.checkpointId)
    return { replyable: false, reason: '执行记录未绑定该检查点' }
  if (record.candidateSnapshotId !== candidateSnapshotId)
    return { replyable: false, reason: '执行记录候选与检查点不一致' }
  if (!input.candidateRevisionProven) return { replyable: false, reason: '候选修订缺失或损坏' }
  if (!input.workspaceMatchesRevision)
    return { replyable: false, reason: '候选工作区与不可变修订不一致' }
  if (!input.entryPresent) return { replyable: false, reason: '候选修订缺少入口脚本' }
  if (!input.inputDigestProven) return { replyable: false, reason: '输入或候选摘要与检查点不一致' }
  if (!trustedWaitTime(record, input.checkpointExecution, input.checkpointTimestamp))
    return { replyable: false, reason: '等待缺少可信时间事实' }
  if (!legacyCandidateWriteProven(input.effects, candidateSnapshotId))
    return { replyable: false, reason: '写账本未证明当前候选已完整写入' }
  return reviewAuthorization(record, input.checkpointId, candidateSnapshotId)
}

function trustedWaitTime(
  record: SceneGenerationExecution,
  checkpointExecution: SceneGenerationExecution,
  checkpointTimestamp?: string
): boolean {
  const created = Date.parse(record.createdAt ?? '')
  const updated = Date.parse(record.updatedAt ?? '')
  const checkpointUpdated = Date.parse(checkpointExecution.updatedAt ?? '')
  const snapshot = Date.parse(checkpointTimestamp ?? '')
  if (![created, updated, checkpointUpdated, snapshot].every(Number.isFinite)) return false
  if (checkpointExecution.createdAt !== record.createdAt) return false
  return created <= checkpointUpdated && checkpointUpdated <= snapshot && snapshot <= updated
}

export function legacyCandidateWriteProven(
  effects: readonly DurableEffectRecord[],
  candidateSnapshotId: string
): boolean {
  if (effects.some((effect) => effect.kind === 'commit')) return false
  const writes = effects.filter((effect) => effect.kind === 'fileWrite')
  if (writes.length === 0) return false
  if (
    writes.some(
      (effect) =>
        effect.status !== 'completed' ||
        effect.candidateRevision === undefined ||
        effect.resultDigest === undefined
    )
  )
    return false
  return writes.some(
    (effect) =>
      effect.candidateRevision === candidateSnapshotId &&
      effect.resultDigest === candidateSnapshotId
  )
}

function reviewAuthorization(
  record: SceneGenerationExecution,
  checkpointId: string,
  candidateSnapshotId: string
): LegacyReviewReplyEvidence {
  const interaction = record.interaction
  if (record.state === 'waiting') {
    if (record.pendingReply !== undefined)
      return { replyable: false, reason: '等待记录带有未结算回复' }
    if (!interaction) return { replyable: false, reason: '等待缺少审阅授权' }
    if (interaction.kind !== 'review') return { replyable: false, reason: '等待不是候选审阅' }
    if (interaction.checkpointId !== checkpointId)
      return { replyable: false, reason: '审阅授权未绑定该检查点' }
    if (interaction.candidateSnapshotId !== candidateSnapshotId)
      return { replyable: false, reason: '审阅授权未绑定当前候选' }
    const allowed = interaction.allowedReplies
    if (allowed.length === 0) return { replyable: false, reason: '审阅授权没有允许动作' }
    if (allowed.some((kind) => SUPPORTED_REVIEW_REPLIES[kind] !== true))
      return { replyable: false, reason: '审阅授权包含未支持的动作' }
    if (!allowed.includes('accept')) return { replyable: false, reason: '审阅授权缺少接受动作' }
    return { replyable: true }
  }
  if (
    (record.state === 'pending' || record.state === 'running') &&
    record.pendingReply !== undefined
  ) {
    const pending = record.pendingReply
    if (pending.reply.kind === 'discard') return { replyable: false, reason: '丢弃回复不重放生成' }
    if (SUPPORTED_REVIEW_REPLIES[pending.reply.kind] !== true)
      return { replyable: false, reason: '待执行回复不是审阅动作' }
    if (pending.checkpointId !== checkpointId)
      return { replyable: false, reason: '待执行回复未绑定该检查点' }
    if (pending.candidateSnapshotId !== candidateSnapshotId)
      return { replyable: false, reason: '待执行回复未绑定当前候选' }
    if (
      !record.replies.some(
        (reply) =>
          reply.replyId === pending.replyId && reply.interactionId === pending.interactionId
      )
    )
      return { replyable: false, reason: '待执行回复未可靠保存' }
    if (
      interaction !== undefined &&
      (interaction.interactionId !== pending.interactionId ||
        interaction.checkpointId !== checkpointId ||
        interaction.candidateSnapshotId !== candidateSnapshotId)
    )
      return { replyable: false, reason: '审阅授权与待执行回复不一致' }
    return { replyable: true }
  }
  return { replyable: false, reason: '当前执行状态不处于可重开的审阅等待' }
}

/* src/infrastructure/scene-generation/history/RevisionFileDifferences.ts */

/**
 * 候选修订是否已发布到本线程的修订库；只有不可变引用才能作为历史依据。
 * @throws {AppException} 引用无法读取。
 */
export async function isPublishedRevision(
  location: GitLocation,
  revisionId: string
): Promise<boolean> {
  return (
    (await resolveRefIfExists(location, `refs/opengalgame/revisions/${revisionId}`)) === revisionId
  )
}

/**
 * 修订是否由指定操作保存。提交说明里的 Operation-Id 行是候选修订的唯一归属事实。
 * @throws {AppException} 提交无法读取。
 */
export async function revisionBelongsToOperation(
  location: GitLocation,
  revisionId: string,
  operationId: string
): Promise<boolean> {
  const commit = await git.readCommit({ fs, ...location, oid: revisionId })
  return commit.commit.message.split(/\r?\n/u).includes(`Operation-Id: ${operationId}`)
}

/**
 * 比较相邻不可变候选修订的真实字节，只给相对路径和前后摘要。
 * @param beforeRevisionId - 上一修订；没有上一修订时只给之后摘要。
 * @param afterRevisionId - 当前修订。
 * @returns 有变化的相对路径及前后摘要。
 * @throws {AppException} 修订或对象无法读取。
 */
export async function revisionFileDifferences(
  location: GitLocation,
  beforeRevisionId: string | undefined,
  afterRevisionId: string
): Promise<SceneGenerationCheckpoint['view']['differences']> {
  const current = await readCommitFiles(location, afterRevisionId)
  const previous = beforeRevisionId ? await readCommitFiles(location, beforeRevisionId) : []
  const before = new Map(previous.map((file) => [file.relativePath, digestBytes(file.bytes)]))
  const after = new Map(current.map((file) => [file.relativePath, digestBytes(file.bytes)]))
  return [...new Set([...before.keys(), ...after.keys()])].sort().flatMap((filePath) => {
    const beforeDigest = before.get(filePath)
    const afterDigest = after.get(filePath)
    if (beforeDigest === afterDigest) return []
    return [
      {
        filePath,
        ...(beforeDigest ? { beforeDigest } : {}),
        ...(afterDigest ? { afterDigest } : {})
      }
    ]
  })
}
