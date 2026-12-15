import type {
  SceneGenerationRenderStatus,
  SceneGenerationTimelineEntry,
  SceneGenerationUnfinishedPage,
  SceneGenerationRenderProgressEvent
} from '@shared/sceneGenerationRender'
import { toRenderStatus, toTimeline } from './renderProjection'
import {
  checkpointCanContinue,
  SceneGenerationCoordinator,
  type SceneGenerationDependencies
} from '@main/scenes/generation/run/coordinator'
import {
  operationKey,
  canVerifyUnknownResult,
  isActiveGenerationExecution
} from '@main/scenes/generation/policies'
import type { SceneGenerationContext } from '@main/scenes/generation/run/application'
import type {
  SceneGenerationScope,
  ListUnfinishedSceneGenerations
} from '@shared/sceneGenerationRequest'
import type { SceneGenerationExecution } from '@main/scenes/generation/state'
import { isTerminalState } from './stateProjection'
import { AppException } from '@common/errors/AppException'
import { ErrorCodes } from '@common/errors/ErrorCodes'
import type { SceneGenerationStatus } from '@shared/sceneGenerationView'
import { toOperation, toStatus } from './viewMapping'
import type { Unsubscribe } from './render'
export class GetLatestSceneGeneration {
  constructor(private readonly context: SceneGenerationContext) {}

  async findLatestSceneGeneration(request: {
    projectId: string
    sceneId: string
  }): Promise<SceneGenerationRenderStatus | null> {
    const execution = await this.context.deps.executions.findLatestSceneExecution(
      request.projectId,
      request.sceneId
    )
    if (!execution) return null
    return toRenderStatus(
      execution,
      await checkpointCanContinue(this.context.deps, execution),
      this.context.deps.workflow.capabilities(),
      this.context.coordinator.activeExecutions.has(operationKey(execution))
    )
  }
}


export class ListSceneGenerationTimeline {
  constructor(private readonly context: SceneGenerationContext) {}

  async listSceneGenerationTimeline(
    request: SceneGenerationScope
  ): Promise<readonly SceneGenerationTimelineEntry[]> {
    return toTimeline(await this.context.coordinator.requireExecution(request))
  }
}


/** 响应 schema 的单数组上限；未完成页与历史页各自使用独立游标。 */
const MAX_PAGE_SIZE = 100

/**
 * 只读分页列出需要作者显式处理的操作：没有检查点的遗留、带检查点的写入/提交
 * 回执待核对，以及会阻止同场景新普通生成的非终态 generate（含等待审阅与安全暂停）。
 * 本用例不恢复、不写状态、不调用模型；单条检查点读取失败只降级该条。
 */
export class QueryUnfinishedSceneGenerations {
  constructor(private readonly context: SceneGenerationContext) {}

  async listUnfinishedSceneGenerations(
    request: ListUnfinishedSceneGenerations
  ): Promise<SceneGenerationUnfinishedPage> {
    const limit = request.limit ?? MAX_PAGE_SIZE
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > MAX_PAGE_SIZE) {
      throw new AppException({
        code: ErrorCodes.invalidRequest,
        msg: '需要处理的操作页大小必须为 1 到 100'
      })
    }
    // 仓储按场景返回全部记录，limit 只用于满足查询契约；筛选与分页在这里完成，
    // 不能先截断再筛选，否则较早的待核对记录会被活跃/终态记录挤出结果。
    const executions = await this.context.deps.executions.listSceneExecutions({
      projectId: request.projectId,
      sceneId: request.sceneId,
      limit: MAX_PAGE_SIZE
    })
    const ordered = executions
      .map((execution, appendIndex) => ({ execution, appendIndex }))
      .sort(byNewestThenLaterAppend)
    const start = request.cursor === undefined ? 0 : cursorStart(ordered, request.cursor)
    const actionable = ordered.slice(start).filter(({ execution }) => needsAuthorAction(execution))
    const page = actionable.slice(0, limit)
    const capabilities = this.context.deps.workflow.capabilities()
    const statuses: SceneGenerationRenderStatus[] = []
    for (const { execution } of page) {
      statuses.push(
        toRenderStatus(
          execution,
          await checkpointCanContinueOf(this.context, execution),
          capabilities,
          this.context.coordinator.activeExecutions.has(operationKey(execution))
        )
      )
    }
    const last = page.at(-1)
    return actionable.length > page.length && last !== undefined
      ? { items: statuses, nextCursor: last.execution.operationId }
      : { items: statuses }
  }
}

/**
 * 没有检查点的遗留按原语义发现；带检查点的写入/提交回执不明仍可核对。
 * 另外，所有会阻止同场景新普通生成的非终态 generate（含等待审阅与安全暂停）
 * 也进入发现列表：它们不因此获得继续/核对资格，只让作者能从历史选中并按原权限处理。
 */
function needsAuthorAction(execution: SceneGenerationExecution): boolean {
  if (isTerminalState(execution.state)) return false
  if (isActiveGenerationExecution(execution)) return true
  if (execution.checkpointId === undefined) return true
  return canVerifyUnknownResult(execution, false)
}

/** 游标定位在完整时间序上，游标条目后来变为终态也仍能继续读取更早条目。 */
function cursorStart(
  ordered: readonly { execution: SceneGenerationExecution }[],
  cursor: string
): number {
  const index = ordered.findIndex(({ execution }) => execution.operationId === cursor)
  if (index < 0)
    throw new AppException({ code: ErrorCodes.invalidRequest, msg: '需要处理的操作游标不存在' })
  return index + 1
}

/** 最新记录在前；时间相同时，持久追加更后的操作在前。 */
function byNewestThenLaterAppend(
  left: { execution: SceneGenerationExecution; appendIndex: number },
  right: { execution: SceneGenerationExecution; appendIndex: number }
): number {
  const leftTime = left.execution.updatedAt ?? left.execution.timeline?.at(-1)?.createdAt ?? ''
  const rightTime = right.execution.updatedAt ?? right.execution.timeline?.at(-1)?.createdAt ?? ''
  if (leftTime !== rightTime) return leftTime < rightTime ? 1 : -1
  return right.appendIndex - left.appendIndex
}

/**
 * 单条检查点不可读时只让该条失去继续资格，不影响同页其它操作被发现。
 * 待核对的合成检查点往往本来就没有可读文件，走同一降级路径。
 */
async function checkpointCanContinueOf(
  context: SceneGenerationContext,
  execution: SceneGenerationExecution
): Promise<boolean> {
  try {
    return await checkpointCanContinue(context.deps, execution)
  } catch {
    return false
  }
}


export class QuerySceneGenerationStatus {
  constructor(
    private readonly deps: SceneGenerationDependencies,
    private readonly coordinator: SceneGenerationCoordinator
  ) {}
  async getSceneGenerationStatus(
    request: SceneGenerationScope
  ): Promise<SceneGenerationStatus> {
    const execution = await this.coordinator.requireExecution(request)
    const status = toStatus(
      execution,
      this.coordinator.activeExecutions.has(operationKey(request))
    )
    if (!this.deps.workflow.capabilities().resume && status.canResume) {
      return {
        ...status,
        canResume: false,
        resumeReason: '当前构建尚未启用继续执行'
      }
    }
    if (
      status.canResume &&
      execution.checkpointId &&
      !execution.requiresCleanup &&
      execution.state !== 'committing'
    ) {
      const checkpoint = await this.deps.history.readCheckpoint(
        execution.forkRequest
          ? execution.fork!
          : { ...toOperation(execution), checkpointId: execution.checkpointId }
      )
      return {
        ...status,
        canResume: checkpoint.view.canContinue,
        resumeReason: checkpoint.view.canContinue ? undefined : checkpoint.view.reason
      }
    }
    return status.state === 'failed' || status.state === 'cancelled'
      ? { ...status, resumeReason: '操作已结束，候选仅供查看，不能继续或接受旧交互' }
      : status
  }
}


export class SubscribeSceneGenerationProgress {
  constructor(private readonly context: SceneGenerationContext) {}

  subscribeSceneGenerationProgress(
    request: SceneGenerationScope,
    publish: (event: SceneGenerationRenderProgressEvent) => void
  ): Unsubscribe {
    return this.context.coordinator.subscribeRenderProgress(request, publish)
  }
}
