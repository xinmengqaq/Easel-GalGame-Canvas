import type {
  SceneGenerationInputs,
  SceneGenerationPromptScopeInput
} from '@shared/sceneGenerationRequest'
import type { SceneGenerationExecution } from '@main/scenes/generation/state'
import type { SceneGenerationInputSummary } from '@shared/sceneGenerationRender'
export const SAFE_TEXT_LIMIT = 2000

export function safeDisplayText(value: string | undefined, limit = SAFE_TEXT_LIMIT): string {
  return stripControlChars(value ?? '')
    .trim()
    .slice(0, limit)
}

function stripControlChars(value: string): string {
  let result = ''
  for (const character of value) {
    const codePoint = character.codePointAt(0) ?? 0
    if (codePoint > 0x1f && codePoint !== 0x7f) result += character
  }
  return result
}

const INPUT_DETAIL_LIMIT = 12
const INPUT_DETAIL_TITLE_LIMIT = 40
const INPUT_DETAIL_TEXT_LIMIT = 80

function clampInputDetails(items: readonly string[]): readonly string[] | undefined {
  if (items.length === 0) return undefined
  if (items.length <= INPUT_DETAIL_LIMIT) return items
  return [
    ...items.slice(0, INPUT_DETAIL_LIMIT - 1),
    `等 ${items.length - (INPUT_DETAIL_LIMIT - 1)} 项`
  ]
}

function promptScopeText(scope: SceneGenerationPromptScopeInput): string {
  if (scope.kind === 'scene') return '场景'
  if (scope.kind === 'cards') return `卡片×${scope.cardIds.length}`
  return '关系×1'
}

type InputDetailParts = { name: string; suffix?: string }

function inputDetailText(parts: InputDetailParts): string {
  return safeDisplayText(`${parts.name}${parts.suffix ?? ''}`, INPUT_DETAIL_TEXT_LIMIT)
}

function withDuplicateOrdinals(parts: readonly InputDetailParts[]): InputDetailParts[] {
  const names = new Map<string, number>()
  for (const part of parts) {
    names.set(part.name, (names.get(part.name) ?? 0) + 1)
  }
  const ordinals = new Map<string, number>()
  return parts.map((part) => {
    if ((names.get(part.name) ?? 0) < 2) return part
    const ordinal = (ordinals.get(part.name) ?? 0) + 1
    ordinals.set(part.name, ordinal)
    return { ...part, name: `${part.name} ${ordinal}` }
  })
}

function buildInputDetails(partsList: readonly InputDetailParts[]): readonly string[] | undefined {
  const visible = partsList.filter((parts) => parts.name !== '')
  return clampInputDetails(withDuplicateOrdinals(visible).map(inputDetailText))
}

function promptInputDetailParts(
  prompt: SceneGenerationInputs['prompts'][number]
): InputDetailParts {
  const title = safeDisplayText(prompt.title, INPUT_DETAIL_TITLE_LIMIT)
  const name =
    title === '' || title === safeDisplayText(prompt.id, INPUT_DETAIL_TITLE_LIMIT)
      ? '未命名提示词'
      : title
  const scopes = prompt.scopes.map(promptScopeText).join('、')
  return scopes === '' ? { name } : { name, suffix: ` · ${scopes}` }
}

function documentInputDetailParts(
  document: SceneGenerationInputs['documents'][number]
): InputDetailParts {
  return { name: safeDisplayText(document.title, INPUT_DETAIL_TITLE_LIMIT) }
}

function relationInputDetailParts(
  relation: SceneGenerationInputs['relations'][number],
  documents: SceneGenerationInputs['documents']
): InputDetailParts {
  const record = relation.record
  const recordSuffix =
    record === null ? '' : `（记录：${record.kind === 'document' ? '文档' : '提示词'}）`
  const specifiedName = safeDisplayText(relation.specificName, INPUT_DETAIL_TITLE_LIMIT)
  if (specifiedName !== '') {
    return recordSuffix === ''
      ? { name: specifiedName }
      : { name: specifiedName, suffix: recordSuffix }
  }
  if (record === null) return { name: '未命名关系' }
  if (record.kind === 'prompt') return { name: '记录：提示词' }
  const title = safeDisplayText(
    documents.find((document) => document.id === record.cardId)?.title,
    INPUT_DETAIL_TITLE_LIMIT
  )
  return title === '' ? { name: '记录：文档' } : { name: title, suffix: '（记录：文档）' }
}

export function inputSummary(execution: SceneGenerationExecution): SceneGenerationInputSummary {
  const inputs = execution.inputSnapshot
  const documents = buildInputDetails(inputs.documents.map(documentInputDetailParts))
  const prompts = buildInputDetails(inputs.prompts.map(promptInputDetailParts))
  const relations = buildInputDetails(
    inputs.relations.map((relation) => relationInputDetailParts(relation, inputs.documents))
  )
  const hasDetails = documents !== undefined || prompts !== undefined || relations !== undefined
  return {
    canvasId: inputs.canvasId,
    arrangementVersion: inputs.arrangementVersion,
    documentCount: inputs.documents.length,
    assetCount: inputs.assets.length,
    promptCount: inputs.prompts.length,
    fieldBindingCount: inputs.fieldBindings.length,
    relationCount: inputs.relations.length,
    confirmedControlCount: inputs.confirmedControls.length,
    ...(hasDetails
      ? {
          details: {
            ...(documents ? { documents } : {}),
            ...(prompts ? { prompts } : {}),
            ...(relations ? { relations } : {})
          }
        }
      : {})
  }
}
