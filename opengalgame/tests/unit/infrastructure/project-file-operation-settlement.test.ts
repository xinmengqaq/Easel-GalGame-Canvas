import type { ManageProjectVersioning } from '@main/project-versioning/ManageProjectVersioning'
import { describe, expect, it } from 'vitest'

import type { VersionSettlementResult } from '@main/project-versioning/types'
import { LocalProjectWorkVersionGateway } from '@main/project-files/adapters/LocalProjectWorkVersionGateway'

const project = { projectId: 'project-1', location: { directory: 'D:/works/project-1' } }

function gateway(settlement: VersionSettlementResult): LocalProjectWorkVersionGateway {
  const versioning = {
    readCallerOperation: async () => ({
      projectId: project.projectId,
      sourceModule: 'project-files',
      callerOperationId: 'op-1',
      operationId: 'version-op-1'
    }),
    readOperationSettlement: async () => ({ ...settlement, operationId: 'version-op-1' })
  } as ManageProjectVersioning
  return new LocalProjectWorkVersionGateway(versioning, async () => 'catalog-v1')
}

describe('工程文件操作事实', () => {
  it('只把确定成功和确定未提交当成可以放开的事实', async () => {
    await expect(
      gateway({ operationId: 'op-1', state: '已提交', revisionRef: 'rev-1' }).readOperation(
        project,
        'op-1'
      )
    ).resolves.toBe('committed')
    await expect(
      gateway({ operationId: 'op-1', state: '无变更', revisionRef: 'rev-1' }).readOperation(
        project,
        'op-1'
      )
    ).resolves.toBe('committed')
    await expect(
      gateway({ operationId: 'op-1', state: '未提交' }).readOperation(project, 'op-1')
    ).resolves.toBe('notCommitted')
    await expect(
      gateway({ operationId: 'op-1', state: '待核对' }).readOperation(project, 'op-1')
    ).resolves.toBe('unsettled')
    await expect(
      gateway({ operationId: 'op-1', state: '待回退', revisionRef: 'rev-1' }).readOperation(
        project,
        'op-1'
      )
    ).resolves.toBe('unsettled')
    await expect(
      gateway({
        operationId: 'op-1',
        state: '已回退',
        originalRevisionRef: 'rev-0',
        revisionRef: 'rev-1'
      }).readOperation(project, 'op-1')
    ).resolves.toBe('unsettled')
  })
})
