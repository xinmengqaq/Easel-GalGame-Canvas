import type { CreateProject } from '@shared/projects'

export function createProjectFingerprint(request: CreateProject): string {
  return JSON.stringify({ kind: 'create', name: request.name, synopsis: request.synopsis ?? '' })
}

export function importProjectFingerprint(): string {
  return JSON.stringify({ kind: 'import' })
}
