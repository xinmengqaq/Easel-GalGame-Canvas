import { z } from 'zod'

const text = z.string().min(1)

export const validationReportSchema = z.object({
  issues: z
    .array(
      z.object({
        code: z.enum([
          'missing-entry',
          'unknown-command',
          'unsupported-dialogue',
          'invalid-argument',
          'scene-jump',
          'option-edge',
          'condition',
          'unauthorized-asset',
          'missing-asset',
          'external-asset',
          'invalid-path',
          'purpose-mismatch',
          'identity-mismatch',
          'implicit-speaker',
          'automatic-effect-before-end',
          'missing-background',
          'missing-character',
          'scene-locked',
          'lock-unknown',
          'baseline-changed',
          'baseline-unknown'
        ]),
        message: z.string().max(500),
        sequence: z.number().int().nonnegative().optional(),
        reference: z.string().max(500).optional(),
        line: z.number().int().positive().optional(),
        nearestReference: z.string().max(500).optional(),
        nearestAssetName: z.string().max(500).optional(),
        nearestAssetPath: z.string().max(500).optional(),
        correctable: z.boolean(),
        requiresHumanDecision: z.boolean()
      })
    )
    .max(100)
})
export const failureReasonSchema = z.enum([
  'noInformationGain',
  'missingCandidateWrite',
  'outputTruncated',
  'missingStructuredResult',
  'structuredOutput',
  'modelFailure',
  'modelRejected',
  'modelAccess',
  'contextOverflow',
  'correctionsExhausted'
])
export const failureClassSchema = z.enum([
  'inputInvalid',
  'blocked',
  'modelTransient',
  'modelAuth',
  'modelRejected',
  'contextOverflow',
  'outputContract',
  'noProgress',
  'correctionsExhausted',
  'internal'
])
export const identity = {
  projectId: text,
  sceneId: text,
  operationId: text,
  threadId: text,
  branchId: text
}
export const questionOption = z.object({ id: text, label: text, description: text })
export const question = z.object({
  questionId: text,
  prompt: text,
  detail: z.string().optional(),
  options: z.array(questionOption).length(3)
})
export const questionAnswer = z.object({
  questionId: text,
  optionId: text,
  body: z.string().optional()
})
export const answerFact = z.object({
  questionId: text,
  prompt: text,
  optionId: text,
  label: text,
  description: text,
  body: text.optional()
})
export const reply = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('accept') }),
  z.object({ kind: z.literal('discard') }),
  z.object({ kind: z.literal('clarify'), body: text }),
  z.object({ kind: z.literal('revise'), body: text }),
  z.object({ kind: z.literal('select'), optionId: text, body: z.string().optional() }),
  z.object({ kind: z.literal('answers'), answers: z.array(questionAnswer).min(1).max(4) })
])
export const acceptedReply = z.object({
  projectId: text,
  sceneId: text,
  operationId: text,
  threadId: text,
  branchId: text,
  interactionId: text,
  checkpointId: text,
  candidateSnapshotId: text.optional(),
  replyId: text,
  reply,
  selection: z
    .object({
      optionId: text,
      label: text,
      description: z.string(),
      body: text.optional()
    })
    .optional(),
  selections: z.array(answerFact).min(1).max(4).optional()
})
export const usage = z.object({
  characterId: z.string().optional(),
  locationId: z.string().optional(),
  spokenLine: z.string().optional(),
  targetIds: z.array(text)
})
export const confirmedControl = z.object({
  kind: z.enum(['sceneJump', 'option', 'condition']),
  content: text,
  inputId: text
})
export const selection = z.object({
  canvasId: text,
  confirmedControls: z.array(confirmedControl)
})
export const promptScope = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('scene') }),
  z.object({ kind: z.literal('cards'), cardIds: z.array(text) }),
  z.object({ kind: z.literal('relation'), relationId: text })
])
export const promptReference = z.object({
  cardId: text,
  kind: z.enum(['document', 'image', 'audio', 'video', 'animation', 'effect']),
  displayName: text
})

export const defaultRelation = z.enum([
  'actsOn',
  'accompanies',
  'voices',
  'depicts',
  'constrains',
  'sameSubject',
  'associated'
])
export const policy = z.object({
  maxCorrections: z.number().int().nonnegative()
})
export const checkpoint = z.object({
  projectId: text,
  sceneId: text,
  threadId: text,
  branchId: text,
  checkpointId: text
})
export const sourceLocationSchema = z.object({
  projectId: text,
  sceneId: text,
  projectRoot: text,
  sceneDirectory: text,
  entryFile: text
})
export const operationState = z.enum([
  'pending',
  'running',
  'waiting',
  'committing',
  'interrupted',
  'cancelling',
  'succeeded',
  'failed',
  'cancelled'
])
export const operationStep = z.enum([
  'preparing',
  'generating',
  'reading',
  'validating',
  'correcting',
  'converting',
  'committing',
  'rollingBack'
])

export const assetCategory = z.enum(['image', 'audio', 'video'])

export const inputsSchema = z.object({
  canvasId: text,
  arrangementVersion: text,
  assets: z.array(
    z.object({
      assetId: text,
      sourceId: text,
      name: text,
      relativePath: text,
      category: assetCategory,
      description: z.string(),
      usage
    })
  ),
  documents: z.array(
    z.object({
      id: text,
      sourceId: text,
      title: text,
      summary: z.string(),
      body: text,
      topics: z.array(text),
      usage
    })
  ),
  prompts: z.array(
    z.object({
      id: text,
      title: text,
      body: text,
      scopes: z.array(promptScope).min(1),
      references: z.array(promptReference).optional().default([]),
      usage
    })
  ),
  fieldBindings: z.array(
    z.object({
      cardId: text,
      kind: z.enum(['animation', 'effect']),
      command: z.string().nullable(),
      name: z.string().nullable(),
      usage
    })
  ),
  relations: z.array(
    z.object({
      relationId: text,
      fromCardId: text,
      toCardId: text,
      defaultRelation,
      specificName: z.string(),
      record: z.union([
        z.object({ kind: z.literal('document'), cardId: text, sourceId: text }),
        z.object({ kind: z.literal('prompt'), cardId: text }),
        z.null()
      ])
    })
  ),
  confirmedControls: z.array(confirmedControl)
})
export const preview = z.object({
  entryFile: text,
  files: z.array(text),
  parserVersion: text,
  commandLocations: z.array(
    z.object({
      sequence: z.number(),
      filePath: text,
      line: z.number(),
      engineSentenceIndex: z.number()
    })
  ),
  assetLocations: z.array(z.object({ assetId: text, relativePath: text, sequence: z.number() })),
  validationReport: z.object({
    issues: z.array(
      z.object({
        code: text,
        message: text,
        sequence: z.number().optional(),
        reference: z.string().max(500).optional(),
        line: z.number().int().positive().optional(),
        nearestReference: z.string().max(500).optional(),
        nearestAssetName: z.string().max(500).optional(),
        nearestAssetPath: z.string().max(500).optional(),
        correctable: z.boolean(),
        requiresHumanDecision: z.boolean()
      })
    )
  })
})
