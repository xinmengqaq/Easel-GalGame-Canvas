import { RegisteredSceneLocationResolver } from '@main/scenes/RegisteredSceneLocationResolver'
import { LocalProjectListQueryGateway } from '@main/projects/adapters/LocalProjectListQueryGateway'
import { LocalProjectStorageGateway } from '@main/projects/adapters/LocalProjectStorageGateway'

export function createRegisteredSceneLocations(
  userDirectory: string
): RegisteredSceneLocationResolver {
  return new RegisteredSceneLocationResolver(
    new LocalProjectListQueryGateway(userDirectory),
    new LocalProjectStorageGateway()
  )
}
