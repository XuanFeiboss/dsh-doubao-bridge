/**
 * dsh-doubao-bridge —— 把本机豆包接成 DSH 的一个模型分支。
 *
 * 三个面：
 *   1. 模型分支：`doubao / 本机豆包` 注册进 ctx.llm，支持 DSH 官方
 *      tool-call 流、附件、workspace/历史注入与 compaction；
 *   2. 工具：status / attach / probe / history / send / cloud_status /
 *      cloud_task / desktop_policy / doctor；
 *   3. 技能：注册 `doubao-cloud-computer`，让模型知道怎么用豆包云电脑。
 *
 * 不挂独立面板，也不注册客户端 bundle；模型选择本身由 DSH 原生
 * model catalog 和 dsh-composer-model-controls 共用。
 */

import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-tools'
import type {} from '@deepseek-ai/dsh-skill'
import { Config as ConfigSchema, type Config } from './config.js'
import { DoubaoAdapter } from './adapter.js'
import { DoubaoBridge } from './bridge/manager.js'
import { createTools } from './tools.js'
import { loadBundledSkill } from './skill.js'
import { createDesktopPolicy, type DesktopPolicyHost } from './policy.js'
import { installDesktopPolicyUi } from './ui.js'
import { stopHeadlessDoubaoSync } from './headless.js'

export const name = 'doubao-bridge'
export const inject = ['tools', 'llm', 'skills']
export { ConfigSchema as Config }
export { DoubaoAdapter } from './adapter.js'
export { DoubaoBridge } from './bridge/manager.js'
export { createTools } from './tools.js'
export type { BridgeStatus, ChooseOptionResult, ClickControlResult, CloudStatus, DoubaoMessage, DoubaoSnapshot, NewChatResult, OpenOptionsResult, ProbeResult, SendResult, UiControl, UiMode, UiOption, UiState, UiTrigger, WorkspaceKind } from './bridge/types.js'
export { createDesktopPolicy, DESKTOP_POLICY_FILE, isDesktopMode, readWorkspacePolicy, writeWorkspacePolicy } from './policy.js'
export { doctor, findDoubaoExe, launchDoubao, listDoubaoProcesses, quitDoubao } from './system.js'
export { findChromium, getHeadlessStatus, headlessStatus, startHeadlessDoubao, stopHeadlessDoubao } from './headless.js'
export type { HeadlessStatus, StartHeadlessOptions } from './headless.js'
export { POLICY_UI_PATH } from './ui.js'
export type { DesktopMode, DesktopPolicy, DesktopPolicyState } from './policy.js'

export function apply(ctx: Context, config: Config): void {
  if (!config.enabled) {
    console.log('[doubao-bridge] 未启用：enabled=false')
    return
  }

  const log = config.debug
    ? (message: string) => { console.log(message) }
    : () => { /* quiet */ }
  const bridge = new DoubaoBridge(config, log)

  const attachments = ctx.get('attachments') as
    | { imageHostPath: (ref: any) => string | undefined }
    | undefined
  const fs = ctx.get('fs') as { processPathFromHostPath?: (path: string) => string | undefined } | undefined
  const resolveImagePath = (ref: any): string | undefined => {
    try {
      const host = attachments?.imageHostPath(ref)
      if (host === undefined) return undefined
      return fs?.processPathFromHostPath?.(host) ?? host
    } catch {
      return undefined
    }
  }

  const bundled = loadBundledSkill()
  ctx.llm.registerAdapter(['doubao'], new DoubaoAdapter(bridge, {
    resolveImagePath,
    log,
    skillHints: { [bundled.name]: bundled.trigger },
  }))

  const policy = createDesktopPolicy({
    globalMode: config.desktopMode,
    workingDirectory: ctx.get('workingDirectory') as DesktopPolicyHost['workingDirectory'],
    workspaceRegistry: ctx.get('workspaceRegistry') as DesktopPolicyHost['workspaceRegistry'],
  })

  ctx.inject(['webServer'], (webCtx) => {
    installDesktopPolicyUi(webCtx, config.desktopMode, log)
  })

  for (const tool of createTools(bridge, policy)) {
    ctx.tools.register(tool)
  }

  ctx.skills.register({
    name: bundled.name,
    description: bundled.description,
    whenToUse: bundled.whenToUse,
    source: 'bundled',
    content: bundled.content,
    metadata: {
      protocol: bundled.protocol,
      version: bundled.version,
      trigger: bundled.trigger,
    },
  })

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
  ctx.effect(() => () => { stopHeadlessDoubaoSync() }, 'doubao-bridge: headless')

  console.log(`[doubao-bridge] 已注册模型分支：doubao / 本机豆包（CDP 端口 ${String(config.cdpPort)}，自动连接=${config.autoAttach ? '开' : '关'}）`)
}
