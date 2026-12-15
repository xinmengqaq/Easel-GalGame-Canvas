import type {
  ConnectionExtensionInput,
  ConnectionSettingsInput,
  ConnectionSettings,
  ConnectionTest,
  ListModels,
  ModelList
} from '@shared/connections'
import type { ConnectionSettingsGateway } from './ConnectionSettingsGateway'
import type { ModelConnectionGateway } from './ModelConnectionGateway'
import type { ConnectionExtension, ConnectionSettingsInfo } from './ConnectionSettings'
import {
  resolveConnectionAccess,
  resolveConnectionExtension,
  resolveConnectionSettings,
  type StoredConnectionAccess
} from './resolveConnectionSettings'

interface ConnectionSettingsDependencies {
  readonly settings: ConnectionSettingsGateway
  readonly model: ModelConnectionGateway
}

export class ManageConnectionSettings {
  constructor(private readonly deps: ConnectionSettingsDependencies) {}

  getSettingsSummary(): Promise<ConnectionSettings | null> {
    return this.deps.settings.getSummary()
  }

  async testConnection(request: ConnectionSettingsInput): Promise<ConnectionTest> {
    return this.deps.model.testConnection(await this.resolveSettings(request))
  }

  async saveSettings(request: ConnectionSettingsInput): Promise<ConnectionSettings> {
    return this.deps.settings.saveSettings(await this.resolveSettings(request))
  }

  async listModels(request: ListModels): Promise<ModelList> {
    const { normalized, current, currentExtension } = await this.resolveCurrent(request)
    const access = resolveConnectionAccess({ input: normalized, current })
    const extension = resolveConnectionExtension(normalized.extension, currentExtension)
    if (extension) this.deps.model.validateProviderOptions(access.providerId, extension)
    return this.deps.model.listModels(extension ? { ...access, extension } : access)
  }

  private async resolveSettings(request: ConnectionSettingsInput): Promise<ConnectionSettingsInfo> {
    const { normalized, current, currentExtension } = await this.resolveCurrent(request)
    const settings = resolveConnectionSettings({ input: normalized, current, currentExtension })
    if (settings.extension)
      this.deps.model.validateProviderOptions(settings.providerId, settings.extension)
    return settings
  }

  /**
   * 列表与完整设置都先补默认扩展，再决定是否需要读取当前连接。
   * 只读取本次请求保留的密钥或扩展；返回的 normalized 不带模型字段，列表流程不要求它们。
   */
  private async resolveCurrent<
    T extends {
      apiKey: ConnectionSettingsInput['apiKey']
      extension?: ConnectionExtensionInput
    }
  >(
    request: T
  ): Promise<{
    normalized: T & { extension: ConnectionExtensionInput }
    current: StoredConnectionAccess | null
    currentExtension: ConnectionExtension | undefined
  }> {
    const normalized = withExtension(request)
    const current = normalized.apiKey.kind === 'keep' ? await this.deps.settings.loadAccess() : null
    const storedExtension =
      normalized.extension.kind === 'keep' ? await this.deps.settings.loadExtension() : null
    return { normalized, current, currentExtension: storedExtension ?? undefined }
  }
}

function withExtension<T extends { extension?: ConnectionExtensionInput }>(
  request: T
): T & { extension: ConnectionExtensionInput } {
  return { ...request, extension: request.extension ?? { kind: 'keep' } }
}
