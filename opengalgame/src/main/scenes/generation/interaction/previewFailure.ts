export function stageFailureMessage(error: unknown): string {
  if (!(error instanceof Error)) return '游戏加载失败'
  if (
    error.name === 'CandidateStartError' ||
    error.message === '当前引擎不支持开始游戏' ||
    error.message === '宿主无法开始游戏' ||
    error.message === '游戏没有离开当前画面' ||
    error.message === '游戏没有进入场景'
  ) {
    return error.message
  }
  if (error.message.includes('尚未注册')) return '游戏尚未注册'
  if (error.message.includes('超时') || error.message.includes('尚未就绪')) return '游戏加载超时'
  if (error.message.includes('断开')) return '游戏连接已断开'
  return '游戏加载失败'
}
