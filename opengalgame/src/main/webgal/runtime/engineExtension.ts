import { WEBGAL_AUDITED_VERSION } from '@main/config/WebgalVersion'

export const ENGINE_EXTENSION_SCRIPT_VERSION = '2'

export const ENGINE_EXTENSION_SCRIPT_PATH = '/__opengalgame/engine-extension.js'

export const DEFAULT_SUPPORTED_ENGINE_VERSIONS: readonly string[] = [WEBGAL_AUDITED_VERSION]

export const ENGINE_EXTENSION_STATE_KEY = '__OPENGALGAME_ENGINE_EXT__'

export interface EngineExtensionOptions {
  readonly enabled?: boolean
  readonly supportedEngineVersions?: readonly string[]
  /**
   * 受限自动开始：仅在预览运行时显式启用。
   * 页面内一次性激活落地页、语言选择和真实「开始游戏」控件，加载 start.txt；
   * 不注入剧情、不发送坐标、不抢焦点，未显式启用时保持引擎原本的标题流程。
   */
  readonly autoStart?: boolean
}

export interface EngineExtensionScriptOptions extends EngineExtensionOptions {
  readonly engineVersion: string
}

export interface EngineExtensionInjection {
  readonly html: string
  readonly injected: boolean
}

function supportedVersionsOf(options: EngineExtensionOptions): readonly string[] {
  return options.supportedEngineVersions ?? DEFAULT_SUPPORTED_ENGINE_VERSIONS
}

export function buildEngineExtensionScriptUrl(options: EngineExtensionScriptOptions): string {
  const query = new URLSearchParams()
  query.set('v', ENGINE_EXTENSION_SCRIPT_VERSION)
  query.set('engine', options.engineVersion)
  query.set('supported', supportedVersionsOf(options).join(','))
  if (options.autoStart === true) query.set('start', '1')
  return `${ENGINE_EXTENSION_SCRIPT_PATH}?${query.toString()}`
}

export function buildEngineExtensionScriptTag(options: EngineExtensionScriptOptions): string {
  return `<script src="${buildEngineExtensionScriptUrl(options)}"></script>`
}

export function injectEngineExtensionHtml(
  html: string,
  tag: string | undefined
): EngineExtensionInjection {
  if (!tag) return { html, injected: false }
  if (html.includes(ENGINE_EXTENSION_SCRIPT_PATH)) return { html, injected: false }
  const bodyCloseIndex = html.toLowerCase().lastIndexOf('</body>')
  const injectedHtml =
    bodyCloseIndex >= 0
      ? `${html.slice(0, bodyCloseIndex)}${tag}${html.slice(bodyCloseIndex)}`
      : `${html}${tag}`
  return { html: injectedHtml, injected: true }
}
