/**
 * 面向 Agent 的工具面：状态、连接、诊断、读历史、发消息。
 *
 * 工具结果统一用文本渲染（JSON 太吵），方便模型直接读懂“连没连上、为什么没连上”。
 */

import { defineTool } from '@deepseek-ai/dsh-tools'
import type { ContentBlock } from '@deepseek-ai/dsh-llm'
import type { DoubaoBridge } from './bridge/manager.js'
import type { BridgeStatus, ChooseOptionResult, ClickControlResult, OpenOptionsResult, UiState } from './bridge/types.js'
import { doctor, findDoubaoExe, launchDoubao } from './system.js'
import { headlessStatus, startHeadlessDoubao, stopHeadlessDoubao, type HeadlessStatus } from './headless.js'
import { isDesktopMode, type DesktopMode, type DesktopPolicy, type DesktopPolicyState } from './policy.js'

function text(value: string): ContentBlock[] {
  return [{ type: 'text', text: value }]
}

const LOCAL_DENIED = '当前 workspace 只允许云电脑；本机桌面工具已禁用。请用 doubao_cloud_task，或先调用 doubao_desktop_policy 切回 all。'

async function desktopPolicy(policy: DesktopPolicy, exec: { agent?: unknown; signal?: AbortSignal }): Promise<DesktopPolicyState> {
  return policy.resolve(exec.agent, exec.signal)
}

async function localDenied(policy: DesktopPolicy, exec: { agent?: unknown; signal?: AbortSignal }): Promise<string | undefined> {
  return (await desktopPolicy(policy, exec)).mode === 'cloud-only' ? LOCAL_DENIED : undefined
}

function policyText(state: DesktopPolicyState): string {
  const mode = state.mode === 'cloud-only' ? '只允许云电脑' : '允许全部桌面'
  const source = state.source === 'workspace' ? 'workspace 覆盖' : '插件默认'
  return [`桌面权限：${mode}（${source}）`, `配置：${state.file ?? '(未找到 workspace 配置文件)'}`].join('\n')
}

function statusText(status: BridgeStatus): string {
  const lines = [
    `连接：${status.connected ? '已连接' : '未连接'}`,
    `端口：${status.port === 0 ? '(未设置)' : String(status.port)}`,
    `页面：${status.pageTitle === '' ? '(未知)' : status.pageTitle}`,
    `URL：${status.pageUrl === '' ? '(未知)' : status.pageUrl}`,
    `消息：${String(status.messages.length)} 条，rev ${String(status.rev)}`,
    `输入框：${status.inputReady ? '可用' : '未找到'}；发送按钮：${status.sendReady ? '可用' : '回退 Enter'}`,
  ]
  const model = status.model ?? ''
  const workspace = status.workspace ?? ''
  const runtime = status.runtime ?? ''
  if (model !== '' || workspace !== '' || runtime !== '') {
    lines.push(`模型：${model === '' ? '(未识别)' : model}；工作区：${workspace === '' ? '(未识别)' : workspace}；运行环境：${runtime === '' ? '(未识别)' : runtime}`)
  }
  if (status.lastError !== '') lines.push(`最近错误：${status.lastError}`)
  return lines.join('\n')
}

function uiStateText(state: UiState): string {
  const lines = [
    `模型：${state.model === '' ? '(未识别)' : state.model}`,
    `工作区：${state.workspace === '' ? '(未识别)' : state.workspace}`,
    `运行环境：${state.runtime === '' ? '(未识别)' : state.runtime}`,
  ]
  if (state.modes.length > 0) {
    lines.push(`模式：${state.modes.map((item) => {
      const on = item.pressed === 'true' || item.checked === 'true'
      const off = item.pressed === 'false' || item.checked === 'false'
      return `${item.text}${on ? '(开)' : off ? '(关)' : ''}`
    }).join('、')}`)
  }
  if (state.triggers !== undefined) {
    const found = Object.entries(state.triggers)
      .filter(([, value]) => value !== null && value !== undefined)
      .map(([key, value]) => `${key}=${value!.text || value!.aria || value!.testid || '(空)'}`)
    lines.push(`入口：${found.length > 0 ? found.join('；') : '(未识别到模型/工作区/运行环境入口)'}`)
  }
  if (state.controls !== undefined) {
    lines.push('', '可见控件：')
    for (const control of state.controls) {
      const mark = control.pressed === 'true' || control.checked === 'true' || control.selected === 'true' ? ' [已选]' : ''
      lines.push(`- ${control.text || control.aria || '(无文字)'}${control.role === '' ? '' : ` {${control.role}}`}${mark}`)
    }
  }
  if (state.error !== undefined && state.error !== '') lines.push('', `错误：${state.error}`)
  return lines.join('\n')
}

function optionsText(result: OpenOptionsResult | ChooseOptionResult): string {
  const lines: string[] = []
  const opened = result as OpenOptionsResult
  const chosen = result as ChooseOptionResult
  if (opened.triggerText !== undefined && opened.triggerText !== '') lines.push(`入口：${opened.triggerText}`)
  if (chosen.chosen !== undefined) {
    lines.push(`已选择：${chosen.chosen}`)
    if (chosen.before !== undefined && chosen.after !== undefined) {
      const brief = (value: { model?: string; workspace?: string; runtime?: string }): string => `${value.model || '-'} / ${value.workspace || '-'} / ${value.runtime || '-'}`
      lines.push(`变化：${brief(chosen.before)} → ${brief(chosen.after)}${chosen.changed === false ? '（看起来没有变化）' : ''}`)
    }
  }
  if (result.options !== undefined && result.options.length > 0) {
    lines.push(`选项：${result.options.join('、')}`)
  }
  if (result.error !== undefined && result.error !== '') lines.push(`失败：${result.error}`)
  return lines.join('\n')
}

function clickText(result: ClickControlResult): string {
  if (result.ok !== true) return `点击失败：${result.error ?? '未知错误'}`
  const lines = [`已点击：${result.text ?? '(未知控件)'}`]
  if (result.toggled === true) lines.push(`状态：${result.before ?? ''} → ${result.after ?? ''}`)
  return lines.join('\n')
}

function headlessText(result: HeadlessStatus & { attached?: boolean; bridgeError?: string; model?: string; workspace?: string; runtime?: string; reused?: boolean }): string {
  const lines: string[] = []
  if (result.running) {
    lines.push(
      `无头豆包：运行中${result.reused === true ? '（复用已有实例）' : ''}`,
      `CDP 端口：${String(result.port)}；页面端口：${String(result.httpPort)}；进程：${String(result.pid)}`,
      `页面：${result.pageUrl}`,
      `浏览器：${result.chromium}`,
    )
    if (result.attached !== undefined) lines.push(`桥接：${result.attached ? '已连接' : `未连接（${result.bridgeError ?? ''}）`}`)
    if (result.model !== undefined || result.workspace !== undefined) {
      lines.push(`模型：${result.model || '-'}；工作区：${result.workspace || '-'}；运行环境：${result.runtime || '-'}`)
    }
  } else {
    lines.push('无头豆包：未运行')
    if (result.port !== 0) lines.push(`上次端口：${String(result.port)}`)
  }
  if (result.error !== undefined && result.error !== '') lines.push(`错误：${result.error}`)
  return lines.join('\n')
}

async function attachWithRetry(bridge: DoubaoBridge, port: number, attempts = 5): Promise<BridgeStatus> {
  let status = await bridge.attach(port)
  for (let index = 0; index < attempts && !status.connected; index += 1) {
    await new Promise((resolve) => setTimeout(resolve, 900))
    status = await bridge.attach(port)
  }
  return status
}

function messagesText(status: BridgeStatus, limit: number): string {
  const list = status.messages.slice(-limit)
  if (list.length === 0) return '当前页面没有抓到消息。先运行 doubao_probe 看选择器。'
  return list.map((message, index) => {
    const who = message.role === 'user' ? '我' : '豆包'
    return `[${String(index + 1)}] ${who}：${message.text}`
  }).join('\n\n')
}

export function createTools(bridge: DoubaoBridge, policy: DesktopPolicy) {
  return [
    defineTool(({
      name: 'doubao_status',
      description: '查看豆包桥的连接状态、当前页面、抓到的消息条数与最近错误。只读，不会操作豆包。',
      parameters: {},
      output: {
        schema: {
          type: 'object',
          additionalProperties: true,
          properties: {
            connected: { type: 'boolean' },
            port: { type: 'number' },
            messageCount: { type: 'number' },
            lastError: { type: 'string' },
          },
        },
        render: (_args, value): ContentBlock[] => {
          const result = value as unknown as BridgeStatus & { desktopMode?: DesktopMode; policySource?: string; policyFile?: string }
          const policyLine = result.desktopMode === undefined
            ? ''
            : `\n桌面权限：${result.desktopMode === 'cloud-only' ? '只允许云电脑' : '允许全部桌面'}（${result.policySource === 'workspace' ? 'workspace 覆盖' : '插件默认'}）`
          return text(statusText(result) + policyLine)
        },
      },
      presentCall: () => ({ card: 'generic', title: '🔌 查看豆包桥状态' }),
      async execute(_args, exec) {
        const status = bridge.connected ? await bridge.refresh() : bridge.status
        const desktop = await desktopPolicy(policy, exec)
        return {
          connected: status.connected,
          port: status.port,
          messageCount: status.messages.length,
          lastError: status.lastError,
          pageUrl: status.pageUrl,
          pageTitle: status.pageTitle,
          inputReady: status.inputReady,
          sendReady: status.sendReady,
          messages: status.messages,
          rev: status.rev,
          updatedAt: status.updatedAt,
          streaming: status.streaming,
          attachedAt: status.attachedAt,
          model: status.model,
          workspace: status.workspace,
          runtime: status.runtime,
          workspaceKind: status.workspaceKind,
          desktopMode: desktop.mode,
          policySource: desktop.source,
          policyFile: desktop.file,
        }
      },
    }) as any),

    defineTool(({
      name: 'doubao_attach',
      description: '连接豆包客户端/网页的 CDP 调试端口并注入桥接脚本。可选 launch=true 一键启动豆包：自动找到安装路径，若豆包正在运行但没开调试端口会先关闭旧进程再带端口重启，然后连接。',
      parameters: {
        port: { type: 'number', description: 'CDP 端口，默认用插件配置的 9333' },
        launch: { type: 'boolean', description: '是否尝试启动豆包；默认会重启未开调试端口的旧豆包进程' },
        restart: { type: 'boolean', description: '配合 launch=true：旧豆包在运行时是否允许自动关闭重启，默认 true' },
        exe: { type: 'string', description: '可选：显式指定 Doubao.exe 完整路径' },
      },
      output: {
        schema: {
          type: 'object',
          additionalProperties: true,
          properties: {
            connected: { type: 'boolean' },
            port: { type: 'number' },
            messageCount: { type: 'number' },
            lastError: { type: 'string' },
            launchError: { type: 'string' },
          },
        },
        render: (_args, value): ContentBlock[] => {
          const result = value as unknown as BridgeStatus & { launchError?: string }
          const head = statusText(result)
          return text(result.launchError === undefined ? head : `${head}\n启动：${result.launchError}`)
        },
      },
      presentCall: () => ({ card: 'generic', title: '🔗 连接豆包' }),
      async execute(args, exec) {
        const input = args as { port?: number; launch?: boolean; restart?: boolean; exe?: string }
        const port = input.port ?? bridge.status.port ?? 9333
        const denied = await localDenied(policy, exec)
        if (denied !== undefined) {
          return { connected: false, port, messageCount: 0, lastError: denied, pageUrl: '', pageTitle: '', inputReady: false, sendReady: false, messages: [], rev: 0, updatedAt: '', streaming: false, attachedAt: 0 }
        }
        let launchError: string | undefined
        let status = await bridge.attach(port)
        if (!status.connected && input.launch === true) {
          const launched = await launchDoubao(port, {
            exe: input.exe ?? bridge.doubaoExe,
            restart: input.restart !== false,
          })
          if (!launched.ok) {
            launchError = launched.error
          } else {
            status = await attachWithRetry(bridge, port, 5)
            if (!status.connected) launchError = status.lastError
          }
        }
        if (!status.connected && launchError === undefined) {
          const info = await doctor(port)
          launchError = info.hint
        }
        return {
          connected: status.connected,
          port: status.port,
          messageCount: status.messages.length,
          lastError: status.lastError,
          pageUrl: status.pageUrl,
          pageTitle: status.pageTitle,
          inputReady: status.inputReady,
          sendReady: status.sendReady,
          messages: status.messages,
          rev: status.rev,
          updatedAt: status.updatedAt,
          streaming: status.streaming,
          attachedAt: status.attachedAt,
          model: status.model,
          workspace: status.workspace,
          runtime: status.runtime,
          ...(launchError === undefined ? {} : { launchError }),
        }
      },
    }) as any),

    defineTool(({
      name: 'doubao_probe',
      description: '探测豆包页面的 DOM：输入框、发送按钮、消息节点数量与前几条样本。豆包改版后先用它定位新选择器。',
      parameters: {},
      output: {
        schema: {
          type: 'object',
          additionalProperties: true,
          properties: {
            ok: { type: 'boolean' },
            url: { type: 'string' },
            title: { type: 'string' },
            error: { type: 'string' },
          },
        },
        render: (_args, value): ContentBlock[] => {
          const result = value as { ok?: boolean; url?: string; title?: string; error?: string; counts?: Record<string, number>; samples?: unknown[]; input?: unknown; send?: unknown }
          if (result.ok !== true) return text(`探测失败：${result.error ?? '未知错误'}`)
          return text([
            `页面：${result.title ?? ''} ${result.url ?? ''}`,
            `输入框：${JSON.stringify(result.input ?? null)}`,
            `发送按钮：${JSON.stringify(result.send ?? null)}`,
            `计数：${JSON.stringify(result.counts ?? {})}`,
            `样本：${JSON.stringify(result.samples ?? [], null, 2).slice(0, 1800)}`,
          ].join('\n'))
        },
      },
      presentCall: () => ({ card: 'generic', title: '🔍 探测豆包页面' }),
      async execute(_args, exec) {
        const denied = await localDenied(policy, exec)
        if (denied !== undefined) return { ok: false, error: denied }
        return await bridge.probe()
      },
    }) as any),

    defineTool(({
      name: 'doubao_history',
      description: '读取豆包当前对话页最近的消息（默认 20 条，最多 200 条）。只读。',
      parameters: {
        limit: { type: 'number', description: '返回最近多少条，默认 20' },
      },
      output: {
        schema: {
          type: 'object',
          additionalProperties: true,
          properties: {
            ok: { type: 'boolean' },
            count: { type: 'number' },
            messages: { type: 'array', items: { type: 'object', additionalProperties: true } },
          },
        },
        render: (_args, value): ContentBlock[] => {
          const result = value as { ok?: boolean; error?: string; status?: BridgeStatus; limit?: number }
          if (result.ok !== true || result.status === undefined) return text(`读取失败：${result.error ?? '未连接'}`)
          return text(messagesText(result.status, result.limit ?? 20))
        },
      },
      presentCall: () => ({ card: 'generic', title: '📜 读取豆包对话' }),
      async execute(args, exec) {
        const input = args as { limit?: number }
        const limit = Math.max(1, Math.min(input.limit ?? 20, 200))
        const denied = await localDenied(policy, exec)
        if (denied !== undefined) return { ok: false, error: denied, count: 0, messages: [] }
        if (!bridge.connected) {
          const attached = await bridge.attach()
          if (!attached.connected) return { ok: false, error: attached.lastError, count: 0, messages: [] }
        }
        const status = await bridge.refresh()
        return {
          ok: true,
          count: status.messages.length,
          messages: status.messages.slice(-limit),
          status,
          limit,
        }
      },
    }) as any),

    defineTool(({
      name: 'doubao_send',
      description: '把一条消息发到豆包当前对话页，并等待豆包回复。会真实操作豆包窗口：发送前确认内容，避免误发。',
      parameters: {
        text: { type: 'string', description: '要发送到豆包的完整文本', required: true },
        wait: { type: 'boolean', description: '是否等待回复，默认 true' },
        timeoutMs: { type: 'number', description: '等待回复超时（毫秒），默认 120000' },
        files: { type: 'array', items: { type: 'string' }, description: '可选的本机绝对路径附件，发送前先上传到豆包' },
      },
      output: {
        schema: {
          type: 'object',
          additionalProperties: true,
          properties: {
            ok: { type: 'boolean' },
            sent: { type: 'boolean' },
            reply: { type: 'string' },
            waitedMs: { type: 'number' },
            error: { type: 'string' },
          },
        },
        render: (_args, value): ContentBlock[] => {
          const result = value as { ok?: boolean; sent?: boolean; reply?: string; waitedMs?: number; error?: string }
          if (result.sent !== true) return text(`发送失败：${result.error ?? '未知错误'}`)
          const lines = [`已发送到豆包，等待 ${String(Math.round((result.waitedMs ?? 0) / 1000))} 秒。`]
          if (result.reply !== undefined && result.reply !== '') lines.push('', '豆包回复：', result.reply)
          if (result.ok !== true && result.error !== undefined) lines.push('', `注意：${result.error}`)
          return text(lines.join('\n'))
        },
      },
      presentCall: (args) => {
        const input = args as { text?: string }
        const preview = (input.text ?? '').slice(0, 60)
        return { card: 'generic', title: `📨 发送到豆包${preview === '' ? '' : `：${preview}`}` }
      },
      async execute(args, exec) {
        const input = args as { text?: string; wait?: boolean; timeoutMs?: number; files?: string[] }
        const content = (input.text ?? '').trim()
        if (content === '') return { ok: false, sent: false, reply: '', waitedMs: 0, error: 'text 为空' }
        const denied = await localDenied(policy, exec)
        if (denied !== undefined) return { ok: false, sent: false, reply: '', waitedMs: 0, error: denied }
        if (Array.isArray(input.files) && input.files.length > 0) {
          const uploaded = await bridge.uploadFiles(input.files)
          if (!uploaded.ok) {
            return { ok: false, sent: false, reply: '', waitedMs: 0, error: `附件上传失败：${uploaded.error ?? '未知错误'}` }
          }
        }
        return await bridge.send(content, { wait: input.wait, timeoutMs: input.timeoutMs })
      },
    }) as any),

    defineTool(({
      name: 'doubao_cloud_status',
      description: '查看豆包工作当前运行环境：本地电脑、云电脑，或无法识别。只读，不会切换。',
      parameters: {},
      output: {
        schema: {
          type: 'object',
          additionalProperties: true,
          properties: {
            ok: { type: 'boolean' },
            mode: { type: 'string' },
            runtimeText: { type: 'string' },
            inputReady: { type: 'boolean' },
            error: { type: 'string' },
          },
        },
        render: (_args, value): ContentBlock[] => {
          const result = value as { ok?: boolean; mode?: string; runtimeText?: string; inputReady?: boolean; url?: string; title?: string; error?: string }
          if (result.ok !== true) return text(`读取云电脑状态失败：${result.error ?? '未知错误'}`)
          const mode = result.mode === 'cloud' ? '云电脑' : result.mode === 'local' ? '本地电脑' : '未识别'
          return text([
            `运行环境：${mode}${result.runtimeText === undefined ? '' : `（${result.runtimeText}）`}`,
            `输入框：${result.inputReady === true ? '可用' : '未找到'}`,
            `页面：${result.title ?? ''} ${result.url ?? ''}`,
          ].join('\n'))
        },
      },
      presentCall: () => ({ card: 'generic', title: '☁️ 查看豆包运行环境' }),
      async execute() {
        return await bridge.cloudStatus()
      },
    }) as any),

    defineTool(({
      name: 'doubao_cloud_task',
      description: '把豆包工作切到“工作任务 → 云电脑”，发送一个完整的云端任务并等待回复。适合豆包云电脑沙箱；不能读 DSH 本地工作区，依赖本机文件时先用 files 上传。',
      parameters: {
        text: { type: 'string', description: '完整、自包含的云电脑任务描述', required: true },
        files: { type: 'array', items: { type: 'string' }, description: '可选的本机绝对路径附件，发送前先上传' },
        wait: { type: 'boolean', description: '是否等待回复，默认 true' },
        timeoutMs: { type: 'number', description: '等待回复超时（毫秒），默认 120000' },
      },
      output: {
        schema: {
          type: 'object',
          additionalProperties: true,
          properties: {
            ok: { type: 'boolean' },
            mode: { type: 'string' },
            sent: { type: 'boolean' },
            reply: { type: 'string' },
            error: { type: 'string' },
          },
        },
        render: (_args, value): ContentBlock[] => {
          const result = value as { ok?: boolean; mode?: string; sent?: boolean; reply?: string; waitedMs?: number; error?: string; upload?: string }
          if (result.sent !== true) return text(`云电脑任务发送失败：${result.error ?? '未知错误'}`)
          const lines = [
            `运行环境：${result.mode === 'cloud' ? '云电脑' : result.mode ?? '未知'}`,
            `已发送，等待 ${String(Math.round((result.waitedMs ?? 0) / 1000))} 秒。`,
          ]
          if (result.upload !== undefined && result.upload !== '') lines.push(result.upload)
          if (result.reply !== undefined && result.reply !== '') lines.push('', '豆包回复：', result.reply)
          if (result.ok !== true && result.error !== undefined) lines.push('', `注意：${result.error}`)
          return text(lines.join('\n'))
        },
      },
      presentCall: (args) => {
        const input = args as { text?: string }
        const preview = (input.text ?? '').slice(0, 50)
        return { card: 'generic', title: `☁️ 豆包云电脑${preview === '' ? '' : `：${preview}`}` }
      },
      async execute(args) {
        const input = args as { text?: string; files?: string[]; wait?: boolean; timeoutMs?: number }
        const content = (input.text ?? '').trim()
        if (content === '') return { ok: false, mode: 'unknown', sent: false, reply: '', waitedMs: 0, error: 'text 为空' }
        const status = await bridge.ensureCloudRuntime()
        if (status.ok !== true || status.mode !== 'cloud') {
          return {
            ok: false,
            mode: status.mode,
            sent: false,
            reply: '',
            waitedMs: 0,
            error: status.error ?? '没有找到云电脑入口',
          }
        }
        let upload = ''
        if (Array.isArray(input.files) && input.files.length > 0) {
          const uploaded = await bridge.uploadFiles(input.files)
          if (!uploaded.ok) {
            return { ok: false, mode: status.mode, sent: false, reply: '', waitedMs: 0, error: `附件上传失败：${uploaded.error ?? '未知错误'}` }
          }
          upload = `已上传 ${String(uploaded.count)} 个附件。`
        }
        const result = await bridge.send(content, { wait: input.wait, timeoutMs: input.timeoutMs })
        return { ...result, mode: status.mode, upload }
      },
    }) as any),

    defineTool(({
      name: 'doubao_desktop_policy',
      description: '查看或设置当前 workspace 的桌面权限：all=允许本机桌面+云电脑，cloud-only=只允许云电脑。设置会写入 <workspace>/.dsh/doubao-bridge.json。',
      parameters: {
        mode: { type: 'string', enum: ['all', 'cloud-only'], description: '留空只读；传 all 或 cloud-only 写入当前 workspace 配置' },
      },
      output: {
        schema: {
          type: 'object',
          additionalProperties: true,
          properties: {
            ok: { type: 'boolean' },
            mode: { type: 'string' },
            source: { type: 'string' },
            workspacePath: { type: 'string' },
            file: { type: 'string' },
            error: { type: 'string' },
          },
        },
        render: (_args, value): ContentBlock[] => {
          const result = value as { ok?: boolean; mode?: DesktopMode; source?: 'global' | 'workspace'; workspacePath?: string; file?: string; error?: string }
          if (result.ok !== true) return text(`桌面权限操作失败：${result.error ?? '未知错误'}`)
          return text(policyText({
            mode: result.mode ?? 'all',
            source: result.source ?? 'global',
            ...(result.workspacePath === undefined ? {} : { workspacePath: result.workspacePath }),
            ...(result.file === undefined ? {} : { file: result.file }),
          }))
        },
      },
      presentCall: (args) => {
        const input = args as { mode?: string }
        return { card: 'generic', title: input.mode === undefined ? '🖥️ 查看桌面权限' : `🖥️ 桌面权限 → ${input.mode}` }
      },
      async execute(args, exec) {
        const input = args as { mode?: string }
        try {
          if (input.mode === undefined) {
            return { ok: true, ...await policy.resolve(exec.agent, exec.signal) }
          }
          if (!isDesktopMode(input.mode)) return { ok: false, error: 'mode 只能是 all 或 cloud-only' }
          return { ok: true, ...await policy.set(exec.agent, input.mode, exec.signal) }
        } catch (error) {
          return { ok: false, error: error instanceof Error ? error.message : String(error) }
        }
      },
    }) as any),

    defineTool(({
      name: 'doubao_doctor',
      description: '诊断豆包桥：列出豆包进程、安装路径、CDP 端口是否可用、端口上的页面 target，并给出下一步建议。不会杀进程。',
      parameters: {
        port: { type: 'number', description: '要检查的 CDP 端口，默认用插件配置' },
      },
      output: {
        schema: {
          type: 'object',
          additionalProperties: true,
          properties: {
            os: { type: 'string' },
            portOpen: { type: 'boolean' },
            hint: { type: 'string' },
          },
        },
        render: (_args, value): ContentBlock[] => {
          const result = value as { os?: string; processes?: Array<{ name: string; pid: number }>; exePath?: string; portOpen?: boolean; targets?: Array<{ title: string; url: string }>; hint?: string }
          return text([
            `系统：${result.os ?? ''}`,
            `进程：${(result.processes ?? []).map((item) => `${item.name}(${String(item.pid)})`).join(', ') || '未发现'}`,
            `安装：${result.exePath === '' ? '未找到' : result.exePath ?? '未找到'}`,
            `端口：${result.portOpen === true ? '开放' : '未开放'}`,
            `页面：${(result.targets ?? []).map((target) => `${target.title} ${target.url}`).join(' | ') || '无'}`,
            `建议：${result.hint ?? ''}`,
          ].join('\n'))
        },
      },
      presentCall: () => ({ card: 'generic', title: '🩺 诊断豆包桥' }),
      async execute(args, exec) {
        const input = args as { port?: number }
        const port = input.port ?? bridge.status.port ?? 9333
        const denied = await localDenied(policy, exec)
        if (denied !== undefined) return { os: '', portOpen: false, hint: denied }
        return await doctor(port)
      },
    }) as any),
  defineTool(({
      name: 'doubao_launch',
      description: '一键启动本机豆包并连接：自动探测 Doubao.exe 路径，若豆包正在运行但没开调试端口会先关闭旧进程，再带 --remote-debugging-port 启动，等待端口就绪后自动注入桥接，并返回当前模型/工作区/运行环境。',
      parameters: {
        port: { type: 'number', description: 'CDP 端口，默认用插件配置的 9333' },
        exe: { type: 'string', description: '可选：显式指定 Doubao.exe 完整路径，留空自动探测' },
        restart: { type: 'boolean', description: '旧豆包在运行时是否允许自动关闭重启，默认 true' },
      },
      output: {
        schema: {
          type: 'object',
          additionalProperties: true,
          properties: {
            ok: { type: 'boolean' },
            connected: { type: 'boolean' },
            port: { type: 'number' },
            exe: { type: 'string' },
            model: { type: 'string' },
            workspace: { type: 'string' },
            runtime: { type: 'string' },
            message: { type: 'string' },
            error: { type: 'string' },
          },
        },
        render: (_args, value): ContentBlock[] => {
          const result = value as {
            ok?: boolean; connected?: boolean; port?: number; exe?: string; alreadyOpen?: boolean; stopped?: number
            model?: string; workspace?: string; runtime?: string; pageTitle?: string; pageUrl?: string; message?: string; error?: string; lastError?: string
          }
          const lines: string[] = []
          if (result.message !== undefined && result.message !== '') lines.push(result.message)
          if (result.exe !== undefined && result.exe !== '') lines.push(`程序：${result.exe}`)
          if (result.alreadyOpen === true) lines.push('调试端口本来就已经开放。')
          else if (result.stopped !== undefined && result.stopped > 0) lines.push(`已关闭旧豆包进程：${String(result.stopped)} 个`)
          if (result.connected === true) {
            lines.push(
              `桥接：已连接（端口 ${String(result.port ?? '')}）`,
              `模型：${result.model || '(未识别)'}；工作区：${result.workspace || '(未识别)'}；运行环境：${result.runtime || '(未识别)'}`,
              `页面：${result.pageTitle ?? ''} ${result.pageUrl ?? ''}`,
            )
          } else {
            lines.push(`桥接：未连接${result.lastError !== undefined && result.lastError !== '' ? `（${result.lastError}）` : ''}`)
          }
          if (result.error !== undefined && result.error !== '') lines.push(`失败：${result.error}`)
          return text(lines.join('\n'))
        },
      },
      presentCall: () => ({ card: 'generic', title: '🚀 一键启动豆包' }),
      async execute(args, exec) {
        const input = args as { port?: number; exe?: string; restart?: boolean }
        const port = input.port ?? bridge.status.port ?? 9333
        const denied = await localDenied(policy, exec)
        if (denied !== undefined) return { ok: false, connected: false, port, error: denied, message: '桌面权限限制：只允许云电脑' }
        const exe = input.exe !== undefined && input.exe.trim() !== '' ? input.exe.trim() : (bridge.doubaoExe.trim() !== '' ? bridge.doubaoExe.trim() : findDoubaoExe())
        const launched = await launchDoubao(port, { exe, restart: input.restart !== false })
        if (!launched.ok) {
          return { ok: false, connected: false, port, exe: launched.exe, error: launched.error ?? '启动失败', message: '启动豆包失败' }
        }
        const status = await attachWithRetry(bridge, port, 6)
        const base = {
          ok: status.connected,
          connected: status.connected,
          port: status.port,
          exe: launched.exe,
          alreadyOpen: launched.alreadyOpen === true,
          stopped: launched.stopped ?? 0,
          model: status.model,
          workspace: status.workspace,
          runtime: status.runtime,
          pageTitle: status.pageTitle,
          pageUrl: status.pageUrl,
          lastError: status.lastError,
          message: status.connected ? '豆包已启动并连接。' : '豆包已启动，但桥接尚未连接。',
          ...(status.connected ? {} : { error: status.lastError }),
        }
        return base
      },
    }) as any),

    defineTool(({
      name: 'doubao_ui',
      description: '读取或操作豆包界面：state=读取当前模型/工作区/运行环境/模式开关；inspect=额外列出全部可见控件；open=展开模型/工作区/运行环境等下拉菜单并列出选项；choose=在下拉菜单里选择选项；click=点击某个控件（如“深度思考”“联网搜索”“工作任务”）；new_chat=新建对话；close=关闭弹出菜单。',
      parameters: {
        action: {
          type: 'string',
          description: 'state | inspect | open | choose | click | new_chat | close',
          enum: ['state', 'inspect', 'open', 'choose', 'click', 'new_chat', 'close'],
          required: true,
        },
        target: { type: 'string', description: 'open/choose 的作用目标：model=模型、workspace=工作区、runtime=本地电脑/云电脑，或任意控件文字/ CSS 选择器' },
        value: { type: 'string', description: 'choose 时要选择的选项文字（模型名、工作区名、本地电脑/云电脑等）' },
        text: { type: 'string', description: 'click 时要点击的控件文字或 CSS 选择器（如“深度思考”）' },
      },
      output: {
        schema: {
          type: 'object',
          additionalProperties: true,
          properties: { ok: { type: 'boolean' }, action: { type: 'string' } },
        },
        render: (valueArgs, value): ContentBlock[] => {
          const action = (valueArgs as { action?: string }).action ?? ''
          const result = value as Record<string, unknown>
          if (action === 'state' || action === 'inspect') return text(uiStateText(result as unknown as UiState))
          if (action === 'open' || action === 'choose') return text(optionsText(result as unknown as ChooseOptionResult))
          if (action === 'click') return text(clickText(result as unknown as ClickControlResult))
          if (action === 'new_chat') {
            return text(result.ok === true ? '已新建对话。' : `新建对话失败：${String(result.error ?? '未知错误')}`)
          }
          if (action === 'close') return text('已关闭弹出菜单。')
          return text(JSON.stringify(result))
        },
      },
      presentCall: (args) => {
        const input = args as { action?: string; target?: string; value?: string; text?: string }
        return { card: 'generic', title: `🎛️ 豆包界面：${input.action ?? ''}${input.target === undefined ? '' : ` ${input.target}`}${input.value === undefined ? '' : ` → ${input.value}`}` }
      },
      async execute(args, exec) {
        const input = args as { action?: string; target?: string; value?: string; text?: string }
        const action = input.action ?? 'state'
        if (action === 'state') return await bridge.uiState()
        const denied = await localDenied(policy, exec)
        if (denied !== undefined) return { ok: false, action, error: denied }
        switch (action) {
          case 'inspect':
            return await bridge.uiState({ controls: true })
          case 'open':
            return await bridge.openOptions(input.target ?? 'model')
          case 'choose':
            return await bridge.chooseOption(input.target ?? 'model', input.value ?? '')
          case 'click':
            return await bridge.clickControl(input.text ?? input.target ?? '')
          case 'new_chat':
            return await bridge.newChat()
          case 'close':
            await bridge.closeMenus()
            return { ok: true, action }
          default:
            return { ok: false, action, error: `未知 action：${action}` }
        }
      },
    }) as any),

    defineTool(({
      name: 'doubao_model',
      description: '查看或切换豆包模型：不带 value 时列出当前模型和可选模型；带 value 时在模型下拉里选择对应模型（如“豆包 2.0”“豆包 1.6 思考版”）。',
      parameters: {
        value: { type: 'string', description: '要切换到的模型名称，留空则只查看' },
      },
      output: {
        schema: {
          type: 'object',
          additionalProperties: true,
          properties: { ok: { type: 'boolean' }, model: { type: 'string' }, options: { type: 'array', items: { type: 'string' } }, error: { type: 'string' } },
        },
        render: (_args, value): ContentBlock[] => {
          const result = value as { ok?: boolean; model?: string; options?: string[]; chosen?: string; before?: { model?: string }; after?: { model?: string }; changed?: boolean; error?: string }
          const lines = [`当前模型：${result.model ?? result.after?.model ?? result.before?.model ?? '(未识别)'}`]
          if (result.chosen !== undefined) {
            lines.push(`已切换为：${result.chosen}${result.changed === false ? '（看起来没有变化）' : ''}`)
          }
          if (Array.isArray(result.options) && result.options.length > 0) lines.push(`可选模型：${result.options.join('、')}`)
          if (result.error !== undefined && result.error !== '') lines.push(`失败：${result.error}`)
          return text(lines.join('\n'))
        },
      },
      presentCall: (args) => {
        const input = args as { value?: string }
        return { card: 'generic', title: input.value === undefined || input.value === '' ? '🤖 查看豆包模型' : `🤖 切换模型：${input.value}` }
      },
      async execute(args, exec) {
        const input = args as { value?: string }
        const denied = await localDenied(policy, exec)
        if (denied !== undefined) return { ok: false, error: denied }
        const state = await bridge.uiState()
        if (input.value === undefined || input.value.trim() === '') {
          const opened = await bridge.openOptions('model')
          await bridge.closeMenus()
          return {
            ok: state.error === undefined,
            model: state.model,
            options: opened.options ?? [],
            ...(opened.error !== undefined ? { error: opened.error } : {}),
          }
        }
        const result = await bridge.chooseOption('model', input.value.trim())
        return { ...result, after: result.after, model: result.after?.model ?? state.model }
      },
    }) as any),

    defineTool(({
      name: 'doubao_workspace',
      description: '查看或切换豆包的工作区与运行环境：不带 value 时返回当前工作区、运行环境并尽量列出可选工作区；带 value 时可切换工作区名称（如“项目工作区”），或用 local/本地/本机/本地电脑、cloud/云/云端/云电脑 切换到对应运行环境。',
      parameters: {
        value: { type: 'string', description: '工作区名称，或 local/cloud/本地电脑/云电脑' },
      },
      output: {
        schema: {
          type: 'object',
          additionalProperties: true,
          properties: { ok: { type: 'boolean' }, workspace: { type: 'string' }, runtime: { type: 'string' }, options: { type: 'array', items: { type: 'string' } }, error: { type: 'string' } },
        },
        render: (_args, value): ContentBlock[] => {
          const result = value as { ok?: boolean; model?: string; workspace?: string; runtime?: string; options?: string[]; chosen?: string; before?: { workspace?: string; runtime?: string }; after?: { workspace?: string; runtime?: string }; changed?: boolean; error?: string }
          const lines = [
            `工作区：${result.workspace ?? result.after?.workspace ?? result.before?.workspace ?? '(未识别)'}`,
            `运行环境：${result.runtime ?? result.after?.runtime ?? result.before?.runtime ?? '(未识别)'}`,
          ]
          if (result.chosen !== undefined) lines.push(`已选择：${result.chosen}${result.changed === false ? '（看起来没有变化）' : ''}`)
          if (Array.isArray(result.options) && result.options.length > 0) lines.push(`可选：${result.options.join('、')}`)
          if (result.error !== undefined && result.error !== '') lines.push(`失败：${result.error}`)
          return text(lines.join('\n'))
        },
      },
      presentCall: (args) => {
        const input = args as { value?: string }
        return { card: 'generic', title: input.value === undefined || input.value === '' ? '🗂️ 查看豆包工作区' : `🗂️ 切换工作区/运行环境：${input.value}` }
      },
      async execute(args, exec) {
        const input = args as { value?: string }
        const denied = await localDenied(policy, exec)
        if (denied !== undefined) return { ok: false, error: denied }
        const state = await bridge.uiState()
        if (input.value === undefined || input.value.trim() === '') {
          const opened = await bridge.openOptions('workspace')
          await bridge.closeMenus()
          return {
            ok: state.error === undefined,
            model: state.model,
            workspace: state.workspace,
            runtime: state.runtime,
            options: opened.options ?? [],
            ...(opened.error !== undefined ? { error: opened.error } : {}),
          }
        }
        const raw = input.value.trim()
        const lower = raw.toLowerCase()
        if (['local', '本地', '本机', '本地电脑', 'local-pc', 'desktop'].includes(lower)) {
          let result = await bridge.chooseOption('runtime', '本地电脑')
          if (result.error === 'TRIGGER_NOT_FOUND') {
            await bridge.clickControl('工作任务')
            await new Promise((resolve) => setTimeout(resolve, 900))
            result = await bridge.chooseOption('runtime', '本地电脑')
          }
          return { ...result, workspace: result.after?.workspace ?? state.workspace, runtime: result.after?.runtime ?? state.runtime }
        }
        if (['cloud', '云', '云端', '云电脑', 'cloud-pc'].includes(lower)) {
          let result = await bridge.chooseOption('runtime', '云电脑')
          if (result.error === 'TRIGGER_NOT_FOUND') {
            await bridge.clickControl('工作任务')
            await new Promise((resolve) => setTimeout(resolve, 900))
            result = await bridge.chooseOption('runtime', '云电脑')
          }
          return { ...result, workspace: result.after?.workspace ?? state.workspace, runtime: result.after?.runtime ?? state.runtime }
        }
        const result = await bridge.chooseOption('workspace', raw)
        return { ...result, workspace: result.after?.workspace ?? state.workspace, runtime: result.after?.runtime ?? state.runtime }
      },
    }) as any),

    defineTool(({
      name: 'doubao_new_chat',
      description: '在豆包页面点击“新对话/新建对话”开启一个新会话。等价于 doubao_ui action=new_chat。',
      parameters: {},
      output: {
        schema: {
          type: 'object',
          additionalProperties: true,
          properties: { ok: { type: 'boolean' }, text: { type: 'string' }, error: { type: 'string' } },
        },
        render: (_args, value): ContentBlock[] => {
          const result = value as { ok?: boolean; text?: string; error?: string }
          return text(result.ok === true ? `已新建对话${result.text !== undefined && result.text !== '' ? `（${result.text}）` : ''}。` : `新建对话失败：${result.error ?? '未知错误'}`)
        },
      },
      presentCall: () => ({ card: 'generic', title: '🆕 豆包新对话' }),
      async execute(_args, exec) {
        const denied = await localDenied(policy, exec)
        if (denied !== undefined) return { ok: false, error: denied }
        return await bridge.newChat()
      },
    }) as any),

    defineTool(({
      name: 'doubao_headless',
      description: '无头豆包：用本机 Chromium/Chrome/Edge 的无头模式运行内置的模拟豆包页面，走同一套 CDP 桥接，可当成豆包来用（支持模型/工作区/运行环境/模式开关/新对话/上传/流式回复/工具调用协议）。action=start 启动并连接（可指定 model/workspace 初始切换），stop 停止，status 查看状态。',
      parameters: {
        action: { type: 'string', description: 'start | stop | status', enum: ['start', 'stop', 'status'], required: true },
        port: { type: 'number', description: 'CDP 调试端口，默认 9333' },
        chromium: { type: 'string', description: '可选：显式指定 Chromium/Chrome/Edge 路径' },
        model: { type: 'string', description: 'start 后要切换到的模型（可选）' },
        workspace: { type: 'string', description: 'start 后要切换的工作区（可选）' },
      },
      output: {
        schema: {
          type: 'object',
          additionalProperties: true,
          properties: {
            running: { type: 'boolean' },
            port: { type: 'number' },
            httpPort: { type: 'number' },
            pid: { type: 'number' },
            attached: { type: 'boolean' },
            error: { type: 'string' },
          },
        },
        render: (_args, value): ContentBlock[] => text(headlessText(value as HeadlessStatus & { attached?: boolean; bridgeError?: string; model?: string; workspace?: string; runtime?: string; reused?: boolean })),
      },
      presentCall: (args) => {
        const input = args as { action?: string }
        return { card: 'generic', title: `🎭 无头豆包：${input.action ?? ''}` }
      },
      async execute(args, exec) {
        const input = args as { action?: string; port?: number; chromium?: string; model?: string; workspace?: string }
        const action = input.action ?? 'status'
        if (action === 'status') return headlessStatus()
        const denied = await localDenied(policy, exec)
        if (denied !== undefined) return { running: false, port: 0, httpPort: 0, pid: 0, pageUrl: '', chromium: '', startedAt: 0, error: denied }
        if (action === 'stop') {
          const stopped = await stopHeadlessDoubao()
          if (bridge.status.connected && bridge.status.port === stopped.port) bridge.detach()
          return { ...stopped, attached: false }
        }
        if (action !== 'start') return { running: false, port: 0, httpPort: 0, pid: 0, pageUrl: '', chromium: '', startedAt: 0, error: `未知 action：${action}` }
        const port = input.port ?? bridge.status.port ?? 9333
        const started = await startHeadlessDoubao({ port, chromium: input.chromium })
        if (!started.running) return started
        const status = await attachWithRetry(bridge, port, 5)
        let model = status.model
        let workspace = status.workspace
        let runtime = status.runtime
        if (status.connected) {
          if (input.model !== undefined && input.model.trim() !== '') {
            const chosen = await bridge.chooseOption('model', input.model.trim())
            if (chosen.after !== undefined) model = chosen.after.model ?? model
          }
          if (input.workspace !== undefined && input.workspace.trim() !== '') {
            const chosen = await bridge.chooseOption('workspace', input.workspace.trim())
            if (chosen.after !== undefined) workspace = chosen.after.workspace ?? workspace
          }
        }
        return {
          ...started,
          attached: status.connected,
          ...(status.connected ? {} : { bridgeError: status.lastError }),
          model,
          workspace,
          runtime,
        }
      },
    }) as any),
  ] as any[]
}
