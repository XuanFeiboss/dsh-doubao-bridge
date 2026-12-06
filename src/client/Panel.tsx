/**
 * 豆包桥面板：composer 里一个小胶囊入口，点开是右侧固定抽屉。
 *
 * 数据走同源 HTTP + SSE；token 由宿主在 index.html 注入，避免本地端口裸奔。
 */

import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { BridgeStatus } from '../bridge/types.js'
import { CSS, STYLE_ID } from './styles.js'

declare global {
  interface Window {
    __DSH_DOUBAO_BRIDGE__?: { token: string; base: string }
  }
}

interface ApiResult {
  ok?: boolean
  error?: string
}

function apiConfig(): { token: string; base: string } | undefined {
  return window.__DSH_DOUBAO_BRIDGE__
}

async function call(path: string, init: RequestInit = {}): Promise<Response> {
  const config = apiConfig()
  if (config === undefined) throw new Error('面板 API 未注入：确认使用 web profile 并重启 DSH')
  const headers = new Headers(init.headers)
  headers.set('x-doubao-token', config.token)
  if (init.body !== undefined && !headers.has('content-type')) headers.set('content-type', 'application/json')
  return await fetch(`${config.base}${path}`, { ...init, headers })
}

const sleep = async (ms: number): Promise<void> => await new Promise((resolve) => setTimeout(resolve, ms))

/** 插件路由刚注册时浏览器可能先撞上空窗期，读状态做几次退避重试，避免面板闪一条 fetch failed。 */
async function callRetry(path: string, init: RequestInit = {}, attempts = 4): Promise<Response> {
  let last: unknown
  for (let index = 0; index < attempts; index += 1) {
    try {
      return await call(path, init)
    } catch (cause) {
      last = cause
      if (index < attempts - 1) await sleep(350 * (index + 1))
    }
  }
  throw last instanceof Error ? last : new Error(String(last))
}

function useStyles(): void {
  useEffect(() => {
    if (document.getElementById(STYLE_ID) !== null) return
    const style = document.createElement('style')
    style.id = STYLE_ID
    style.textContent = CSS
    document.head.append(style)
  }, [])
}

function relativeTime(timestamp: number): string {
  if (timestamp <= 0) return '尚未同步'
  const delta = Math.max(0, Date.now() - timestamp)
  if (delta < 2000) return '刚刚'
  if (delta < 60000) return `${String(Math.round(delta / 1000))} 秒前`
  return `${String(Math.round(delta / 60000))} 分钟前`
}

export function DoubaoBridgeDock() {
  useStyles()
  const [open, setOpen] = useState(false)
  const [status, setStatus] = useState<BridgeStatus | null>(null)
  const [error, setError] = useState('')
  const [draft, setDraft] = useState('')
  const [busy, setBusy] = useState(false)
  const listRef = useRef<HTMLDivElement>(null)

  const connected = status?.connected === true

  useEffect(() => {
    if (!open) return
    let alive = true
    let source: EventSource | undefined

    const load = async (): Promise<void> => {
      try {
        const response = await callRetry('/state')
        if (!response.ok) throw new Error(`HTTP ${String(response.status)}`)
        const next = await response.json() as BridgeStatus
        if (alive) {
          setStatus(next)
          // 自动连接在后台重试时，lastError 会短暂是 CDP 连接错误；未连接时不把它当面板错误弹出来。
          if (next.connected) setError(next.lastError === '' ? '' : next.lastError)
        }
      } catch (cause) {
        if (alive) setError(cause instanceof Error ? cause.message : String(cause))
      }
    }

    void load()

    const config = apiConfig()
    if (config !== undefined && typeof EventSource !== 'undefined') {
      try {
        source = new EventSource(`${config.base}/events?token=${encodeURIComponent(config.token)}`)
        source.addEventListener('state', (event) => {
          try {
            const next = JSON.parse((event as MessageEvent).data as string) as BridgeStatus
            if (alive) {
              setStatus(next)
              if (next.connected) setError(next.lastError === '' ? '' : next.lastError)
            }
          } catch { /* ignore malformed frame */ }
        })
        source.addEventListener('error', () => { /* 轮询兜底 */ })
      } catch { source = undefined }
    }

    const timer = window.setInterval(() => { void load() }, 2500)
    return () => {
      alive = false
      window.clearInterval(timer)
      source?.close()
    }
  }, [open])

  useEffect(() => {
    if (!open) return
    const list = listRef.current
    if (list !== null) list.scrollTop = list.scrollHeight
  }, [open, status?.messages.length, status?.rev])

  const attach = async (): Promise<void> => {
    setBusy(true)
    setError('')
    try {
      const response = await callRetry('/attach', { method: 'POST', body: JSON.stringify({}) })
      const result = await response.json() as BridgeStatus & ApiResult
      setStatus(result)
      if (result.connected !== true) setError(result.lastError !== '' ? result.lastError : '连接失败')
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }

  const send = async (): Promise<void> => {
    const text = draft.trim()
    if (text === '' || busy) return
    setBusy(true)
    setError('')
    try {
      const response = await callRetry('/send', { method: 'POST', body: JSON.stringify({ text }) })
      const result = await response.json() as ApiResult
      if (result.ok !== true) throw new Error(result.error ?? '发送失败')
      setDraft('')
      window.setTimeout(() => { void call('/state').then(async (res) => setStatus(await res.json() as BridgeStatus)).catch(() => {}) }, 500)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }

  const messages = status?.messages ?? []

  return (
    <>
      <button
        type="button"
        className="dsh-doubao-toggle"
        title="豆包桥：实时镜像与发送"
        onClick={() => setOpen(true)}
      >
        <span className={`dsh-doubao-dot${connected ? ' on' : ''}`} />
        豆包{connected ? ` ${String(messages.length)}` : ''}
      </button>
      {open && createPortal(
        <div className="dsh-doubao-drawer" role="dialog" aria-label="豆包桥">
          <div className="dsh-doubao-head">
            <div className="grow">
              <div className="dsh-doubao-title">豆包桥</div>
              <div className="dsh-doubao-sub">
                {connected ? `${status?.pageTitle ?? '已连接'} · ${String(messages.length)} 条` : '未连接'}
                {' · '}
                {relativeTime(status?.updatedAt ?? 0)}
              </div>
            </div>
            <button type="button" className="dsh-doubao-icon-btn" disabled={busy} onClick={() => { void attach() }}>
              {connected ? '重连' : '连接'}
            </button>
            <button type="button" className="dsh-doubao-icon-btn" onClick={() => setOpen(false)}>
              关闭
            </button>
          </div>

          {error !== '' && <div className="dsh-doubao-error">{error}</div>}

          <div className="dsh-doubao-list" ref={listRef}>
            {messages.length === 0 && (
              <div className="dsh-doubao-empty">
                还没有同步到消息。<br />
                先点「连接」，确保豆包开着对话页；<br />
                若连不上，运行 doubao_doctor 查看端口。
              </div>
            )}
            {messages.map((message, index) => (
              <div key={`${message.id}-${String(index)}`} className={`dsh-doubao-row ${message.role}`}>
                <div className="dsh-doubao-who">{message.role === 'user' ? '我' : '豆包'}</div>
                <div className="dsh-doubao-bubble">{message.text}</div>
              </div>
            ))}
          </div>

          <div className="dsh-doubao-compose">
            <textarea
              className="dsh-doubao-input"
              value={draft}
              placeholder={connected ? '发到豆包…（Enter 发送，Shift+Enter 换行）' : '先连接豆包'}
              onChange={(event) => setDraft(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && !event.shiftKey) {
                  event.preventDefault()
                  void send()
                }
              }}
            />
            <div className="dsh-doubao-actions">
              <span className="hint">
                {status?.streaming === true ? '豆包正在生成…' : (connected ? '已连接 · 双向同步' : '未连接')}
              </span>
              <button type="button" className="dsh-doubao-send" disabled={busy || draft.trim() === ''} onClick={() => { void send() }}>
                {busy ? '…' : '发送'}
              </button>
            </div>
          </div>
        </div>,
        document.body,
      )}
    </>
  )
}
