import type {
  SceneGenerationArtifact,
  SceneCandidateJudgment,
  SceneValidationReport
} from '@main/scenes/generation/state'
import type { SceneGenerationRequest } from '@main/scenes/generation/request'
import { evaluateSceneGenerationResult } from '@main/scenes/generation/interaction/evaluateResult'
import { validateSceneArtifact } from './validation'
import {
  validateSceneGenerationReply,
  type SceneGenerationAnswerFact,
  type SceneGenerationReplyCheckpoint,
  type SceneGenerationReplyExecution,
  type SceneGenerationReplyRequest,
  type SceneGenerationSelectionFact
} from '@main/scenes/generation/interaction/replyRules'
export class SceneGenerationDomain {
  validateArtifact(
    artifact: SceneGenerationArtifact,
    request: SceneGenerationRequest
  ): SceneValidationReport {
    return validateSceneArtifact(artifact, request)
  }

  evaluateResult(
    report: SceneValidationReport,
    request: SceneGenerationRequest
  ): SceneCandidateJudgment {
    return evaluateSceneGenerationResult(report, request)
  }

  validateReply(
    execution: SceneGenerationReplyExecution,
    request: SceneGenerationReplyRequest,
    checkpoint?: SceneGenerationReplyCheckpoint
  ): SceneGenerationSelectionFact | readonly SceneGenerationAnswerFact[] | undefined {
    return validateSceneGenerationReply(execution, request, checkpoint)
  }
}
