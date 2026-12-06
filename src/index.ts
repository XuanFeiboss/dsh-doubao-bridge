/**
 * dsh-doubao-bridge —— 把本机豆包接成 DSH 的一个模型分支。
 *
 * 两个面：
 *   1. 模型分支：`doubao / 本机豆包` 注册进 ctx.llm，模型选择器直接可选；
 *   2. 工具：doubao_status / attach / probe / history / send / doctor，
 *      给未选择豆包分支的 Agent 显式操作豆包用。
 *
 * 不再挂独立面板，也不再注册客户端 bundle；模型选择本身由 DSH 原生
 * model catalog 和 dsh-composer-model-controls 共用。
 */

import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-tools'
import { Config as ConfigSchema, type Config } from './config.js'
import { DoubaoAdapter } from './adapter.js'
import { DoubaoBridge } from './bridge/manager.js'
import { createTools } from './tools.js'

export const name = 'doubao-bridge'
export const inject = ['tools', 'llm']
export { ConfigSchema as Config }
export { DoubaoAdapter } from './adapter.js'
export { DoubaoBridge } from './bridge/manager.js'
export type { BridgeStatus, DoubaoMessage, DoubaoSnapshot, SendResult, ProbeResult } from './bridge/types.js'

export function apply(ctx: Context, config: Config): void {
  if (!config.enabled) {
    console.log('[doubao-bridge] 未启用：enabled=false')
    return
  }

  const log = config.debug
    ? (message: string) => { console.log(message) }
    : () => { /* quiet */ }
  const bridge = new DoubaoBridge(config, log)

  ctx.llm.registerAdapter(['doubao'], new DoubaoAdapter(bridge))

  for (const tool of createTools(bridge)) {
    ctx.tools.register(tool)
  }

  const poll = setInterval(() => {
    if (!bridge.connected) return
    void bridge.refresh().catch(() => { /* refresh 自己会记录错误 */ })
  }, config.pollMs)
  poll.unref?.()
  ctx.effect(() => () => { clearInterval(poll) }, 'doubao-bridge: poll')

  let retry: NodeJS.Timeout | undefined
  if (config.autoAttach) {
    void bridge.attach().then((status) => {
      if (!status.connected) log(`[doubao-bridge] 自动连接失败：${status.lastError}`)
    })
    retry = setInterval(() => {
      if (!bridge.connected) void bridge.attach()
    }, 15000)
    retry.unref?.()
  }
  ctx.effect(() => () => { if (retry !== undefined) clearInterval(retry) }, 'doubao-bridge: retry')

  ctx.effect(() => () => { void bridge.detach() }, 'doubao-bridge: detach')

  console.log(`[doubao-bridge] 已注册模型分支：doubao / 本机豆包（CDP 端口 ${String(config.cdpPort)}，自动连接=${config.autoAttach ? '开' : '关'}）`)
}
