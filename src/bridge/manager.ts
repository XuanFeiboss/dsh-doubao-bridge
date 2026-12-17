/**
 * 豆包桥核心：连接 → 注入 → 快照 → 填写/提交 → 等回复。
 *
 * 连接失败不抛给调用方，而是写进 status.lastError，让工具和面板都能展示
 * “为什么没连上”，避免一次失败就把插件打挂。
 */

import { buildBridgeScript } from './injected.js'
import { CdpClient, cdpVersion, listCdpTargets, pickDoubaoTarget, type CdpTarget } from './cdp.js'
import type {
  BridgeStatus,
  ChooseOptionResult,
  ClickControlResult,
  CloudStatus,
  DoubaoMessage,
  DoubaoSnapshot,
  NewChatResult,
  OpenOptionsResult,
  ProbeResult,
  SendResult,
  UiState,
} from './types.js'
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
  private lastSent = ''
  private lastUploads: string[] = []
  private lastUiRevision = -1
  private lastUiAt = 0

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
    model: '',
    workspace: '',
    runtime: '',
    workspaceKind: 'unknown',
  }

  constructor(config: Config, log: (message: string) => void = () => {}) {
    this.config = config
    this.log = log
  }

  get status(): BridgeStatus {
    return { ...this.state, messages: [...this.state.messages] }
  }

  /** 配置里显式指定的豆包可执行文件路径（可能为空）。 */
  get doubaoExe(): string {
    return typeof this.config.doubaoExe === 'string' ? this.config.doubaoExe : ''
  }

  /** 最近一次真正填进豆包输入框的完整文本，供诊断/测试使用。 */
  get lastSentText(): string {
    return this.lastSent
  }

  /** 最近一次成功塞进豆包 file input 的附件路径。 */
  get lastUploadedFiles(): readonly string[] {
    return [...this.lastUploads]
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
    this.lastUiRevision = -1
    this.state = {
      ...this.state,
      connected: false,
      attachedAt: 0,
      model: '',
      workspace: '',
      runtime: '',
      workspaceKind: 'unknown',
    }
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
      // 页面没有变化时不重复扫描整页控件；有变化或超过 5 秒时刷新模型/工作区/运行环境。
      const revision = typeof raw.revision === 'number' ? raw.revision : -1
      if (revision !== this.lastUiRevision || Date.now() - this.lastUiAt > 5000) {
        this.lastUiRevision = revision
        this.lastUiAt = Date.now()
        await this.refreshUi()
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

  /** 只刷新 UI 状态（模型/工作区/运行环境），不重建消息快照。 */
  private async refreshUi(): Promise<void> {
    if (this.cdp === null) return
    try {
      const ui = await this.cdp.evaluate<Partial<UiState>>('window.__DSH_DOUBAO__.uiState(false)')
      if (ui?.ok !== true) return
      this.state = {
        ...this.state,
        model: typeof ui.model === 'string' ? ui.model : this.state.model,
        workspace: typeof ui.workspace === 'string' ? ui.workspace : this.state.workspace,
        runtime: typeof ui.runtime === 'string' ? ui.runtime : this.state.runtime,
        workspaceKind: ui.workspaceKind === 'local' || ui.workspaceKind === 'cloud' ? ui.workspaceKind : this.state.workspaceKind,
      }
    } catch { /* UI 探测失败不影响主状态 */ }
  }

  private async ensureUiReady(): Promise<string | undefined> {
    if (!this.connected) {
      const status = await this.attach()
      if (!status.connected) return status.lastError
    }
    return undefined
  }

  /** 读取当前模型、工作区、运行环境、模式开关与可见控件。 */
  async uiState(options: { controls?: boolean } = {}): Promise<UiState> {
    const error = await this.ensureUiReady()
    if (error !== undefined) return emptyUiState(error)
    try {
      const result = await this.cdp!.evaluate<UiState>(
        `window.__DSH_DOUBAO__.uiState(${options.controls === true ? 'true' : 'false'})`,
      )
      if (result?.ok !== true) return emptyUiState(result?.error ?? 'uiState 失败')
      this.state = {
        ...this.state,
        model: result.model ?? this.state.model,
        workspace: result.workspace ?? this.state.workspace,
        runtime: result.runtime ?? this.state.runtime,
        workspaceKind: result.workspaceKind ?? this.state.workspaceKind,
      }
      return result
    } catch (err) {
      return emptyUiState(err instanceof Error ? err.message : String(err))
    }
  }

  /** 展开一个下拉菜单（model / workspace / runtime / mode / 任意可见文本或 CSS 选择器）并返回选项。 */
  async openOptions(target: string): Promise<OpenOptionsResult> {
    const error = await this.ensureUiReady()
    if (error !== undefined) return { ok: false, target, options: [], error }
    try {
      const result = await this.cdp!.evaluate<OpenOptionsResult>(
        `window.__DSH_DOUBAO__.openOptions(${JSON.stringify(target)})`,
      )
      return result ?? { ok: false, target, options: [], error: '空结果' }
    } catch (err) {
      return { ok: false, target, options: [], error: err instanceof Error ? err.message : String(err) }
    }
  }

  /** 在指定下拉菜单中选择一个选项（按文本/别名匹配）。 */
  async chooseOption(target: string, value: string): Promise<ChooseOptionResult> {
    const error = await this.ensureUiReady()
    if (error !== undefined) return { ok: false, target, error }
    try {
      const result = await this.cdp!.evaluate<ChooseOptionResult>(
        `window.__DSH_DOUBAO__.chooseOption(${JSON.stringify(target)}, ${JSON.stringify(value)})`,
      )
      if (result?.ok === true) await this.refresh()
      return result ?? { ok: false, target, error: '空结果' }
    } catch (err) {
      return { ok: false, target, error: err instanceof Error ? err.message : String(err) }
    }
  }

  /** 按可见文本、aria-label、data-testid 或 CSS 选择器点击任意控件（按钮/开关/菜单项）。 */
  async clickControl(needle: string): Promise<ClickControlResult> {
    const error = await this.ensureUiReady()
    if (error !== undefined) return { ok: false, error }
    try {
      const result = await this.cdp!.evaluate<ClickControlResult>(
        `window.__DSH_DOUBAO__.clickControl(${JSON.stringify(needle)})`,
      )
      if (result?.ok === true) await this.refresh()
      return result ?? { ok: false, error: '空结果' }
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) }
    }
  }

  /** 关闭当前打开的菜单/弹层（Esc）。 */
  async closeMenus(): Promise<void> {
    if (this.cdp === null) return
    try { await this.cdp.evaluate('window.__DSH_DOUBAO__.closeMenus()') } catch { /* ignore */ }
  }

  /** 点击“新对话/新建对话”。 */
  async newChat(): Promise<NewChatResult> {
    const error = await this.ensureUiReady()
    if (error !== undefined) return { ok: false, error }
    try {
      const result = await this.cdp!.evaluate<NewChatResult>('window.__DSH_DOUBAO__.newChat()')
      if (result?.ok === true) {
        await new Promise((resolve) => setTimeout(resolve, 500))
        await this.refresh()
      }
      return result ?? { ok: false, error: '空结果' }
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) }
    }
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

  /** 读取豆包工作当前运行环境（本地电脑/云电脑）。 */
  async cloudStatus(): Promise<CloudStatus> {
    if (!this.connected) {
      const status = await this.attach()
      if (!status.connected) return { ok: false, mode: 'unknown', inputReady: false, sendReady: false, url: '', title: '', body: '', error: status.lastError }
    }
    try {
      return await this.cdp!.evaluate<CloudStatus>('window.__DSH_DOUBAO__.cloudStatus()')
    } catch (error) {
      return { ok: false, mode: 'unknown', inputReady: false, sendReady: false, url: '', title: '', body: '', error: error instanceof Error ? error.message : String(error) }
    }
  }

  /** 切到豆包工作 → 工作任务 → 云电脑。已经处于云电脑时直接返回。 */
  async ensureCloudRuntime(): Promise<CloudStatus> {
    if (!this.connected) {
      const status = await this.attach()
      if (!status.connected) return { ok: false, mode: 'unknown', inputReady: false, sendReady: false, url: '', title: '', body: '', error: status.lastError }
    }
    try {
      const result = await this.cdp!.evaluate<CloudStatus>('window.__DSH_DOUBAO__.ensureCloudRuntime()')
      if (result.mode !== 'cloud') {
        return { ...result, ok: false, error: result.error ?? '没有找到云电脑入口；请确认豆包工作已登录并打开“工作任务”' }
      }
      return result
    } catch (error) {
      return { ok: false, mode: 'unknown', inputReady: false, sendReady: false, url: '', title: '', body: '', error: error instanceof Error ? error.message : String(error) }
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
      /** DSH 取消信号。 */
      signal?: AbortSignal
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
    if (options.signal?.aborted === true) return { ok: false, sent: false, reply: '', waitedMs: 0, error: '请求已取消' }
    const baseline = before.messages.length

    const filled = await this.fill(text)
    if (!filled.ok) return { ok: false, sent: false, reply: '', waitedMs: 0, error: filled.error ?? '填写失败' }
    this.lastSent = text
    await new Promise((resolve) => setTimeout(resolve, 120))
    const submitted = await this.submit()
    if (!submitted.ok) return { ok: false, sent: false, reply: '', waitedMs: 0, error: submitted.error ?? '发送失败' }

    if (!wait) return { ok: true, sent: true, reply: '', waitedMs: 0, via: submitted.via }

    const started = Date.now()
    let lastText = ''
    let lastChangeAt = 0
    let sawNew = false
    let failures = 0
    // 豆包页面的“停止生成”按钮有时在生成结束后还留在 DOM 里，不能只靠
    // streaming 标记判断收尾；以“文本静默时间”兜底，避免已经输出完却一直
    // 等到 waitTimeoutMs 才把最后一段交给 DSH。
    const pollMs = 300
    const stoppedQuietMs = 1200
    const streamingQuietMs = 2200

    while (Date.now() - started < timeoutMs) {
      if (options.signal?.aborted) {
        options.onUpdate?.(lastText, false)
        return { ok: false, sent: true, reply: lastText, waitedMs: Date.now() - started, via: submitted.via, error: '请求已取消' }
      }
      await new Promise((resolve) => setTimeout(resolve, pollMs))
      const snapshot = await this.refresh()
      if (!snapshot.connected) {
        // 页面内部跳转/切换会话时，CDP target 可能短暂失效；补一次 attach
        // 并继续等，而不是立刻把半截回复当成最终结果。
        failures += 1
        if (failures >= 4) break
        await this.attach()
        continue
      }
      failures = 0
      const newMessages = snapshot.messages.slice(baseline)
      const assistant = [...newMessages].reverse().find((message) => message.role === 'assistant')
      if (assistant !== undefined && assistant.text !== '') {
        sawNew = true
        if (assistant.text !== lastText) {
          lastText = assistant.text
          lastChangeAt = Date.now()
          options.onUpdate?.(lastText, snapshot.streaming)
          continue
        }
        const quietMs = lastChangeAt === 0 ? 0 : Date.now() - lastChangeAt
        const quietEnough = quietMs >= (snapshot.streaming ? streamingQuietMs : stoppedQuietMs)
        if (quietEnough) {
          options.onUpdate?.(lastText, false)
          return { ok: true, sent: true, reply: lastText, waitedMs: Date.now() - started, via: submitted.via }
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

  /**
   * 把本机绝对路径的附件塞进豆包页面的 file input。
   *
   * DSH 和豆包必须在同一台机器上（或路径在豆包机器上可见）；否则
   * `DOM.setFileInputFiles` 会失败，适配器会退化为把路径写进提示词。
   */
  async uploadFiles(paths: string[]): Promise<{ ok: boolean; count: number; error?: string }> {
    if (paths.length === 0) return { ok: true, count: 0 }
    if (!this.connected) {
      const status = await this.attach()
      if (!status.connected) return { ok: false, count: 0, error: status.lastError }
    }
    try {
      await this.cdp!.send('DOM.enable')
      let nodeId = await this.findFileInputNode()
      if (nodeId === 0) {
        // 豆包的上传入口有时是“+”按钮，点开后才挂载 file input。
        await this.cdp!.evaluate<boolean>(`(() => {
          const nodes = Array.from(document.querySelectorAll('button, [role="button"], [role="menuitem"]'));
          const hit = nodes.find((node) => {
            const el = node;
            const text = String(el.innerText || el.getAttribute('aria-label') || el.getAttribute('title') || '');
            const rect = el.getBoundingClientRect();
            return rect.width > 1 && rect.height > 1 && /上传|附件|文件|图片|plus|upload|attach/i.test(text);
          });
          if (hit) { hit.click(); return true; }
          return false;
        })()`).catch(() => false)
        await new Promise((resolve) => setTimeout(resolve, 800))
        nodeId = await this.findFileInputNode()
      }
      if (nodeId === 0) return { ok: false, count: 0, error: '豆包页面没有找到 input[type=file]；可能是客户端不支持上传或需要先点“+”' }
      try {
        await this.cdp!.send('DOM.setFileInputFiles', { files: paths, nodeId })
      } catch (error) {
        // 单文件 input 一次塞多个可能被拒绝，退化为逐个设置。
        let count = 0
        for (const path of paths) {
          await this.cdp!.send('DOM.setFileInputFiles', { files: [path], nodeId })
          count += 1
          await new Promise((resolve) => setTimeout(resolve, 250))
        }
        await new Promise((resolve) => setTimeout(resolve, 800))
        return { ok: count > 0, count, ...(count === 0 ? { error: error instanceof Error ? error.message : String(error) } : {}) }
      }
      await new Promise((resolve) => setTimeout(resolve, 1200))
      this.lastUploads = [...paths]
      return { ok: true, count: paths.length }
    } catch (error) {
      return { ok: false, count: 0, error: error instanceof Error ? error.message : String(error) }
    }
  }

  private async findFileInputNode(): Promise<number> {
    if (this.cdp === null) return 0
    try {
      const doc = await this.cdp.send<{ root?: { nodeId?: number } }>('DOM.getDocument', { depth: -1, pierce: true })
      const rootId = doc.root?.nodeId
      if (rootId === undefined) return 0
      const found = await this.cdp.send<{ nodeId?: number }>('DOM.querySelector', {
        nodeId: rootId,
        selector: 'input[type="file"]',
      })
      return found.nodeId ?? 0
    } catch {
      return 0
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

function emptyUiState(error: string): UiState {
  return {
    ok: false,
    model: '',
    workspace: '',
    runtime: '',
    workspaceKind: 'unknown',
    modes: [],
    error,
  }
}
