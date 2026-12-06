/**
 * dsh-doubao-bridge —— 把豆包客户端接进 DeepSeek Harness。
 *
 * 三个面：
 *   1. CDP 注入：连上豆包页面，注入桥接脚本，抓消息、填输入、点发送；
 *   2. 工具：doubao_status / attach / probe / history / send / doctor；
 *   3. Web 面板：SSE 实时镜像 + 输入框，和豆包双向同步。
 */

import { randomBytes } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-tools'
import { Config as ConfigSchema, type Config } from './config.js'
import { DoubaoBridge } from './bridge/manager.js'
import { createTools } from './tools.js'
import { createHttpApi } from './http.js'
import type { BridgeStatus } from './bridge/types.js'

export const name = 'doubao-bridge'
export const inject = ['tools']
export { ConfigSchema as Config }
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
  const token = randomBytes(16).toString('hex')

  for (const tool of createTools(bridge)) {
    ctx.tools.register(tool)
  }

  let publish: ((status: BridgeStatus) => void) | undefined
  let lastRev = -1
  const poll = setInterval(() => {
    if (!bridge.connected) return
    void bridge.refresh().then((status) => {
      if (status.rev !== lastRev) {
        lastRev = status.rev
        publish?.(status)
      }
    }).catch(() => { /* refresh 自己会记录错误 */ })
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

  // Web profile：注册面板 API，并把一次性 token 注入页面。
  const ctxAny = ctx as unknown as {
    inject: (deps: string[], callback: (inner: any) => void) => void
  }
  ctxAny.inject(['webServer'], (webCtx: any) => {
    const api = createHttpApi(bridge, token)
    publish = api.publish
    const disposers: Array<() => void> = api.routes.map((route) => webCtx.webServer.register(route) as () => void)
    webCtx.effect(() => () => {
      api.close()
      for (const dispose of disposers) dispose()
    }, 'doubao-bridge: http api')
    webCtx.on('webserver/index-inject', (table: Array<Record<string, unknown>>) => {
      table.push({
        kind: 'global',
        name: '__DSH_DOUBAO_BRIDGE__',
        value: { token, base: '/dsh-doubao-bridge' },
      })
    })
    log('[doubao-bridge] http api registered at /dsh-doubao-bridge')
  })

  ctx.effect(() => () => { void bridge.detach() }, 'doubao-bridge: detach')

  console.log(`[doubao-bridge] 已启用：端口 ${String(config.cdpPort)}，自动连接=${config.autoAttach ? '开' : '关'}`)
}
