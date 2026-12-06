/**
 * 极简 Chrome DevTools Protocol 客户端。
 *
 * 只依赖 Node 22+ 自带的 fetch / WebSocket：列 target、连 page、Runtime.evaluate、
 * Input.insertText。不引入 chrome-remote-interface 之类的依赖，插件安装更轻。
 */

export interface CdpTarget {
  id: string
  title: string
  url: string
  type: string
  webSocketDebuggerUrl?: string
}

interface PendingCall {
  resolve: (value: unknown) => void
  reject: (error: Error) => void
  timer: NodeJS.Timeout
}

export class CdpClient {
  private readonly ws: WebSocket
  private nextId = 1
  private readonly pending = new Map<number, PendingCall>()
  private closed = false

  private constructor(ws: WebSocket) {
    this.ws = ws
    ws.addEventListener('message', (event: MessageEvent) => {
      const raw = typeof event.data === 'string' ? event.data : Buffer.from(event.data as ArrayBuffer).toString('utf8')
      let frame: { id?: number; result?: unknown; error?: { message?: string; data?: string } }
      try {
        frame = JSON.parse(raw) as typeof frame
      } catch {
        return
      }
      if (typeof frame.id !== 'number') return
      const call = this.pending.get(frame.id)
      if (call === undefined) return
      this.pending.delete(frame.id)
      clearTimeout(call.timer)
      if (frame.error !== undefined) {
        call.reject(new Error(`CDP ${String(frame.error.message ?? 'error')}${frame.error.data === undefined ? '' : `: ${frame.error.data}`}`))
      } else {
        call.resolve(frame.result)
      }
    })
    ws.addEventListener('close', () => {
      this.closed = true
      for (const [, call] of this.pending) {
        clearTimeout(call.timer)
        call.reject(new Error('CDP connection closed'))
      }
      this.pending.clear()
    })
    ws.addEventListener('error', () => {
      // close 事件会负责清理；这里只避免未处理的 error 事件。
    })
  }

  static async connect(wsUrl: string, timeoutMs = 10000): Promise<CdpClient> {
    const ws = new WebSocket(wsUrl)
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        try { ws.close() } catch { /* ignore */ }
        reject(new Error(`CDP WebSocket 连接超时（${timeoutMs}ms）`))
      }, timeoutMs)
      ws.addEventListener('open', () => {
        clearTimeout(timer)
        resolve()
      }, { once: true })
      ws.addEventListener('error', () => {
        clearTimeout(timer)
        reject(new Error('CDP WebSocket 连接失败'))
      }, { once: true })
    })
    return new CdpClient(ws)
  }

  get isClosed(): boolean {
    return this.closed
  }

  async send<T = unknown>(method: string, params: Record<string, unknown> = {}, timeoutMs = 20000): Promise<T> {
    if (this.closed) throw new Error('CDP 连接已关闭')
    const id = this.nextId++
    const payload = JSON.stringify({ id, method, params })
    return await new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id)
        reject(new Error(`CDP ${method} 超时（${timeoutMs}ms）`))
      }, timeoutMs)
      this.pending.set(id, {
        resolve: (value) => { resolve(value as T) },
        reject,
        timer,
      })
      try {
        this.ws.send(payload)
      } catch (error) {
        clearTimeout(timer)
        this.pending.delete(id)
        reject(error instanceof Error ? error : new Error(String(error)))
      }
    })
  }

  /** 在页面主世界求值，按值返回；异常会变成 rejection。 */
  async evaluate<T = unknown>(expression: string, timeoutMs = 20000): Promise<T> {
    const result = await this.send<{
      result?: { value?: unknown; description?: string }
      exceptionDetails?: { text?: string; exception?: { description?: string } }
    }>('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
      userGesture: true,
    }, timeoutMs)
    if (result.exceptionDetails !== undefined) {
      const detail = result.exceptionDetails.exception?.description ?? result.exceptionDetails.text ?? '页面脚本异常'
      throw new Error(detail.slice(0, 600))
    }
    return result.result?.value as T
  }

  close(): void {
    this.closed = true
    try { this.ws.close() } catch { /* ignore */ }
  }
}

/** 读取 /json/list。 */
export async function listCdpTargets(port: number, timeoutMs = 2500): Promise<CdpTarget[]> {
  const response = await fetch(`http://127.0.0.1:${String(port)}/json/list`, {
    signal: AbortSignal.timeout(timeoutMs),
  })
  if (!response.ok) throw new Error(`CDP /json/list 返回 HTTP ${String(response.status)}`)
  const data = await response.json() as CdpTarget[]
  return Array.isArray(data) ? data : []
}

/** 读取 /json/version 判断端口是否为 DevTools 端点。 */
export async function cdpVersion(port: number, timeoutMs = 1500): Promise<Record<string, unknown> | undefined> {
  try {
    const response = await fetch(`http://127.0.0.1:${String(port)}/json/version`, {
      signal: AbortSignal.timeout(timeoutMs),
    })
    if (!response.ok) return undefined
    return await response.json() as Record<string, unknown>
  } catch {
    return undefined
  }
}

/** 从 target 列表里挑最像豆包的页面。 */
export function pickDoubaoTarget(targets: CdpTarget[]): CdpTarget | undefined {
  const pages = targets.filter((target) => target.type === 'page' && typeof target.webSocketDebuggerUrl === 'string')
  const score = (target: CdpTarget): number => {
    const text = `${target.url} ${target.title}`.toLowerCase()
    let value = 0
    if (text.includes('doubao')) value += 10
    if (text.includes('豆包')) value += 10
    if (text.includes('flow')) value += 3
    if (text.startsWith('devtools://')) value -= 100
    if (text.includes('chrome://')) value -= 50
    return value
  }
  return pages.sort((a, b) => score(b) - score(a))[0]
}
