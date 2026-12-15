import { describe, expect, it } from 'vitest'

import {
  compareAppVersion,
  didInstallAttemptFail,
  InvalidAppVersionError,
  type UpdateInstallAttempt
} from '@main/app-update/version'

describe('应用版本比较', () => {
  it('按数值逐段比较三段版本', () => {
    expect(compareAppVersion('0.1.9', '0.1.10')).toBe(-1)
    expect(compareAppVersion('0.1.10', '0.1.9')).toBe(1)
    expect(compareAppVersion('1.2.3', '1.2.3')).toBe(0)
    expect(compareAppVersion('2.0.0', '1.99.99')).toBe(1)
    expect(compareAppVersion('0.2.0', '0.10.0')).toBe(-1)
  })

  it('超出安全整数范围的段仍按十进制位数比较', () => {
    expect(compareAppVersion('9007199254740993.0.0', '9007199254740992.0.0')).toBe(1)
    expect(compareAppVersion('1000000000000000000000.0.0', '999999999999999999999.0.0')).toBe(1)
  })

  it.each([
    '',
    '1',
    '1.2',
    '1.2.3.4',
    'v1.2.3',
    '1.2.3-beta',
    '1.2.3+build',
    '1.2.-1',
    ' 1.2.3',
    '1.2.3 '
  ])('拒绝非三段非负整数版本 %j', (version) => {
    expect(() => compareAppVersion('1.0.0', version)).toThrow(InvalidAppVersionError)
    expect(() => compareAppVersion(version, '1.0.0')).toThrow(InvalidAppVersionError)
  })
})

function attempt(fromVersion: string, toVersion: string): UpdateInstallAttempt {
  return {
    fromVersion,
    toVersion,
    attemptedAt: '2026-11-12T03:04:05.000Z'
  }
}

describe('更新安装尝试核对', () => {
  it('当前版本仍是安装前版本且目标更高时判定上次安装失败', () => {
    expect(didInstallAttemptFail('0.1.0', attempt('0.1.0', '0.1.1'))).toBe(true)
    expect(didInstallAttemptFail('0.1.9', attempt('0.1.9', '0.1.10'))).toBe(true)
  })

  it('已经达到目标版本时不报失败', () => {
    expect(didInstallAttemptFail('0.1.1', attempt('0.1.0', '0.1.1'))).toBe(false)
  })

  it('已经超过目标版本或其他版本时不报失败', () => {
    expect(didInstallAttemptFail('0.2.0', attempt('0.1.0', '0.1.1'))).toBe(false)
    expect(didInstallAttemptFail('0.0.9', attempt('0.1.0', '0.1.1'))).toBe(false)
  })

  it('目标与安装前版本相同时不报失败', () => {
    expect(didInstallAttemptFail('0.1.0', attempt('0.1.0', '0.1.0'))).toBe(false)
  })

  it('记录版本格式非法时明确抛出，不静默当作成功', () => {
    expect(() => didInstallAttemptFail('0.1.0', attempt('0.1.0', '0.1'))).toThrow()
  })
})
