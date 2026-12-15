import type { ParsedScene, SceneCommandDeclaration, SceneScriptParseOptions } from './ParsedScene'
import type { SceneSourceSnapshot } from './SceneSourceSnapshot'

export interface SceneScriptParserGateway {
  parseSceneScript(
    snapshot: SceneSourceSnapshot,
    relativePath?: string,
    options?: readonly SceneCommandDeclaration[] | SceneScriptParseOptions
  ): ParsedScene
}
