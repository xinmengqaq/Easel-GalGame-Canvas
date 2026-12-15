import type {
  ProjectFileOperationRecovery,
  ProjectFileOperationSettlementResult,
  ReadProjectFileOperation,
  RecoverProjectFileOperations
} from '@shared/project-files'
import { AppException } from '@common/errors/AppException'
import { ErrorCodes } from '@common/errors/ErrorCodes'
import {
  type ProjectFilesApplicationDependencies,
  locateProject,
  requireFileOperations
} from './projectFileContext'

export async function readProjectFileOperation(
  deps: ProjectFilesApplicationDependencies,
  request: ReadProjectFileOperation
): Promise<ProjectFileOperationSettlementResult> {
  const project = await locateProject(deps, request.projectId)
  const operations = requireFileOperations(deps)
  const [settlement, linked] = await Promise.all([
    operations.versions.readOperation(project, request.operationId),
    operations.versions.hasOperationLink(project, request.operationId)
  ])
  return { operationId: request.operationId, settlement, linked }
}

export async function recoverProjectFileOperations(
  deps: ProjectFilesApplicationDependencies,
  request: RecoverProjectFileOperations
): Promise<readonly ProjectFileOperationRecovery[]> {
  const project = await locateProject(deps, request.projectId)
  const operations = requireFileOperations(deps)
  const resolved = await operations.versions.resolveCallerOperations(project, request.operationIds)
  return resolved.map((item) => ({
    operationId: item.callerOperationId,
    state: item.state
  }))
}

export async function recoverProjectFiles(
  deps: ProjectFilesApplicationDependencies,
  projectId: string
): Promise<void> {
  const project = await locateProject(deps, projectId)
  const versions = deps.versions
  if (!versions) {
    throw new AppException({
      code: ErrorCodes.invalidConfig,
      msg: '工程文件版本能力未装配'
    })
  }
  await versions.recoverProject(project)
}
