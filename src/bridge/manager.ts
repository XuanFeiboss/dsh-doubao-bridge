/**
 * 豆包桥核心：连接 → 注入 → 快照 → 填写/提交 → 等回复。
 *
 * 连接失败不抛给调用方，而是写进 status.lastError，让工具和面板都能展示
 * “为什么没连上”，避免一次失败就把插件打挂。
 */

import { buildBridgeScript } from './injected.js'
import { CdpClient, cdpVersion, listCdpTargets, pickDoubaoTarget, type CdpTarget } from './cdp.js'
import type { BridgeStatus, DoubaoMessage, DoubaoSnapshot, ProbeResult, SendResult } from './types.js'
import type { Config } from '../config.js'

interface RawSnapshot {
  ok?: boolean
  url?: string
  title?: string
  messages?: DoubaoMessage[]
  streaming?: boolean
  inputReady?: boolean
  sendReady?: boolean
  revision?: number
  error?: string
}

export class DoubaoBridge {
  private cdp: CdpClient | null = null
  private target: CdpTarget | null = null
  private config: Config
  private log: (message: string) => void

  private state: BridgeStatus = {
    connected: false,
    port: 0,
    pageUrl: '',
    pageTitle: '',
    rev: 0,
    updatedAt: 0,
    streaming: false,
    inputReady: false,
    sendReady: false,
    messages: [],
    lastError: '',
    attachedAt: 0,
  }

  constructor(config: Config, log: (message: string) => void = () => {}) {
    this.config = config
    this.log = log
  }

  get status(): BridgeStatus {
    return { ...this.state, messages: [...this.state.messages] }
  }

  get connected(): boolean {
    return this.state.connected && this.cdp !== null && !this.cdp.isClosed
  }

  /** 尝试连接并注入；已连接时直接返回当前状态。 */
  async attach(port = this.config.cdpPort): Promise<BridgeStatus> {
    if (this.connected && this.state.port === port) return this.status
    await this.detach()

    try {
      // 豆包启动初期 target 可能还是 about:blank：等真正的豆包页面出现再注入。
      let targets = await listCdpTargets(port)
      let target = pickDoubaoTarget(targets)
      const deadline = Date.now() + 10000
      while (Date.now() < deadline) {
        const looksDoubao = target !== undefined && /doubao|豆包/i.test(`${target.url} ${target.title}`)
        if (looksDoubao) break
        this.log(`[doubao-bridge] waiting target: ${targets.filter((item) => item.type === 'page').map((item) => item.url).join(' | ')}`)
        await new Promise((resolve) => setTimeout(resolve, 400))
        targets = await listCdpTargets(port)
        target = pickDoubaoTarget(targets)
      }
      if (target === undefined || target.webSocketDebuggerUrl === undefined) {
        throw new Error(`端口 ${String(port)} 上没有找到豆包页面；当前 ${String(targets.length)} 个 target`)
      }
      const cdp = await CdpClient.connect(target.webSocketDebuggerUrl)
      await cdp.send('Runtime.enable')
      // 目标 URL 可能已经切到豆包，但渲染进程还停在 about:blank；等文档真正就绪再注入，
      // 否则注入会随导航丢失。
      const waitDeadline = Date.now() + 15000
      while (Date.now() < waitDeadline) {
        const doc = await cdp.evaluate<{ href?: string; ready?: string }>('({ href: location.href, ready: document.readyState })').catch(() => undefined)
        if (doc?.href !== undefined && doc.href !== 'about:blank' && doc.ready !== 'loading') break
        await new Promise((resolve) => setTimeout(resolve, 350))
      }
      const script = buildBridgeScript(this.config.selectors)
      await cdp.evaluate(script)
      let version = await cdp.evaluate<number | undefined>('window.__DSH_DOUBAO__ && window.__DSH_DOUBAO__.version')
      if (version === undefined) {
        // 第一次注入正好撞上导航：文档换了，再注入一次。
        await new Promise((resolve) => setTimeout(resolve, 600))
        await cdp.evaluate(script)
        version = await cdp.evaluate<number | undefined>('window.__DSH_DOUBAO__ && window.__DSH_DOUBAO__.version')
      }
      if (version === undefined) throw new Error('注入脚本未生效：页面里找不到 __DSH_DOUBAO__')
      // 等 React 应用挂载出聊天输入框，避免“连上了但页面还是空的”。
      const inputDeadline = Date.now() + 25000
      while (Date.now() < inputDeadline) {
        const mounted = await cdp.evaluate<boolean>('!!document.querySelector(".tiptap.ProseMirror, textarea, [contenteditable=\"true\"]")').catch(() => false)
        if (mounted) break
        await new Promise((resolve) => setTimeout(resolve, 500))
      }
      const liveUrl = await cdp.evaluate<string>('location.href').catch(() => target!.url)
      const liveTitle = await cdp.evaluate<string>('document.title').catch(() => target!.title)

      this.cdp = cdp
      this.target = target
      this.state = {
        ...this.state,
        connected: true,
        port,
        pageUrl: liveUrl,
        pageTitle: liveTitle,
        lastError: '',
        attachedAt: Date.now(),
      }
      this.log(`[doubao-bridge] attached ${liveUrl} via :${String(port)} (bridge v${String(version)})`)
      await this.refresh()
      return this.status
    } catch (error) {
      this.state = {
        ...this.state,
        connected: false,
        port,
        lastError: error instanceof Error ? error.message : String(error),
      }
      return this.status
    }
  }

  async detach(): Promise<void> {
    if (this.cdp !== null) {
      try { await this.cdp.evaluate('window.__DSH_DOUBAO__ && (window.__DSH_DOUBAO__.version = 0)') } catch { /* ignore */ }
      this.cdp.close()
    }
    this.cdp = null
    this.target = null
    this.state = { ...this.state, connected: false, attachedAt: 0 }
  }

  /** 拉一次页面快照并更新状态。 */
  async refresh(): Promise<BridgeStatus> {
    if (this.cdp === null) return this.status
    try {
      let raw: RawSnapshot
      try {
        raw = await this.cdp.evaluate<RawSnapshot>('window.__DSH_DOUBAO__.snapshot()')
      } catch (error) {
        // 豆包内部跳转（新对话/换页）会换文档，注入脚本随之消失；这里补注入后重试一次。
        const version = await this.cdp.evaluate<number | undefined>('window.__DSH_DOUBAO__ && window.__DSH_DOUBAO__.version').catch(() => undefined)
        if (version !== undefined) throw error
        await this.cdp.evaluate(buildBridgeScript(this.config.selectors))
        raw = await this.cdp.evaluate<RawSnapshot>('window.__DSH_DOUBAO__.snapshot()')
      }
      const messages = Array.isArray(raw.messages) ? raw.messages.slice(-this.config.maxMessages) : []
      const changed = messages.length !== this.state.messages.length
        || messages.some((message, index) => {
          const previous = this.state.messages[index]
          return previous === undefined || previous.text !== message.text || previous.role !== message.role
        })
      this.state = {
        ...this.state,
        connected: true,
        pageUrl: typeof raw.url === 'string' ? raw.url : this.state.pageUrl,
        pageTitle: typeof raw.title === 'string' ? raw.title : this.state.pageTitle,
        streaming: raw.streaming === true,
        inputReady: raw.inputReady === true,
        sendReady: raw.sendReady === true,
        messages,
        rev: changed ? this.state.rev + 1 : this.state.rev,
        updatedAt: Date.now(),
        lastError: raw.ok === false ? String(raw.error ?? 'snapshot failed') : '',
      }
    } catch (error) {
      this.state = {
        ...this.state,
        connected: false,
        lastError: error instanceof Error ? error.message : String(error),
      }
    }
    return this.status
  }

  async probe(): Promise<ProbeResult> {
    if (this.cdp === null) {
      const status = await this.attach()
      if (!status.connected) return { ok: false, error: status.lastError }
    }
    try {
      return await this.cdp!.evaluate<ProbeResult>('window.__DSH_DOUBAO__.probe()')
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) }
    }
  }

  /** 填写输入框；先走页面内 execCommand，失败再用 CDP Input.insertText。 */
  async fill(text: string): Promise<{ ok: boolean; method: string; error?: string }> {
    if (this.cdp === null) return { ok: false, method: 'none', error: '未连接豆包页面' }
    try {
      const result = await this.cdp.evaluate<{ ok?: boolean; text?: string; error?: string }>(
        `window.__DSH_DOUBAO__.fill(${JSON.stringify(text)})`,
      )
      if (result?.ok === true) return { ok: true, method: 'execCommand' }

      const focus = await this.cdp.evaluate<{ ok?: boolean; error?: string }>('window.__DSH_DOUBAO__.focusInput()')
      if (focus?.ok !== true) return { ok: false, method: 'none', error: focus?.error ?? result?.error ?? 'INPUT_NOT_FOUND' }
      await this.cdp.send('Input.insertText', { text })
      const current = await this.cdp.evaluate<string>('window.__DSH_DOUBAO__.inputText()')
      if (current.trim() === '') return { ok: false, method: 'insertText', error: '输入框仍为空' }
      return { ok: true, method: 'insertText' }
    } catch (error) {
      return { ok: false, method: 'none', error: error instanceof Error ? error.message : String(error) }
    }
  }

  /** 提交当前输入（发送按钮优先，回退 Enter）。 */
  async submit(): Promise<{ ok: boolean; via?: string; error?: string }> {
    if (this.cdp === null) return { ok: false, error: '未连接豆包页面' }
    try {
      const result = await this.cdp.evaluate<{ ok?: boolean; via?: string; error?: string }>('window.__DSH_DOUBAO__.submit()')
      if (result?.ok === true) return { ok: true, via: result.via }
      return { ok: false, error: result?.error ?? 'SEND_NOT_FOUND' }
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) }
    }
  }

  /**
   * 发一条消息并等待豆包回复。
   * 以“发送前的消息条数”为基线，等新的 assistant 消息出现且连续两次不变。
   */
  async send(
    text: string,
    options: {
      wait?: boolean
      timeoutMs?: number
      /** 每次抓到新的回复文本时回调，用于把豆包的流式输出转给 DSH。 */
      onUpdate?: (reply: string, streaming: boolean) => void
    } = {},
  ): Promise<SendResult> {
    const wait = options.wait !== false
    const timeoutMs = options.timeoutMs ?? this.config.waitTimeoutMs
    if (!this.connected) {
      const status = await this.attach()
      if (!status.connected) {
        return { ok: false, sent: false, reply: '', waitedMs: 0, error: status.lastError }
      }
    }

    const before = await this.refresh()
    const baseline = before.messages.length

    const filled = await this.fill(text)
    if (!filled.ok) return { ok: false, sent: false, reply: '', waitedMs: 0, error: filled.error ?? '填写失败' }
    await new Promise((resolve) => setTimeout(resolve, 120))
    const submitted = await this.submit()
    if (!submitted.ok) return { ok: false, sent: false, reply: '', waitedMs: 0, error: submitted.error ?? '发送失败' }

    if (!wait) return { ok: true, sent: true, reply: '', waitedMs: 0, via: submitted.via }

    const started = Date.now()
    let lastText = ''
    let stable = 0
    let sawNew = false

    while (Date.now() - started < timeoutMs) {
      await new Promise((resolve) => setTimeout(resolve, 700))
      const snapshot = await this.refresh()
      if (!snapshot.connected) break
      const newMessages = snapshot.messages.slice(baseline)
      const assistant = [...newMessages].reverse().find((message) => message.role === 'assistant')
      if (assistant !== undefined && assistant.text !== '') {
        sawNew = true
        if (assistant.text === lastText && snapshot.streaming === false) {
          stable += 1
        } else {
          stable = 0
          if (assistant.text !== lastText) options.onUpdate?.(assistant.text, snapshot.streaming)
          lastText = assistant.text
        }
        if (stable >= 2) {
          options.onUpdate?.(assistant.text, false)
          return { ok: true, sent: true, reply: assistant.text, waitedMs: Date.now() - started, via: submitted.via }
        }
      }
    }

    options.onUpdate?.(lastText, false)
    return {
      ok: sawNew,
      sent: true,
      reply: lastText,
      waitedMs: Date.now() - started,
      via: submitted.via,
      error: sawNew ? '等待回复超时，已返回当前最后一段内容' : '等待回复超时，没有检测到新的回复',
    }
  }

  /** 提供端口诊断，不建立连接。 */
  async diagnosePort(port = this.config.cdpPort): Promise<{ ok: boolean; version?: Record<string, unknown>; targets?: CdpTarget[]; error?: string }> {
    const version = await cdpVersion(port)
    if (version === undefined) return { ok: false, error: `127.0.0.1:${String(port)} 不是可用的 CDP 端口` }
    try {
      const targets = await listCdpTargets(port)
      return { ok: true, version, targets }
    } catch (error) {
      return { ok: false, version, error: error instanceof Error ? error.message : String(error) }
    }
  }
}
