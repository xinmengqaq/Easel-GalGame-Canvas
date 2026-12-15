export type ConnectionExtensionInput =
  { kind: 'keep' } | { kind: 'set'; value: string } | { kind: 'clear' }

export type ConnectionApiKeyInput = { kind: 'keep' } | { kind: 'replace'; value: string }

export type ConnectionSettingsInput = {
  providerId: 'openai-compatible' | 'anthropic'
  baseUrl: string
  model: string
  contextWindow: number
  maxOutputTokens: number
  temperature?: number
  topP?: number
  apiKey: ConnectionApiKeyInput
  extension?: ConnectionExtensionInput
}

export type ListModels = {
  providerId: 'openai-compatible' | 'anthropic'
  baseUrl: string
  apiKey: ConnectionApiKeyInput
  extension?: ConnectionExtensionInput
}

export type ConnectionSettings = {
  providerId: 'openai-compatible' | 'anthropic'
  baseUrl: string
  model: string
  contextWindow: number
  maxOutputTokens: number
  temperature?: number
  topP?: number
  hasApiKey: boolean
  hasExtension: boolean
}

export type ConnectionTest = {
  available: true
}

export type ModelList = {
  models: string[]
}

export const ConnectionErrorCodes = {
  invalidConnectionConfig: 1401,
  invalidApiKey: 1402,
  modelUnavailable: 1403,
  connectionTimeout: 1404,
  cannotReachModel: 1405,
  rateLimited: 1406,
  modelServiceError: 1407,
  credentialStoreFailed: 1408,
  settingsSaveFailed: 1409
} as const
