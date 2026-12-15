'use strict'

const { join } = require('node:path')
const { tmpdir } = require('node:os')

/** Playwright 配置与测试进程共用同一隔离路径；不指向真实用户 home。 */
const userDirectory = join(tmpdir(), 'opengalgame-appearance-e2e-user')
const appearanceFilePath = join(userDirectory, 'appearance.json')

module.exports = { userDirectory, appearanceFilePath }
