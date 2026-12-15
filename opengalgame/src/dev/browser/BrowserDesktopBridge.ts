import type { DesktopBridge } from '@client/DesktopBridge'

import { createFixtureDesktopBridge } from '@dev/fixtures/desktopBridge'
import { createDevDesktopBridge } from './devDesktopBridge'
import { usesRealProjectFiles } from './devTransport'

export function createBrowserDesktopBridge(): DesktopBridge {
  const search = new URLSearchParams(window.location.search)
  return usesRealProjectFiles(search)
    ? createDevDesktopBridge(search)
    : createFixtureDesktopBridge(search)
}
