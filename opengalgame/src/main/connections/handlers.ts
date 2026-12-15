import { z } from 'zod'

import type { AjaxResult } from '@shared/result'
import {
  type IpcRequestHandler,
  type IpcRequestAccess,
  IpcExceptionHandler,
  createRequestHandler
} from '@main/ipc'
import type { ConnectionSettings, ConnectionTest, ModelList } from '@shared/connections'
import type { ManageConnectionSettings } from './ManageConnectionSettings'


const connectionApiKeySchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('keep') }),
  z.strictObject({ kind: z.literal('replace'), value: z.string() })
])
const connectionExtensionMaxChars = 8 * 1024
const connectionExtensionSchema = z
  .discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('keep') }),
    z.strictObject({
      kind: z.literal('set'),
      value: z.string().max(connectionExtensionMaxChars)
    }),
    z.strictObject({ kind: z.literal('clear') })
  ])
  .default({ kind: 'keep' })
const connectionSettingsSchema = z.strictObject({
  providerId: z.enum(['openai-compatible', 'anthropic']),
  baseUrl: z.string(),
  model: z.string(),
  contextWindow: z.number(),
  maxOutputTokens: z.number(),
  temperature: z.number().optional(),
  topP: z.number().optional(),
  apiKey: connectionApiKeySchema,
  extension: connectionExtensionSchema
})
const listModelsSchema = z.strictObject({
  providerId: z.enum(['openai-compatible', 'anthropic']),
  baseUrl: z.string(),
  apiKey: connectionApiKeySchema,
  extension: connectionExtensionSchema
})

export class ConnectionSettingsHandlers {
  private readonly handle: IpcRequestHandler

  constructor(
    private readonly settings: ManageConnectionSettings,
    exceptions: IpcExceptionHandler
  ) {
    this.handle = createRequestHandler(exceptions)
  }

  getSettingsSummary(
    input: unknown,
    access: IpcRequestAccess
  ): Promise<AjaxResult<ConnectionSettings | null>> {
    return this.handle(z.undefined(), input, access, '操作成功', () =>
      this.settings.getSettingsSummary()
    )
  }

  testConnection(input: unknown, access: IpcRequestAccess): Promise<AjaxResult<ConnectionTest>> {
    return this.handle(connectionSettingsSchema, input, access, '连接测试成功', (request) =>
      this.settings.testConnection(request)
    )
  }

  saveSettings(
    input: unknown,
    access: IpcRequestAccess
  ): Promise<AjaxResult<ConnectionSettings>> {
    return this.handle(connectionSettingsSchema, input, access, '设置已保存', (request) =>
      this.settings.saveSettings(request)
    )
  }

  listModels(input: unknown, access: IpcRequestAccess): Promise<AjaxResult<ModelList>> {
    return this.handle(listModelsSchema, input, access, '操作成功', (request) =>
      this.settings.listModels(request)
    )
  }
}
