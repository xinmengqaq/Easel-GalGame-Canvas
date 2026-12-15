import { randomUUID } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'

import { AppException } from '@common/errors/AppException'
import type { SecretCipher } from '@main/security/SecretCipher'
import {
  deleteJsonDocument,
  mapStorageFailure,
  readJsonDocument,
  writeJsonDocument,
  type StorageFailure
} from '@main/storage/jsonDocument'
import { parseUnknownValue } from '@main/validation/parseUnknownValue'
import type { ConnectionSettingsGateway } from '@main/connections/ConnectionSettingsGateway'
import { ConnectionErrorCodes, type ConnectionSettings } from '@shared/connections'
import type {
  ConnectionAccess,
  ConnectionExtension,
  ConnectionSettingsInfo
} from '@main/connections/ConnectionSettings'

const CONNECTION_MODELS_FILE_NAME = 'models.json'
const CONNECTION_CREDENTIALS_FILE_NAME = 'credentials.json'

const providerIdSchema = z.enum(['openai-compatible', 'anthropic'])
const connectionSettingsDocumentSchema = z.strictObject({
  providerId: providerIdSchema,
  baseUrl: z.string(),
  model: z.string(),
  contextWindow: z.number().int().positive(),
  maxOutputTokens: z.number().int().positive(),
  temperature: z.number().min(0).max(1).optional(),
  topP: z.number().min(0).max(1).optional(),
  revision: z.string().uuid()
})
const connectionCredentialsDocumentSchema = z.strictObject({
  providerId: providerIdSchema,
  baseUrl: z.string(),
  revision: z.string().uuid(),
  encryptedKey: z.string().min(1),
  encryptedExtension: z.string().min(1).optional()
})

type ConnectionSettingsDocument = z.infer<typeof connectionSettingsDocumentSchema>
type ConnectionCredentialsDocument = z.infer<typeof connectionCredentialsDocumentSchema>

type StoredExtension =
  | { readonly status: 'none' }
  | { readonly status: 'ready'; readonly extension: ConnectionExtension }
  | { readonly status: 'unreadable'; readonly cause: unknown }

const technicalFailure = {
  diskFull: { code: ConnectionErrorCodes.settingsSaveFailed, msg: '磁盘空间不足' },
  notWritable: {
    code: ConnectionErrorCodes.settingsSaveFailed,
    msg: '保存位置不可访问或不可写'
  }
}
const saveFailure: StorageFailure = {
  code: ConnectionErrorCodes.settingsSaveFailed,
  msg: '连接设置保存失败',
  ...technicalFailure
}
const readFailure: StorageFailure = {
  code: ConnectionErrorCodes.settingsSaveFailed,
  msg: '连接设置读取失败',
  ...technicalFailure
}
const credentialReadFailure: StorageFailure = {
  code: ConnectionErrorCodes.credentialStoreFailed,
  msg: '连接设置读取失败',
  ...technicalFailure
}

function belongsToModels(
  credentials: ConnectionCredentialsDocument,
  models: ConnectionSettingsDocument
): boolean {
  return (
    credentials.providerId === models.providerId &&
    credentials.baseUrl === models.baseUrl &&
    credentials.revision === models.revision
  )
}

function isDamagedCredentials(error: unknown): boolean {
  if (
    !(error instanceof AppException) ||
    error.code !== ConnectionErrorCodes.credentialStoreFailed
  ) {
    return false
  }
  return error.cause === undefined || error.cause instanceof SyntaxError
}

function visibleSettings(
  models: ConnectionSettingsDocument
): Omit<ConnectionSettingsDocument, 'revision'> {
  return {
    providerId: models.providerId,
    baseUrl: models.baseUrl,
    model: models.model,
    contextWindow: models.contextWindow,
    maxOutputTokens: models.maxOutputTokens,
    temperature: models.temperature,
    topP: models.topP
  }
}

export class EncryptedConnectionSettingsGateway implements ConnectionSettingsGateway {
  constructor(
    private readonly userDirectory: string,
    private readonly cipher: SecretCipher,
    private readonly documents = {
      models: CONNECTION_MODELS_FILE_NAME,
      credentials: CONNECTION_CREDENTIALS_FILE_NAME
    }
  ) {}

  async getSummary(): Promise<ConnectionSettings | null> {
    const models = await this.readModels()
    if (!models) return null
    const credentials = await this.readCredentials()
    if (!credentials || !belongsToModels(credentials, models))
      return { ...visibleSettings(models), hasApiKey: false, hasExtension: false }
    return {
      ...visibleSettings(models),
      hasApiKey: true,
      hasExtension: this.readStoredExtension(credentials).status === 'ready'
    }
  }

  async loadAccess(): Promise<ConnectionAccess | null> {
    const bound = await this.readBoundCredentials()
    if (bound === null) return null
    return {
      providerId: bound.credentials.providerId,
      baseUrl: bound.credentials.baseUrl,
      apiKey: this.decryptApiKey(bound.credentials)
    }
  }

  async loadExtension(): Promise<ConnectionExtension | null> {
    const bound = await this.readBoundCredentials()
    if (bound === null) return null
    const stored = this.readStoredExtension(bound.credentials)
    return stored.status === 'ready' ? stored.extension : null
  }

  async loadSettings(): Promise<ConnectionSettingsInfo | null> {
    const bound = await this.readBoundCredentials()
    if (bound === null) return null
    const apiKey = this.decryptApiKey(bound.credentials)
    const stored = this.readStoredExtension(bound.credentials)
    if (stored.status === 'unreadable') throw unreadableExtensionFailure(stored.cause)
    return {
      ...visibleSettings(bound.models),
      apiKey,
      ...(stored.status === 'ready' ? { extension: stored.extension } : {})
    }
  }

  async saveSettings(settings: ConnectionSettingsInfo): Promise<ConnectionSettings> {
    let encryptedKey: string
    let encryptedExtension: string | undefined
    try {
      encryptedKey = this.cipher.encrypt(settings.apiKey).toString('base64')
      encryptedExtension =
        settings.extension === undefined
          ? undefined
          : this.cipher.encrypt(JSON.stringify(settings.extension)).toString('base64')
    } catch (error) {
      throw new AppException({
        code: ConnectionErrorCodes.credentialStoreFailed,
        msg: '无法安全保存密钥，原设置保持不变',
        cause: error
      })
    }
    const revision = randomUUID()
    const models: ConnectionSettingsDocument = {
      providerId: settings.providerId,
      baseUrl: settings.baseUrl,
      model: settings.model,
      contextWindow: settings.contextWindow,
      maxOutputTokens: settings.maxOutputTokens,
      temperature: settings.temperature,
      topP: settings.topP,
      revision
    }
    const previousCredentials = await this.readCredentialsBytes()
    try {
      await writeJsonDocument(
        this.credentialsFile,
        {
          providerId: settings.providerId,
          baseUrl: settings.baseUrl,
          revision,
          encryptedKey,
          ...(encryptedExtension === undefined ? {} : { encryptedExtension })
        } satisfies ConnectionCredentialsDocument,
        saveFailure
      )
      await writeJsonDocument(this.modelsFile, models, saveFailure)
    } catch (error) {
      await this.restoreCredentials(previousCredentials, error)
      throw error
    }
    return {
      ...visibleSettings(models),
      hasApiKey: true,
      hasExtension: encryptedExtension !== undefined
    }
  }

  private get modelsFile(): string {
    return join(this.userDirectory, this.documents.models)
  }

  private get credentialsFile(): string {
    return join(this.userDirectory, this.documents.credentials)
  }

  private async readModels(): Promise<ConnectionSettingsDocument | null> {
    const value = await readJsonDocument(this.modelsFile, readFailure)
    if (value === null) return null
    return parseUnknownValue(
      connectionSettingsDocumentSchema,
      value,
      ConnectionErrorCodes.invalidConnectionConfig,
      '已保存的连接配置损坏'
    )
  }

  private async readBoundCredentials(): Promise<{
    models: ConnectionSettingsDocument
    credentials: ConnectionCredentialsDocument
  } | null> {
    const models = await this.readModels()
    if (!models) return null
    const credentials = await this.readCredentials()
    if (!credentials || !belongsToModels(credentials, models)) return null
    return { models, credentials }
  }

  private decryptApiKey(credentials: ConnectionCredentialsDocument): string {
    try {
      return this.cipher.decrypt(Buffer.from(credentials.encryptedKey, 'base64'))
    } catch (error) {
      throw new AppException({
        code: ConnectionErrorCodes.credentialStoreFailed,
        msg: '无法安全读取密钥，请重新填写',
        cause: error
      })
    }
  }

  private readStoredExtension(credentials: ConnectionCredentialsDocument): StoredExtension {
    if (credentials.encryptedExtension === undefined) return { status: 'none' }
    try {
      return {
        status: 'ready',
        extension: parseStoredExtension(
          this.cipher.decrypt(Buffer.from(credentials.encryptedExtension, 'base64'))
        )
      }
    } catch (error) {
      return { status: 'unreadable', cause: error }
    }
  }

  private async readCredentials(): Promise<ConnectionCredentialsDocument | null> {
    try {
      const value = await readJsonDocument(this.credentialsFile, credentialReadFailure)
      if (value === null) return null
      return parseUnknownValue(
        connectionCredentialsDocumentSchema,
        value,
        ConnectionErrorCodes.credentialStoreFailed,
        '已保存的密钥损坏'
      )
    } catch (error) {
      if (isDamagedCredentials(error)) return null
      throw error
    }
  }

  private async readCredentialsBytes(): Promise<string | null> {
    try {
      return await readFile(this.credentialsFile, 'utf8')
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
      throw mapStorageFailure(error, saveFailure)
    }
  }

  private async restoreCredentials(previous: string | null, error: unknown): Promise<void> {
    try {
      if (previous === null) {
        await deleteJsonDocument(this.credentialsFile, saveFailure)
        return
      }
      await writeFile(this.credentialsFile, previous, { flush: true })
    } catch (restoreError) {
      throw new AppException({
        code: ConnectionErrorCodes.settingsSaveFailed,
        msg: '连接设置保存失败',
        cause: new AggregateError([error, restoreError], '连接设置保存与恢复失败')
      })
    }
  }
}

function unreadableExtensionFailure(cause: unknown): AppException {
  return new AppException({
    code: ConnectionErrorCodes.credentialStoreFailed,
    msg: '无法安全读取扩展请求配置，请重新填写',
    cause
  })
}

function parseStoredExtension(value: string): ConnectionExtension {
  const parsed: unknown = JSON.parse(value)
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed))
    throw new TypeError('已保存的扩展请求配置不是 JSON 对象')
  return parsed as ConnectionExtension
}
