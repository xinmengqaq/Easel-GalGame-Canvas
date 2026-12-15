import type { SceneGenerationCheckpointView } from '@shared/sceneGenerationView'

export interface HistoryEntry {
  readonly checkpointId: string
  readonly createdAt?: string
  readonly order: number
  readonly read: () => Promise<SceneGenerationCheckpointView>
}

export function piBoundaryBelongsTo(checkpointId: string, operationId: string): boolean {
  const prefix = `pi-review-${operationId}-`
  if (!checkpointId.startsWith(prefix)) return false
  const suffix = checkpointId.slice(prefix.length)
  return suffix === 'none' || /^[0-9a-f]{40,64}$/u.test(suffix)
}

/** 最新记录在前；时间相同按原历史顺序，Pi 项排在旧项之后。 */
export function byNewestThenOriginalOrder(left: HistoryEntry, right: HistoryEntry): number {
  const leftTime = left.createdAt ?? ''
  const rightTime = right.createdAt ?? ''
  if (leftTime !== rightTime) return leftTime < rightTime ? 1 : -1
  return left.order - right.order
}

/**
 * 候选审阅与安全暂停边界由执行记录和暂停边界只读合成，不写 LangGraph 检查点。
 * 只有暂停代次、检查点、候选与输入摘要都能对上，或写后读取边界能被账本证明时 canContinue 才为真。
 */
