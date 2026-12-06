/**
 * 面向 Agent 的工具面：状态、连接、诊断、读历史、发消息。
 *
 * 工具结果统一用文本渲染（JSON 太吵），方便模型直接读懂“连没连上、为什么没连上”。
 */

import { defineTool } from '@deepseek-ai/dsh-tools'
import type { ContentBlock } from '@deepseek-ai/dsh-llm'
import type { DoubaoBridge } from './bridge/manager.js'
import type { BridgeStatus } from './bridge/types.js'
import { doctor, launchDoubao } from './system.js'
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
  if (status.lastError !== '') lines.push(`最近错误：${status.lastError}`)
  return lines.join('\n')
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
          desktopMode: desktop.mode,
          policySource: desktop.source,
          policyFile: desktop.file,
        }
      },
    }) as any),

    defineTool(({
      name: 'doubao_attach',
      description: '连接豆包客户端/网页的 CDP 调试端口并注入桥接脚本。可选 launch=true，在 Windows 上带调试端口启动豆包（豆包未运行时才有效）。',
      parameters: {
        port: { type: 'number', description: 'CDP 端口，默认用插件配置的 9333' },
        launch: { type: 'boolean', description: '是否尝试启动豆包；已有实例时不会杀进程，只会报错' },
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
        const input = args as { port?: number; launch?: boolean }
        const port = input.port ?? bridge.status.port ?? 9333
        const denied = await localDenied(policy, exec)
        if (denied !== undefined) {
          return { connected: false, port, messageCount: 0, lastError: denied, pageUrl: '', pageTitle: '', inputReady: false, sendReady: false, messages: [], rev: 0, updatedAt: '', streaming: false, attachedAt: 0 }
        }
        let launchError: string | undefined
        let status = await bridge.attach(port)
        if (!status.connected && input.launch === true) {
          const launched = await launchDoubao(port)
          if (!launched.ok) {
            launchError = launched.error
          } else {
            status = await bridge.attach(port)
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
  ] as any[]
}
