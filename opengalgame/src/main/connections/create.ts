import { PiModelConnectionGateway } from '@main/ai/pi/PiModelConnectionGateway'
import { PiModelFactory } from '@main/ai/pi/PiModelFactory'
import { EncryptedConnectionSettingsGateway } from '@infrastructure/connections/EncryptedConnectionSettingsGateway'
import type { ConnectionSettingsGateway } from '@main/connections/ConnectionSettingsGateway'
import { ManageConnectionSettings } from '@main/connections/ManageConnectionSettings'
import type { SecretCipher } from '@main/security/SecretCipher'

export interface ConnectionSettingsBundle {
  readonly service: ManageConnectionSettings
  readonly store: ConnectionSettingsGateway
}

interface ConnectionSettingsOptions {
  readonly userDirectory: string
  readonly cipher: SecretCipher
  readonly timeoutMs: number
  readonly documents?: {
    readonly models: string
    readonly credentials: string
  }
}

export function createConnectionSettings(
  options: ConnectionSettingsOptions
): ConnectionSettingsBundle {
  const store = new EncryptedConnectionSettingsGateway(
    options.userDirectory,
    options.cipher,
    options.documents
  )
  const model = new PiModelConnectionGateway(
    new PiModelFactory(() => store.loadSettings()),
    options.timeoutMs
  )
  return {
    service: new ManageConnectionSettings({ settings: store, model }),
    store
  }
}
