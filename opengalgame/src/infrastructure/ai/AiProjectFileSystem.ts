import {
  createCandidateWorkspace,
  discardCandidateWorkspace,
  locateCandidateWorkspace,
  type CandidateWorkspace,
  type CreateCandidateWorkspaceRequest
} from '@main/ai/candidateWorkspace'
import {
  listCandidateFiles,
  readCandidateFile,
  readCandidateText,
  writeCandidateFile,
  type CandidateFileBytes
} from '@main/ai/candidateFiles'
import {
  readCandidateRevisionFile,
  readCurrentCandidateRevision,
  readOwnedCandidateRevision,
  realCandidateEffects,
  restoreCandidateRevision,
  saveCandidateWorkspaceRevision,
  type CandidateEffects,
  type RestoreCandidateRevisionRequest
} from '@main/ai/candidateRevision'

export type { CandidateWorkspace, CreateCandidateWorkspaceRequest }
export type { CandidateFileBytes }
export type { CandidateEffects, RestoreCandidateRevisionRequest }

/**
 * 候选工作区的受保护观察入口：按本文件路径和类名取证。
 * 授权范围、拒绝条件、候选隔离和本机状态规则都在 main/ai 中，本类只保留原构造参数与调用契约。
 */
export class AiProjectFileSystem {
  constructor(
    private readonly userStateRoot: string,
    private readonly effects: CandidateEffects = realCandidateEffects
  ) {}

  locateWorkspace(identity: {
    projectId: string
    threadId: string
    operationId: string
  }): CandidateWorkspace {
    return locateCandidateWorkspace(this.userStateRoot, identity)
  }

  async createWorkspace(request: CreateCandidateWorkspaceRequest): Promise<CandidateWorkspace> {
    return createCandidateWorkspace(this.userStateRoot, request)
  }

  async readFile(workspace: CandidateWorkspace, relativePath: string): Promise<CandidateFileBytes> {
    return readCandidateFile(this.userStateRoot, workspace, relativePath)
  }

  async readText(
    workspace: CandidateWorkspace,
    relativePath: string
  ): Promise<CandidateFileBytes & { text: string }> {
    return readCandidateText(this.userStateRoot, workspace, relativePath)
  }

  async writeFile(
    workspace: CandidateWorkspace,
    relativePath: string,
    bytes: Uint8Array
  ): Promise<void> {
    return writeCandidateFile(this.userStateRoot, workspace, relativePath, bytes)
  }

  async listFiles(workspace: CandidateWorkspace, relativeDirectory = ''): Promise<string[]> {
    return listCandidateFiles(this.userStateRoot, workspace, relativeDirectory)
  }

  async saveRevision(workspace: CandidateWorkspace): Promise<{ revisionId: string }> {
    return saveCandidateWorkspaceRevision(this.userStateRoot, workspace, this.effects)
  }

  async readOwnedRevision(request: {
    projectId: string
    threadId: string
    operationId: string
    revisionId: string
  }): Promise<{ revisionId: string; parentRevisionIds: readonly string[] }> {
    return readOwnedCandidateRevision(this.userStateRoot, request)
  }

  async currentWorkspaceRevision(request: {
    projectId: string
    threadId: string
    operationId: string
  }): Promise<string | undefined> {
    return readCurrentCandidateRevision(this.userStateRoot, request)
  }

  async readRevisionFile(request: {
    projectId: string
    threadId: string
    operationId: string
    revisionId: string
    relativePath: string
  }): Promise<Uint8Array | null> {
    return readCandidateRevisionFile(this.userStateRoot, request)
  }

  async restoreRevision(request: RestoreCandidateRevisionRequest): Promise<CandidateWorkspace> {
    return restoreCandidateRevision(this.userStateRoot, request)
  }

  async discardWorkspace(workspace: CandidateWorkspace): Promise<void> {
    return discardCandidateWorkspace(this.userStateRoot, workspace)
  }
}
