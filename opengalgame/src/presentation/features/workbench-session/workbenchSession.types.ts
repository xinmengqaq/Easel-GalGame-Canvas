import type {
  ProjectFileDiagnosticView,
  ProjectInputSourceSummaryView,
  ProjectInputSourceView
} from '@shared/project-files'
import type {
  SceneCanvasAnimationCardView,
  SceneCanvasAudioCardView,
  SceneCanvasCardLayoutView,
  SceneCanvasCardView,
  SceneCanvasDocumentCardView,
  SceneCanvasEffectCardView,
  SceneCanvasImageCardView,
  SceneCanvasPromptCardView,
  SceneCanvasRelationView,
  SceneCanvasSourceCardView,
  SceneCanvasVideoCardView,
  SceneCanvasViewportView
} from '@shared/scene-canvas'
import type { FailureState } from '../../feedback/failure'

export const FIRST_SCENE_LABEL = '当前场景'

export const SOURCE_DRAG_MIME = 'application/x-opengalgame-source'
export const HISTORY_LIMIT = 40

export type SessionCard = SceneCanvasCardView
export type SessionRelation = SceneCanvasRelationView
export type SessionCardLayout = SceneCanvasCardLayoutView
export type SessionViewport = SceneCanvasViewportView
export type SessionSourceCard = SceneCanvasSourceCardView
export type SessionDocumentCard = SceneCanvasDocumentCardView
export type SessionImageCard = SceneCanvasImageCardView
export type SessionAudioCard = SceneCanvasAudioCardView
export type SessionVideoCard = SceneCanvasVideoCardView
export type SessionPromptCard = SceneCanvasPromptCardView
export type SessionFieldCard = SceneCanvasAnimationCardView | SceneCanvasEffectCardView
export type SessionCardKind = SessionCard['kind']

export type InputSourceDragPayload = {
  projectId: string
  sourceId: string
}

export type WorkspaceLoadStatus = 'idle' | 'loading' | 'ready' | 'empty' | 'failed'

export type WorkbenchSaveState =
  | 'idle'
  | 'dirty'
  | 'saving'
  | 'saved'
  | 'unsaved'
  | 'committedUnsubmitted'
  | 'unverified'
  | 'failed'

export type SessionSnapshot = {
  cards: SessionCard[]
  relations: SessionRelation[]
  viewport: SessionViewport
}

export type WorkbenchSessionIdentity = {
  projectId: string
  projectName: string
  sceneId: string
  canvasId: string
  sceneLabel: string
}

export type PromptReferenceAlert = {
  message: string
  cardId?: string
}

export type WorkbenchSessionState = WorkbenchSessionIdentity & {
  catalogStatus: WorkspaceLoadStatus
  catalogError: FailureState | null
  sources: readonly ProjectInputSourceSummaryView[]
  sourceDetails: Readonly<Record<string, ProjectInputSourceView>>
  arrangementStatus: WorkspaceLoadStatus
  arrangementError: FailureState | null
  inspectionDiagnostics: readonly ProjectFileDiagnosticView[]
  cards: SessionCard[]
  relations: SessionRelation[]
  selectedCardId: string | null
  viewport: SessionViewport
  documentLayerCardId: string | null
  baseline: SessionSnapshot | null
  past: SessionSnapshot[]
  future: SessionSnapshot[]
  saveState: WorkbenchSaveState
  saveError: FailureState | null
  promptReferenceAlert: PromptReferenceAlert | null
  pageBlocked: boolean
  revision: number
  structuralRevision: number
  cardEditRevisions: Readonly<Record<string, number>>
  layoutRevisions: Readonly<Record<string, number>>
  viewportRevision: number
}
