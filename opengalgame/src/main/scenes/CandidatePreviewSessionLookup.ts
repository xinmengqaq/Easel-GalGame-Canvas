import type { CandidatePreviewSessionRecord } from './CandidatePreviewSessionRecord'

export interface CandidatePreviewSessionLookup {
  findCandidatePreviewSession(previewSessionId: string): CandidatePreviewSessionRecord | undefined
}
