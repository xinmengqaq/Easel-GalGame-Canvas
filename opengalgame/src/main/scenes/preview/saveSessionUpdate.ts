import type {
  DialogueTextEdit,
  PreviewUpdate,
  SaveDialogueChangesResult
} from '@shared/scene-preview'

import type { DialogueActions } from './dialogue'
import type { PreviewRuntimeGateway } from './runtime/protocol'
import type { DialogueEditPlan } from './savePlan'
import type { SaveWork } from './saveWork'
import { observeStage, type ScenePreviewSessionStore } from './session'
import type { ScenePreviewSourceFact } from './source'

export type SaveSessionUpdateDependencies = {
  readonly sessions: ScenePreviewSessionStore
  readonly dialogue: Pick<DialogueActions, 'refreshSceneOverlay' | 'refreshSavedDialogue'>
  readonly runtime: Pick<PreviewRuntimeGateway, 'rebaseSession'>
}

export function nextRuntimeGeneration(
  sessions: ScenePreviewSessionStore,
  previewSessionId: string
): number {
  const session = sessions.find(previewSessionId)
  if (!session || session.closed || !session.prepared) return session?.runtimeGeneration ?? 0
  return session.runtimeGeneration + 1
}

/**
 * 保存后的会话与舞台恢复顺序不能交换：先替换会话正文和保留草稿，再刷新覆盖层，
 * 然后按新代次重绑舞台；最后才重放当前台词。失败时保留已保存结果，不回退保存。
 */
export async function updateSessionAfterSave(
  deps: SaveSessionUpdateDependencies,
  params: {
    readonly previewSessionId: string
    readonly startedDialogueId: string | undefined
    readonly work: SaveWork
    readonly plan: DialogueEditPlan
    readonly verified: ScenePreviewSourceFact
    readonly committed: Extract<SaveDialogueChangesResult, { status: 'saved' }>
  }
): Promise<{ readonly runtimeGeneration: number; readonly previewUpdate: PreviewUpdate }> {
  const { previewSessionId, startedDialogueId, work, plan, verified, committed } = params
  const settled = deps.sessions.find(previewSessionId)
  let runtimeGeneration = committed.runtimeGeneration
  if (settled && !settled.closed) {
    const kept = new Map<string, DialogueTextEdit & { readonly editRevision: number }>(
      [...settled.unsavedEdits].filter(
        ([id, draft]) =>
          !plan.changedEdits.some((edit) => edit.dialogueId === id) ||
          draft.editRevision > (work.draftRevisions?.get(id) ?? 0)
      )
    )
    deps.sessions.replace({
      ...settled,
      source: verified,
      unsavedEdits: kept,
      currentDialogueId: startedDialogueId
    })
    const overlayUpdate = await deps.dialogue.refreshSceneOverlay(settled.previewSessionId, kept)
    runtimeGeneration = nextRuntimeGeneration(deps.sessions, previewSessionId)
    if (runtimeGeneration !== settled.runtimeGeneration) {
      await deps.runtime.rebaseSession({
        previewSessionId,
        contentBasis: verified.contentBasis,
        runtimeGeneration,
        scene: verified.parsed
      })
      const latest = deps.sessions.find(previewSessionId)
      if (latest && !latest.closed) {
        deps.sessions.replace({
          ...latest,
          runtimeGeneration,
          lastSequence: 0,
          lastConfirmed: undefined
        })
      }
    }
    if (overlayUpdate) return { runtimeGeneration, previewUpdate: overlayUpdate }
  }
  const currentGeneration = deps.sessions.find(previewSessionId)?.runtimeGeneration
  if (currentGeneration !== undefined) runtimeGeneration = currentGeneration
  const previewUpdate = await deps.dialogue.refreshSavedDialogue(
    previewSessionId,
    startedDialogueId
  )
  if (previewUpdate.status === 'kept' && startedDialogueId) {
    const current = deps.sessions.find(previewSessionId)
    if (current && !current.closed) {
      const stage = observeStage(deps.sessions, current, {
        ...previewUpdate.stage,
        position: { kind: 'dialogue', dialogueId: startedDialogueId }
      })
      return {
        runtimeGeneration,
        previewUpdate: {
          status: 'kept',
          stage: {
            ...stage,
            position: { kind: 'dialogue', dialogueId: startedDialogueId }
          }
        }
      }
    }
  }
  return { runtimeGeneration, previewUpdate }
}
