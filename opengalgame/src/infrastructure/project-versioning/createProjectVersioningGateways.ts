import { realGitEffects, type GitEffects } from '@infrastructure/git/gitEffects'
import type {
  VersionContentGateway,
  VersionHistoryGateway,
  VersionOperationRecordGateway,
  VersionOperationRecordReadPort,
  VersionTransactionGateway
} from '@main/project-versioning/contracts'

import { FileVersionContentGateway } from '@main/project-versioning/content'
import { FileVersionHistoryGateway } from '@main/project-versioning/historyStore'
import { FileVersionOperationRecordGateway } from '@main/project-versioning/records/FileVersionOperationRecordGateway'
import { GitVersionTransactionGateway } from '@main/project-versioning/transaction/GitVersionTransactionGateway'

export function createProjectVersioningGateways(
  userDirectory: string,
  effects: GitEffects = realGitEffects
): {
  transactions: VersionTransactionGateway
  records: VersionOperationRecordGateway & VersionOperationRecordReadPort
  content: VersionContentGateway
  history: VersionHistoryGateway
} {
  return {
    transactions: new GitVersionTransactionGateway(userDirectory, effects),
    records: new FileVersionOperationRecordGateway(userDirectory),
    content: new FileVersionContentGateway(userDirectory),
    history: new FileVersionHistoryGateway(userDirectory)
  }
}
