import type { ConnectionTest, ModelList } from '@shared/connections'
import type {
  ConnectionAccess,
  ConnectionExtension,
  ConnectionSettingsInfo
} from './ConnectionSettings'

export interface ModelConnectionGateway {
  testConnection(settings: ConnectionSettingsInfo): Promise<ConnectionTest>

  listModels(access: ConnectionAccess): Promise<ModelList>

  validateProviderOptions(
    providerId: ConnectionAccess['providerId'],
    extension: ConnectionExtension
  ): void
}
