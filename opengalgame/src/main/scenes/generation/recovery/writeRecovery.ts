import type { SceneGenerationExecution } from '@main/scenes/generation/state'
import type {
  SceneCandidateWriteRecoveryResult,
  SceneGenerationWriteRecovery,
  SceneArtifactGateway
} from '@main/scenes/generation/contracts'
import type { AiProjectFileSystem } from '@infrastructure/ai/AiProjectFileSystem'
import type { DurableEffectRecord } from '@main/scenes/generation/workflow/DurableEffectRecord'
import { readDurableEffects } from '@main/scenes/generation/workflow/execution/durableEffect'
import {
  isPiReviewCheckpointId,
  piReviewCheckpointId
} from '@main/scenes/generation/run/pi/reviewCheckpoint'
import { CandidateWriteProof } from './writeProof'
type RevisionGateway = Pick<SceneArtifactGateway, 'verifyRevision'>

/**
 * 用副作用账本、不可变修订归属和实际候选工作区证明候选写入。
 * 只在证据完整时补结算；任何缺口只返回待核对事实，不清理工作区、不写入候选、不提交作品。
 */
export class ConfirmedWriteRecovery implements SceneGenerationWriteRecovery {
  private readonly proof: CandidateWriteProof

  constructor(
    private readonly stateRoot: string,
    private readonly files: AiProjectFileSystem,
    artifacts: RevisionGateway,
    /**
     * 分叉父修订的独立来源证明。必须核对建分叉时捕获的不可变证据，
     * 不能读取来源操作当前检查点，也不能把持久 fork 字段本身当证据。
     */
    verifyForkSource?: (execution: SceneGenerationExecution, revisionId: string) => Promise<boolean>
  ) {
    this.proof = new CandidateWriteProof(stateRoot, files, artifacts, verifyForkSource)
  }

  async recoverCandidateWrite(
    execution: SceneGenerationExecution,
    bindCandidate: (candidateSnapshotId: string) => Promise<void>
  ): Promise<SceneCandidateWriteRecoveryResult> {
    const readingBoundary = this.isReadingBoundary(execution)
    let effects: DurableEffectRecord[]
    try {
      effects = await readDurableEffects(this.stateRoot, execution)
    } catch (error) {
      // 账本不可读不等于没有写入：任何可能已有工作区、候选或运行中的执行都先保留现场。
      return this.mayHavePendingWrite(execution, readingBoundary)
        ? {
            outcome: 'unprovable',
            reason: '副作用账本无法读取，已保留记录待核对',
            cause: error
          }
        : { outcome: 'notApplicable' }
    }
    const inFlight = effects.some(
      (effect) => effect.status === 'started' || effect.status === 'unknown'
    )
    // 崩溃可能停在首次写入开始、修订尚未记录，或记录后完成回执之前；
    // 这些状态都没有可靠的 checkpoint 条件可以用来跳过旧账本。
    const unsettledExecution = await this.isUnsettledExecution(execution)
    if (!readingBoundary && !inFlight && !unsettledExecution) return { outcome: 'notApplicable' }
    if (effects.length === 0) {
      // 工作区引用已出现但执行记录还没有候选，说明账本可能缺失而不是从未写入；
      // 不能按已知空账本恢复。分叉/修复物化的已绑定引用不在这里误判。
      if (!readingBoundary) {
        if (execution.candidateSnapshotId === undefined && unsettledExecution)
          return {
            outcome: 'unprovable',
            reason: '工作区已出现未归属修订且缺少副作用账本，已保留记录待核对'
          }
        return { outcome: 'notApplicable' }
      }
      return {
        outcome: 'unprovable',
        reason: '写后读取边界缺少副作用账本，已保留记录待核对'
      }
    }
    try {
      const proof = await this.proof.prove(execution, effects, readingBoundary)
      if (proof === undefined) return { outcome: 'notApplicable' }
      // 固定顺序：先把已证明的候选绑定到执行记录，再补完成回执。二者之间再次中断时，
      // 下一次会按 in-flight started 记录重新证明并只补一次 completed。
      if (proof.candidateSnapshotId !== execution.candidateSnapshotId)
        await bindCandidate(proof.candidateSnapshotId)
      if (proof.settle) await this.proof.settle(execution, proof.record, proof.candidateSnapshotId)
      return {
        outcome: 'proven',
        candidateSnapshotId: proof.candidateSnapshotId,
        settled: proof.settle,
        carryReadingStage: readingBoundary,
        checkpointSuperseded:
          execution.checkpointId !== undefined &&
          execution.checkpointId !==
            piReviewCheckpointId(execution.operationId, proof.candidateSnapshotId)
      }
    } catch (error) {
      const retained = await this.retainedCandidate(execution)
      return retained === undefined
        ? {
            outcome: 'unprovable',
            reason: '候选写入归属无法证明，已保留记录待核对',
            cause: error
          }
        : {
            outcome: 'unprovable',
            reason: '候选写入归属无法证明，已保留记录待核对',
            candidateSnapshotId: retained,
            cause: error
          }
    }
  }

  /**
   * 账本读取失败时判断是否必须先停下保留现场。运行中、待运行或已有工作区/候选的执行
   * 都可能含有未结算写入；只有可证明没有这些事实的空执行才可当作无需恢复。
   */
  private mayHavePendingWrite(
    execution: SceneGenerationExecution,
    readingBoundary: boolean
  ): boolean {
    return (
      readingBoundary ||
      execution.state === 'running' ||
      execution.state === 'pending' ||
      execution.candidateSnapshotId !== undefined ||
      execution.workspace !== undefined ||
      execution.repairInputSnapshotId !== undefined
    )
  }

  private isReadingBoundary(execution: SceneGenerationExecution): boolean {
    const candidateSnapshotId = execution.candidateSnapshotId
    if (candidateSnapshotId === undefined) return false
    if (execution.checkpointId !== piReviewCheckpointId(execution.operationId, candidateSnapshotId))
      return false
    return execution.interruptReason === 'readInterrupted' || execution.step === 'reading'
  }

  /**
   * 运行中重开且检查点不再对应当前候选，或工作区引用已经领先执行记录时，
   * 必须先证明旧写入；不能因为 checkpointId 非空就跳过恢复门。
   */
  private async isUnsettledExecution(execution: SceneGenerationExecution): Promise<boolean> {
    if (execution.state !== 'running' && execution.state !== 'pending') return false
    const candidateSnapshotId = execution.candidateSnapshotId
    if (candidateSnapshotId === undefined) {
      // 完成回执已写、候选尚未绑定：工作区引用是唯一还没被执行记录承认的写入事实。
      // 修复物化修订不是候选，不能因为它的引用把正常修复起点当成待恢复写入。
      try {
        const current = await this.files.currentWorkspaceRevision(this.proof.identityOf(execution))
        return current !== undefined && current !== execution.repairInputSnapshotId
      } catch {
        return true
      }
    }
    if (execution.checkpointId === undefined) return true
    if (
      isPiReviewCheckpointId(execution.checkpointId) &&
      execution.checkpointId !== piReviewCheckpointId(execution.operationId, candidateSnapshotId)
    )
      return true
    try {
      const current = await this.files.currentWorkspaceRevision(this.proof.identityOf(execution))
      return current !== undefined && current !== candidateSnapshotId
    } catch {
      // 引用不可读时不能证明工作区没有领先；交给证明阶段保留现场。
      return true
    }
  }

  /** 只保留本操作自己的当前工作区修订，不把其他操作或不可读修订当候选。 */
  private async retainedCandidate(
    execution: SceneGenerationExecution
  ): Promise<string | undefined> {
    const identity = this.proof.identityOf(execution)
    try {
      const current = await this.files.currentWorkspaceRevision(identity)
      if (current === undefined) return undefined
      await this.files.readOwnedRevision({ ...identity, revisionId: current })
      return current
    } catch {
      return undefined
    }
  }
}
