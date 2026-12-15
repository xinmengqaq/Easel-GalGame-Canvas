const { readdirSync } = require('node:fs')
const { join } = require('node:path')
const { pathToFileURL } = require('node:url')
const { JSDOM } = require('jsdom')

const message = '桌面桥未注入，当前环境不能启动应用'

async function check() {
  const assets = join(__dirname, '../out/renderer/assets')
  const entry = readdirSync(assets).find((name) => /^index-.*\.js$/.test(name))
  if (!entry) throw new Error('renderer entry not found; run npm run build first')
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url: 'http://127.0.0.1/'
  })
  const { window } = dom
  global.window = window
  global.document = window.document
  global.navigator = window.navigator
  global.HTMLElement = window.HTMLElement
  global.Element = window.Element
  global.Node = window.Node
  global.getComputedStyle = window.getComputedStyle.bind(window)
  global.requestAnimationFrame = (callback) => setTimeout(callback, 0)
  global.cancelAnimationFrame = (id) => clearTimeout(id)
  let rejection
  const onRejection = (error) => {
    rejection = error
  }
  process.on('unhandledRejection', onRejection)
  try {
    await import(pathToFileURL(join(assets, entry)).href)
    await new Promise((resolve) => setTimeout(resolve, 50))
    if (!rejection) throw new Error('missing bridge did not fail')
    if (!(rejection instanceof Error) || rejection.message !== message) {
      throw new Error(`unexpected missing bridge error: ${String(rejection)}`)
    }
    if (window.document.getElementById('root')?.textContent !== message) {
      throw new Error('missing bridge message not written to root')
    }
    process.stdout.write('生产渲染产物在缺少桌面桥时明确失败且未回退开发桥\n')
  } finally {
    process.off('unhandledRejection', onRejection)
    dom.window.close()
  }
}

check().catch((error) => {
  process.stderr.write(`${error.stack}\n`)
  process.exitCode = 1
})
