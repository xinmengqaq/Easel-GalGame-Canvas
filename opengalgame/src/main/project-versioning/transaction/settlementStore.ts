import { z } from 'zod'

import { OPERATION_ID_PATTERN } from '@shared/operationId'
import { AppException } from '@common/errors/AppException'
import { ProjectVersioningErrorCodes } from '@common/errors/ProjectVersioningErrorCodes'

import { CHANGED_AT_PATTERN } from './workRepository'
import {
  parseVersionValue,
  readVersionValue,
  versionDocumentPath,
  writeVersionValue
} from '../store'

const COMMIT_PATTERN = /^[0-9a-f]{40}$/u
const SETTLEMENT_DIRECTORY = ['opengalgame', 'version-settlements']

const settlementSchema = z.strictObject({
  formatVersion: z.literal(1),
  operationId: z.string().regex(OPERATION_ID_PATTERN),
  contentFingerprint: z.string().regex(/^[^\s]{1,256}$/u),
  outcome: z.union([
    z.strictObject({
      state: z.literal('已提交'),
      revisionRef: z.string().regex(COMMIT_PATTERN),
      changedAt: z.string().regex(CHANGED_AT_PATTERN)
    }),
    z.strictObject({
      state: z.literal('无变更'),
      revisionRef: z.string().regex(COMMIT_PATTERN),
      changedAt: z.string().regex(CHANGED_AT_PATTERN)
    }),
    z.strictObject({
      state: z.literal('已回退'),
      originalRevisionRef: z.string().regex(COMMIT_PATTERN),
      revisionRef: z.string().regex(COMMIT_PATTERN),
      changedAt: z.string().regex(CHANGED_AT_PATTERN)
    }),
    z.strictObject({ state: z.literal('未提交') })
  ])
})

export type VersionSettlement = z.infer<typeof settlementSchema>
export type SettlementWriter = (root: string, settlement: VersionSettlement) => Promise<void>

export async function readSettlement(
  root: string,
  operationId: string
): Promise<VersionSettlement | null> {
  const value = await readVersionValue(await settlementPath(root, operationId))
  if (value === null) return null
  const settlement = parseVersionValue(settlementSchema, value)
  if (settlement.operationId !== operationId) {
    throw new AppException({
      code: ProjectVersioningErrorCodes.gitQueryFailed,
      msg: '版本记录无法读取'
    })
  }
  return settlement
}

export async function writeSettlement(root: string, settlement: VersionSettlement): Promise<void> {
  parseVersionValue(settlementSchema, settlement)
  await writeVersionValue(await settlementPath(root, settlement.operationId), settlement)
}

function settlementPath(root: string, operationId: string): Promise<string> {
  return versionDocumentPath(root, SETTLEMENT_DIRECTORY, `${operationId}.json`)
}
