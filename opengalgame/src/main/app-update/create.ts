import type { LoggerGateway } from '@main/logging/LoggerGateway'
import { AppUpdate, type UpdateRelease } from './app-update'
import { ElectronUpdater } from './electron-updater'
import { InstallAttemptStore, recoverPreviousInstallFailure } from './install-attempt'
import { MultiSourceUpdater, launchSilentInstaller } from './multi-source-updater'

/**
 * 更新来源装配：优先多源来源（镜像前缀 + GitHub 官源兜底），
 * 构造期异常回退 electron-updater 原通道，两者不会同时活跃。
 */
export function createUpdateRelease(logger: LoggerGateway): UpdateRelease & {
  dispose(): void
} {
  try {
    return new MultiSourceUpdater({
      fetcher: fetch,
      logger,
      now: Date.now,
      launchInstaller: launchSilentInstaller
    })
  } catch (error) {
    logger.warn('多源更新网关初始化失败，回退 electron-updater', {
      errorName: error instanceof Error ? error.name : String(error)
    })
    return new ElectronUpdater(logger)
  }
}

export async function createAppUpdate(options: {
  installAttemptPath: string
  logger: LoggerGateway
  now: () => number
}): Promise<{ service: AppUpdate; dispose(): void }> {
  const release = createUpdateRelease(options.logger)
  const installAttempts = new InstallAttemptStore(options.installAttemptPath)
  const previousInstallFailed = await recoverPreviousInstallFailure({
    attempts: installAttempts,
    currentVersion: release.currentVersion(),
    logger: options.logger
  })
  const service = new AppUpdate({
    release,
    installAttempts,
    logger: options.logger,
    now: options.now,
    previousInstallFailed
  })
  return {
    service,
    dispose: () => release.dispose()
  }
}
