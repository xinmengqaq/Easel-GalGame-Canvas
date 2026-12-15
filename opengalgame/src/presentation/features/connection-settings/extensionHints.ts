import type { ConnectionSettingsInput } from '@shared/connections'

export function extensionProviderHint(providerId: ConnectionSettingsInput['providerId']): string {
  return providerId === 'anthropic'
    ? 'Anthropic 会保留自定义 User-Agent。'
    : 'OpenAI 兼容连接可能忽略自定义 User-Agent。'
}
