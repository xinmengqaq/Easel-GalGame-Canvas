import { mkdtemp, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'

import { EncryptedConnectionSettingsGateway } from '@infrastructure/connections/EncryptedConnectionSettingsGateway'
import type { ModelConnectionGateway } from '@main/connections/ModelConnectionGateway'
import { ManageConnectionSettings } from '@main/connections/ManageConnectionSettings'
import type { SecretCipher } from '@main/security/SecretCipher'

const secret = 'recovery-secret-value'

function cipher(key: number): SecretCipher {
  return {
    encrypt: (value) =>
      Buffer.concat([Buffer.from([key]), Buffer.from(value).map((byte) => byte ^ key)]),
    decrypt: (value) => {
      if (value[0] !== key) throw new Error('decryption failed')
      return Buffer.from(value.subarray(1).map((byte) => byte ^ key)).toString('utf8')
    }
  }
}

const input = {
  providerId: 'openai-compatible' as const,
  baseUrl: 'https://service.example/v1',
  model: 'chosen',
  contextWindow: 128000,
  maxOutputTokens: 4096
}

describe('系统加密密钥更换后的连接设置恢复', () => {
  it('旧密钥读不出时保留会被拒绝且原设置不变，重新填写后直接保存成功', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'opengalgame-recovery-'))
    const model = {
      testConnection: vi.fn(async () => ({ available: true as const })),
      listModels: vi.fn(async () => ({ models: [] })),
      validateProviderOptions: vi.fn()
    }
    const createService = (secretCipher: SecretCipher): ManageConnectionSettings =>
      new ManageConnectionSettings({
        settings: new EncryptedConnectionSettingsGateway(directory, secretCipher),
        model: model as unknown as ModelConnectionGateway
      })
    await createService(cipher(0x11)).saveSettings({
      ...input,
      apiKey: { kind: 'replace', value: `old-${secret}` },
      extension: { kind: 'set', value: `{"defaultHeaders":{"x-trace":"${secret}"}}` }
    })
    const modelsPath = join(directory, 'models.json')
    const credentialsPath = join(directory, 'credentials.json')
    const originalModels = await readFile(modelsPath, 'utf8')
    const originalCredentials = await readFile(credentialsPath, 'utf8')

    // 应用改名或重装后系统加密密钥更换，旧密文不再可解。
    const service = createService(cipher(0x22))
    await expect(
      service.saveSettings({ ...input, apiKey: { kind: 'keep' } })
    ).rejects.toMatchObject({
      code: 1408,
      message: '无法安全读取密钥，请重新填写'
    })
    expect(await readFile(modelsPath, 'utf8')).toBe(originalModels)
    expect(await readFile(credentialsPath, 'utf8')).toBe(originalCredentials)

    expect(await service.getSettingsSummary()).toMatchObject({
      hasApiKey: true,
      hasExtension: false
    })
    const reentered = { ...input, apiKey: { kind: 'replace' as const, value: `new-${secret}` } }
    await service.testConnection(reentered)
    expect(model.testConnection).toHaveBeenLastCalledWith(
      expect.objectContaining({ apiKey: `new-${secret}` })
    )
    expect(model.testConnection.mock.calls.at(-1)?.[0]).not.toHaveProperty('extension')

    const summary = await service.saveSettings(reentered)
    expect(summary).toMatchObject({ hasApiKey: true, hasExtension: false })
    expect(JSON.stringify(summary)).not.toContain(secret)

    const restored = await new EncryptedConnectionSettingsGateway(
      directory,
      cipher(0x22)
    ).loadSettings()
    expect(restored).toMatchObject({ apiKey: `new-${secret}` })
    expect(restored).not.toHaveProperty('extension')
    expect(await readFile(credentialsPath, 'utf8')).not.toContain(secret)
  })

  it('重新填写密钥时沿用仍可读的扩展配置', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'opengalgame-recovery-'))
    const secretCipher = cipher(0x11)
    const model = {
      testConnection: vi.fn(async () => ({ available: true as const })),
      listModels: vi.fn(async () => ({ models: [] })),
      validateProviderOptions: vi.fn()
    }
    const service = new ManageConnectionSettings({
      settings: new EncryptedConnectionSettingsGateway(directory, secretCipher),
      model: model as unknown as ModelConnectionGateway
    })
    const extension = { defaultHeaders: { 'x-trace': secret } }
    await service.saveSettings({
      ...input,
      apiKey: { kind: 'replace', value: `old-${secret}` },
      extension: { kind: 'set', value: JSON.stringify(extension) }
    })

    await service.saveSettings({ ...input, apiKey: { kind: 'replace', value: `new-${secret}` } })
    await service.saveSettings({ ...input, model: 'next', apiKey: { kind: 'keep' } })

    expect(
      await new EncryptedConnectionSettingsGateway(directory, secretCipher).loadSettings()
    ).toMatchObject({ model: 'next', apiKey: `new-${secret}`, extension })
  })
})
