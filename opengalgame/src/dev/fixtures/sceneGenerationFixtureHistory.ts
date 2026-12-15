import type {
  SceneGenerationHistoryBoundary,
  SceneGenerationHistorySummary,
  SceneGenerationRenderStage
} from '@shared/sceneGenerationRender'

import type { GenerationFixtureScenario } from './sceneGenerationFixtureData'
import { statusOf } from './sceneGenerationFixtureStatus'

function boundaryOf(scenario: GenerationFixtureScenario): SceneGenerationHistoryBoundary {
  if (scenario === 'completed') return 'committed'
  if (
    scenario === 'failed' ||
    scenario === 'failureWithoutFacts' ||
    scenario === 'commitUnknown' ||
    scenario === 'candidateConflict'
  ) {
    return 'failed'
  }
  if (scenario === 'cancelled') return 'cancelled'
  if (scenario === 'paused') return 'paused'
  if (scenario === 'review') return 'waitingReview'
  if (scenario === 'decision') return 'waitingDecision'
  return 'started'
}

function historyOf(
  scenario: GenerationFixtureScenario,
  identity: { projectId: string; sceneId: string }
): SceneGenerationHistorySummary {
  const status = statusOf(scenario, identity)
  return {
    projectId: status.projectId,
    sceneId: status.sceneId,
    operationId: status.operationId,
    threadId: status.threadId,
    branchId: status.branchId,
    checkpointId: 'fixture-checkpoint',
    boundary: boundaryOf(scenario),
    stage: status.stage,
    message: status.stageMessage,
    createdAt: new Date(2026, 9, 21, 10, 24).toISOString(),
    ...(status.candidateSnapshotId ? { candidateSnapshotId: status.candidateSnapshotId } : {}),
    ...(status.result ? { commitId: status.result.commitId } : {}),
    ...(boundaryOf(scenario) === 'failed' && status.failure?.reason
      ? { failureReason: status.failure.reason }
      : {})
  }
}

const historyBoundaryOrder: readonly SceneGenerationHistoryBoundary[] = [
  'committed',
  'waitingReview',
  'candidateCreated',
  'started',
  'failed',
  'paused',
  'cancelled',
  'waitingDecision'
]

const historyBoundaryStages: Record<SceneGenerationHistoryBoundary, SceneGenerationRenderStage> = {
  started: 'generating',
  candidateCreated: 'validating',
  waitingDecision: 'waitingReview',
  waitingReview: 'waitingReview',
  paused: 'paused',
  committed: 'completed',
  failed: 'failed',
  cancelled: 'cancelled'
}

const historyBoundaryMessages: Record<SceneGenerationHistoryBoundary, string> = {
  started: '开始生成这一场，读取已保存的编排。',
  candidateCreated: '已生成第一版候选，等待校验。',
  waitingDecision: '有一个创作冲突需要你决定。',
  waitingReview: '候选已生成，等你审阅。',
  paused: '生成已暂停，输入和候选保持不变。',
  committed: '作品已提交，可以到作品历史查看。',
  failed: '候选与当前基线冲突，本次生成没有完成。',
  cancelled: '本次生成已取消，没有写入作品。'
}

const historyRecordCount = 43
const historyRecordIntervalMs = 37 * 60 * 1000
const historyRecordAnchor = new Date(2026, 9, 21, 18, 40).getTime()

function sceneHistoryRecords(identity: {
  projectId: string
  sceneId: string
}): readonly SceneGenerationHistorySummary[] {
  return Array.from({ length: historyRecordCount }, (_, index) => {
    const boundary = historyBoundaryOrder[index % historyBoundaryOrder.length]
    return {
      projectId: identity.projectId,
      sceneId: identity.sceneId,
      operationId: `fixture-history-operation-${index + 1}`,
      threadId: `fixture-history-thread-${index + 1}`,
      branchId: `fixture-history-branch-${index + 1}`,
      checkpointId: `fixture-history-checkpoint-${index + 1}`,
      boundary,
      stage: historyBoundaryStages[boundary],
      message: historyBoundaryMessages[boundary],
      createdAt: new Date(historyRecordAnchor - index * historyRecordIntervalMs).toISOString(),
      ...(boundary === 'waitingReview' || boundary === 'paused'
        ? { candidateSnapshotId: `fixture-history-candidate-${index + 1}` }
        : {}),
      ...(boundary === 'failed' ? { failureReason: 'modelFailure' as const } : {})
    }
  })
}

export function historyPage(
  records: readonly SceneGenerationHistorySummary[],
  cursor: string | undefined,
  limit: number
): readonly SceneGenerationHistorySummary[] {
  let start = 0
  if (cursor !== undefined) {
    const index = records.findIndex((record) => record.checkpointId === cursor)
    if (index < 0) return []
    start = index + 1
  }
  return records.slice(start, start + limit)
}

/** 夹具只把带候选的审阅/暂停记录视为可复制，模拟后端资格，不代表真实分叉成功。 */
export function fixtureCanFork(record: SceneGenerationHistorySummary): boolean {
  return (
    record.candidateSnapshotId !== undefined &&
    (record.boundary === 'waitingReview' || record.boundary === 'paused')
  )
}

export function historyRecordsForScenario(
  scenario: GenerationFixtureScenario,
  identity: { projectId: string; sceneId: string }
): readonly SceneGenerationHistorySummary[] {
  if (
    scenario === 'idle' ||
    scenario === 'startFailure' ||
    scenario === 'runFailure' ||
    scenario === 'runFailureWithoutFacts' ||
    scenario === 'runCommitUnknown' ||
    scenario === 'runCandidateConflict' ||
    scenario === 'historyEmpty'
  ) {
    return []
  }
  if (scenario === 'historyRecords' || scenario === 'historyLoading') {
    return sceneHistoryRecords(identity)
  }
  if (scenario === 'historyError') return sceneHistoryRecords(identity).slice(0, 1)
  return [historyOf(scenario, identity)]
}
