import { installedPackageVersion } from '@main/webgal/compatibility/WebgalCompatibilityProfile'
import { webgalBoolean } from '@main/webgal/compatibility/WebgalCommandArguments'
import type { SceneArtifactGateway } from '@main/scenes/generation/contracts'
import type {
  SceneGenerationCandidate,
  SceneGenerationExecution,
  SceneGenerationStatement,
  SceneSyntaxContractIssue
} from '@main/scenes/generation/state'
import type {
  EditSceneGenerationCandidateInput,
  SceneGenerationInputs
} from '@shared/sceneGenerationRequest'
import type { SceneSourceReaderGateway } from '@main/scenes/SceneSourceReaderGateway'
import type { SceneScriptParserGateway } from '@main/scenes/SceneScriptParserGateway'
import type {
  ParsedSceneSentence,
  SceneArgumentValue,
  SceneParseDiagnostic
} from '@main/scenes/ParsedScene'
import type { SceneAssetReferenceGateway } from '@main/scenes/SceneAssetReferenceGateway'
import type { SceneAssetCategory } from '@main/scenes/SceneAssetReference'
import type { SceneGenerationDomain } from '@main/scenes/generation/run/domain'
import { toDomainRequest } from '@main/scenes/generation/policies'
import { AppException } from '@common/errors/AppException'
import { ErrorCodes } from '@common/errors/ErrorCodes'
import { AiProjectFileSystem } from '@infrastructure/ai/AiProjectFileSystem'
import { readCommitFiles } from '@main/git/gitTree'
import { projectAssetRelativePaths } from '@main/webgal/assetPath'
import { assetCategoriesAllowedByCommand } from '@main/scenes/generation/run/validation'
import { enrichMissingAssetDiagnostics } from '@main/scenes/generation/run/missingAssetDiagnostics'
export function selectAuthorizedAsset(
  assets: SceneGenerationInputs['assets'],
  reference: { kind: string; rawReference: string; relativePath?: string },
  command: string
): SceneGenerationInputs['assets'][number] | undefined {
  const located = assets.filter(
    (asset) =>
      projectAssetRelativePaths(reference.kind, reference.rawReference).includes(
        asset.relativePath
      ) && asset.relativePath === reference.relativePath
  )
  const allowed = assetCategoriesAllowedByCommand(command)
  if (!allowed) return located[0]
  return located.find((asset) => allowed.includes(asset.category))
}

export class WebGalSceneArtifactGateway implements SceneArtifactGateway {
  constructor(
    private readonly files: AiProjectFileSystem,
    private readonly reader: SceneSourceReaderGateway,
    private readonly parser: SceneScriptParserGateway,
    private readonly references: SceneAssetReferenceGateway,
    private readonly domain: SceneGenerationDomain
  ) {}

  async writeCandidateFiles(
    execution: SceneGenerationExecution,
    request: EditSceneGenerationCandidateInput
  ): Promise<{ candidateSnapshotId: string }> {
    if (request.candidateSnapshotId !== execution.candidateSnapshotId)
      throw new AppException({ code: ErrorCodes.operationConflict, msg: '候选内容已变化' })
    const allowed = `${execution.source.sceneDirectory}/${execution.source.entryFile}`
    if (!request.files.length || request.files.some((file) => file.relativePath !== allowed))
      throw new AppException({ code: ErrorCodes.forbidden, msg: '文件不在本次候选脚本写入范围' })
    await this.verifyRevision(execution, request.candidateSnapshotId)
    const workspace = this.files.locateWorkspace(execution)
    const original = await this.files.readFile(workspace, allowed)
    try {
      for (const file of request.files)
        await this.files.writeFile(workspace, file.relativePath, Buffer.from(file.content, 'utf8'))
      return await this.saveCandidateRevision(execution)
    } catch (error) {
      try {
        await this.files.writeFile(workspace, allowed, original.bytes)
      } catch (rollbackError) {
        throw new AppException({
          code: ErrorCodes.internalError,
          msg: '候选编辑失败且原内容未能恢复，已保留修订依据',
          cause: new AggregateError([error, rollbackError])
        })
      }
      throw error
    }
  }

  async saveCandidateRevision(
    execution: SceneGenerationExecution
  ): Promise<{ candidateSnapshotId: string }> {
    const result = await this.files.saveRevision(this.files.locateWorkspace(execution))
    return { candidateSnapshotId: result.revisionId }
  }

  async readCandidate(
    execution: SceneGenerationExecution,
    candidateSnapshotId: string
  ): Promise<SceneGenerationCandidate> {
    await this.verifyRevision(execution, candidateSnapshotId)
    const workspace = this.files.locateWorkspace(execution)
    const entryFile = `${execution.source.sceneDirectory}/${execution.source.entryFile}`
    const snapshot = await this.reader.readSceneSource({
      projectRoot: workspace.rootDirectory,
      entryFile
    })
    const parsed = this.parser.parseSceneScript(snapshot, undefined, {
      syntaxContract: 'generated-candidate'
    })
    const references = await this.references.checkSceneAssetReferences(snapshot, parsed)
    const sentences = parsed.sentences.filter((sentence) => !sentence.isLineBreakHolder)
    const uses = sentences.map((sentence) =>
      references
        .filter((reference) =>
          sentence.assets.some(
            (asset) =>
              asset.line === reference.sourceLine && asset.rawReference === reference.rawReference
          )
        )
        .map((reference) => {
          const asset = selectAuthorizedAsset(
            execution.inputSnapshot.assets,
            reference,
            sentence.command
          )
          return {
            category: asset?.category ?? categoryOfReferenceKind(reference.kind),
            outcome:
              reference.status === 'present'
                ? asset
                  ? ('matched' as const)
                  : ('unauthorized' as const)
                : reference.status,
            assetId: asset?.assetId,
            reference: reference.rawReference,
            line: reference.sourceLine + 1
          }
        })
    )
    const statements = sentences.map((sentence, index) => {
      const contract = generationContractFact(parsed.diagnostics, sentence)
      return {
        sequence: index,
        command: sentence.command,
        commandRecognition:
          contract?.issue === 'unknown-command' ||
          parsed.diagnostics.some(
            (item) =>
              item.kind === 'unknown-command' &&
              item.range?.startLine === sentence.sourceRange.startLine
          )
            ? ('unknown' as const)
            : ('recognized' as const),
        argumentRecognition: parsed.diagnostics.some(
          (item) =>
            item.kind === 'invalid-argument' &&
            item.range?.startLine === sentence.sourceRange.startLine
        )
          ? ('invalid' as const)
          : ('recognized' as const),
        content: sentence.rawContent,
        assetUses: uses[index],
        syntaxContract: 'generated-candidate' as const,
        ...(contract ? { contractIssue: contract.issue, contractMessage: contract.message } : {}),
        ...statementSemantics(sentence, sentences)
      }
    })
    const artifact = {
      scene: { projectId: execution.projectId, sceneId: execution.sceneId },
      hasEntry: true,
      statements
    }
    const report = enrichMissingAssetDiagnostics(
      this.domain.validateArtifact(
        artifact,
        toDomainRequest(execution, {
          baselineState: 'unchanged',
          lockState: execution.baseline.lockState
        })
      ),
      execution.inputSnapshot.assets
    )
    return {
      candidateSnapshotId,
      artifact,
      assetChanges: [],
      preview: {
        entryFile,
        files: snapshot.files
          .filter((file) => file.kind !== 'metadata')
          .map((file) => file.relativePath),
        parserVersion: installedPackageVersion('webgal-parser'),
        commandLocations: sentences.map((sentence, sequence) => ({
          sequence,
          filePath: entryFile,
          line: sentence.sourceRange.startLine + 1,
          engineSentenceIndex: sentence.engineSentenceIndex
        })),
        assetLocations: uses.flatMap((items, sequence) =>
          items
            .filter((item) => item.assetId)
            .map((item) => ({
              assetId: item.assetId!,
              relativePath: execution.inputSnapshot.assets.find(
                (asset) => asset.assetId === item.assetId
              )!.relativePath,
              sequence
            }))
        ),
        validationReport: report
      }
    }
  }

  async verifyRevision(
    execution: SceneGenerationExecution,
    candidateSnapshotId: string
  ): Promise<void> {
    const workspace = this.files.locateWorkspace(execution)
    const revisionFiles = await readCommitFiles(
      { gitdir: workspace.revisionGitDir },
      candidateSnapshotId
    )
    const paths = await this.files.listFiles(workspace)
    if (paths.length !== revisionFiles.length)
      throw new AppException({
        code: ErrorCodes.operationConflict,
        msg: '候选文件与已保存修订不一致'
      })
    for (const file of revisionFiles) {
      const actual = await this.files.readFile(workspace, file.relativePath)
      if (!Buffer.from(actual.bytes).equals(Buffer.from(file.bytes)))
        throw new AppException({
          code: ErrorCodes.operationConflict,
          msg: '候选内容在校验后发生变化'
        })
    }
  }
}

function categoryOfReferenceKind(kind: string): SceneAssetCategory {
  if (kind === 'video') return 'video'
  if (kind === 'bgm' || kind === 'vocal') return 'audio'
  return 'image'
}

function generationContractFact(
  diagnostics: readonly SceneParseDiagnostic[],
  sentence: ParsedSceneSentence
): { issue: SceneSyntaxContractIssue; message: string } | undefined {
  const diagnostic = diagnostics.find(
    (item) =>
      (item.kind === 'unknown-command' || item.kind === 'unsupported-dialogue') &&
      item.range?.startLine === sentence.sourceRange.startLine
  )
  if (
    !diagnostic ||
    (diagnostic.kind !== 'unknown-command' && diagnostic.kind !== 'unsupported-dialogue')
  )
    return undefined
  return { issue: diagnostic.kind, message: diagnostic.message }
}

function statementSemantics(
  sentence: ParsedSceneSentence,
  sentences: readonly ParsedSceneSentence[]
): Pick<
  SceneGenerationStatement,
  'dialogueSpeaker' | 'automaticAdvance' | 'waitsForPlayer' | 'skipped' | 'jumpTarget'
> {
  const automaticAdvance = webgalBoolean(argumentValue(sentence, 'next')) === true
  const skipped = constantFalseWhen(sentence)
  const jumpTarget = skipped ? undefined : staticJumpTarget(sentence, sentences)
  const scheduling = {
    automaticAdvance,
    waitsForPlayer: !automaticAdvance && !skipped && jumpTarget === undefined,
    ...(skipped ? { skipped: true as const } : {}),
    ...(jumpTarget === undefined ? {} : { jumpTarget })
  }
  if (sentence.command !== 'say') return scheduling
  const speaker = sentence.arguments.find((arg) => arg.key === 'speaker')
  const cleared = webgalBoolean(argumentValue(sentence, 'clear')) === true
  return {
    ...scheduling,
    dialogueSpeaker: cleared
      ? 'cleared'
      : speaker
        ? speaker.value === 0 && speaker.originalValue === ''
          ? 'numeric-zero'
          : String(speaker.value).trim() === ''
            ? 'cleared'
            : 'explicit'
        : sentence.commandRaw === 'say'
          ? 'implicit'
          : 'inherited'
  }
}

function argumentValue(sentence: ParsedSceneSentence, key: string): SceneArgumentValue | undefined {
  return sentence.arguments.find((argument) => argument.key === key)?.value
}

function constantFalseWhen(sentence: ParsedSceneSentence): boolean {
  const value = argumentValue(sentence, 'when')
  if (value === false) return true
  return typeof value === 'string' && value.trim() === 'false'
}

function staticJumpTarget(
  sentence: ParsedSceneSentence,
  sentences: readonly ParsedSceneSentence[]
): number | undefined {
  if (sentence.command !== 'jumpLabel') return undefined
  const name = sentence.content.trim()
  if (name === '') return undefined
  const index = sentences.findIndex(
    (item) => item.command === 'label' && item.content.trim() === name
  )
  return index < 0 ? undefined : index
}
