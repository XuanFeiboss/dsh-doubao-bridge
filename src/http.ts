/**
 * 面板用的本地 HTTP API：状态、SSE 推送、发送、连接、探测。
 *
 * 只在 DSH web profile 里注册；headless 下自动跳过。所有请求要求
 * 插件启动时生成的一次性 token，token 通过 index 注入写进页面全局。
 */

import type { IncomingMessage, ServerResponse } from 'node:http'
import type { DoubaoBridge } from './bridge/manager.js'
import type { BridgeStatus } from './bridge/types.js'

export interface WebRouteLike {
  kind: 'exact' | 'prefix'
  path: string
  handler: (req: IncomingMessage, res: ServerResponse) => void | Promise<void>
}

export interface WebServerLike {
  register: (route: WebRouteLike) => () => void
}

const BASE = '/dsh-doubao-bridge'

function sendJson(res: ServerResponse, status: number, value: unknown): void {
  const body = JSON.stringify(value)
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'content-length': Buffer.byteLength(body),
  })
  res.end(body)
}

async function readJson(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    size += buffer.length
    if (size > 1024 * 1024) throw new Error('请求体超过 1MB')
    chunks.push(buffer)
  }
  if (chunks.length === 0) return {}
  const text = Buffer.concat(chunks).toString('utf8').trim()
  if (text === '') return {}
  const parsed = JSON.parse(text) as unknown
  return typeof parsed === 'object' && parsed !== null ? parsed as Record<string, unknown> : {}
}

export interface HttpApi {
  routes: WebRouteLike[]
  publish: (status: BridgeStatus) => void
  close: () => void
  clientCount: () => number
}

export function createHttpApi(bridge: DoubaoBridge, token: string): HttpApi {
  const clients = new Set<ServerResponse>()
  const heartbeat = setInterval(() => {
    for (const res of clients) {
      try { res.write(': ping\n\n') } catch { clients.delete(res) }
    }
  }, 15000)
  heartbeat.unref?.()

  const authorized = (req: IncomingMessage, url: URL): boolean => {
    const header = req.headers['x-doubao-token']
    const provided = (Array.isArray(header) ? header[0] : header) ?? url.searchParams.get('token') ?? ''
    return provided === token
  }

  const publish = (status: BridgeStatus): void => {
    if (clients.size === 0) return
    const payload = `event: state\ndata: ${JSON.stringify(status)}\n\n`
    for (const res of clients) {
      try { res.write(payload) } catch { clients.delete(res) }
    }
  }

  const handler = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1')
    if (!authorized(req, url)) {
      sendJson(res, 401, { ok: false, error: 'token 无效' })
      return
    }
    const path = url.pathname.slice(BASE.length) || '/'

    if (req.method === 'GET' && path === '/state') {
      const status = bridge.connected ? await bridge.refresh() : bridge.status
      sendJson(res, 200, status)
      return
    }

    if (req.method === 'GET' && path === '/probe') {
      sendJson(res, 200, await bridge.probe())
      return
    }

    if (req.method === 'GET' && path === '/events') {
      res.writeHead(200, {
        'content-type': 'text/event-stream; charset=utf-8',
        'cache-control': 'no-store',
        connection: 'keep-alive',
        'x-accel-buffering': 'no',
      })
      res.write(`event: state\ndata: ${JSON.stringify(bridge.connected ? await bridge.refresh() : bridge.status)}\n\n`)
      clients.add(res)
      req.on('close', () => { clients.delete(res) })
      return
    }

    if (req.method === 'POST' && path === '/attach') {
      const body = await readJson(req).catch((): Record<string, unknown> => ({}))
      const port = typeof body.port === 'number' ? body.port : undefined
      const status = await bridge.attach(port)
      publish(status)
      sendJson(res, 200, status)
      return
    }

    if (req.method === 'POST' && path === '/send') {
      const body = await readJson(req).catch((): Record<string, unknown> => ({}))
      const text = typeof body.text === 'string' ? body.text.trim() : ''
      if (text === '') {
        sendJson(res, 400, { ok: false, error: 'text 为空' })
        return
      }
      const result = await bridge.send(text, { wait: false })
      publish(bridge.status)
      sendJson(res, 200, result)
      return
    }

    sendJson(res, 404, { ok: false, error: `未知路径 ${path}` })
  }

  const routes: WebRouteLike[] = [
    { kind: 'prefix', path: BASE, handler },
  ]

  return {
    routes,
    publish,
    close: () => {
      clearInterval(heartbeat)
      for (const res of clients) {
        try { res.end() } catch { /* ignore */ }
      }
      clients.clear()
    },
    clientCount: () => clients.size,
  }
}

export const HTTP_BASE_PATH = BASE
