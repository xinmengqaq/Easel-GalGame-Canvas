import { createHash } from 'node:crypto'
import { z } from 'zod'
import type { ForkSourceEvidence } from '@main/scenes/generation/contracts'
export function evidenceDigest(evidence: Omit<ForkSourceEvidence, 'digest'>): string {
  return digestJson({
    version: evidence.version,
    operationId: evidence.operationId,
    projectId: evidence.projectId,
    sceneId: evidence.sceneId,
    threadId: evidence.threadId,
    sourceOperationId: evidence.sourceOperationId,
    sourceBranchId: evidence.sourceBranchId,
    checkpointId: evidence.checkpointId,
    candidateSnapshotId: evidence.candidateSnapshotId,
    checkpointKind: evidence.checkpointKind,
    checkpointDigest: evidence.checkpointDigest,
    inputSnapshotDigest: evidence.inputSnapshotDigest,
    revision: evidence.revision
  })
}

export const forkSourceEvidenceSchema = z.strictObject({
  version: z.literal(1),
  operationId: z.string().min(1),
  projectId: z.string().min(1),
  sceneId: z.string().min(1),
  threadId: z.string().min(1),
  sourceOperationId: z.string().min(1),
  sourceBranchId: z.string().min(1),
  checkpointId: z.string().min(1),
  candidateSnapshotId: z.string().min(1),
  checkpointKind: z.enum(['pi-review', 'legacy']),
  checkpointDigest: z.string().regex(/^[0-9a-f]{64}$/u),
  inputSnapshotDigest: z.string().regex(/^[0-9a-f]{64}$/u),
  revision: z.strictObject({
    revisionId: z.string().regex(/^[0-9a-f]{40}$/u),
    treeId: z.string().regex(/^[0-9a-f]{40}$/u),
    parentRevisionIds: z.array(z.string().regex(/^[0-9a-f]{40}$/u))
  }),
  digest: z.string().regex(/^[0-9a-f]{64}$/u)
})

export function parseForkSourceEvidence(value: unknown): ForkSourceEvidence | undefined {
  const parsed = forkSourceEvidenceSchema.safeParse(value)
  if (!parsed.success) return undefined
  const evidence: ForkSourceEvidence = parsed.data
  return evidenceDigest(evidence) === evidence.digest ? evidence : undefined
}

export const forkSourceMarkerSchema = z.strictObject({
  version: z.literal(1),
  evidenceDigest: z.string().regex(/^[0-9a-f]{64}$/u)
})

/** @returns 证据摘要；标记结构不符时返回 undefined。 */
export function parseForkSourceMarker(value: unknown): string | undefined {
  const parsed = forkSourceMarkerSchema.safeParse(value)
  return parsed.success ? parsed.data.evidenceDigest : undefined
}

export function digestJson(value: unknown): string {
  return createHash('sha256').update(canonicalJson(value)).digest('hex')
}

/** 稳定序列化：对象键排序、跳过 undefined、数组中的 undefined 写作 null。 */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null'
  if (Array.isArray(value))
    return `[${value.map((item) => (item === undefined ? 'null' : canonicalJson(item))).join(',')}]`
  const record = value as Record<string, unknown>
  return `{${Object.keys(record)
    .filter((key) => record[key] !== undefined)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`)
    .join(',')}}`
}
