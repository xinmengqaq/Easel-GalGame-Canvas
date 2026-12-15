import type { ConnectionSettings } from '@shared/connections'
import type {
  ConnectionAccess,
  ConnectionExtension,
  ConnectionSettingsInfo
} from './ConnectionSettings'

export interface ConnectionSettingsGateway {
  getSummary(): Promise<ConnectionSettings | null>

  loadAccess(): Promise<ConnectionAccess | null>

  loadExtension(): Promise<ConnectionExtension | null>

  loadSettings(): Promise<ConnectionSettingsInfo | null>

  saveSettings(settings: ConnectionSettingsInfo): Promise<ConnectionSettings>
}
