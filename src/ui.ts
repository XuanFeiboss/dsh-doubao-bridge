/**
 * 设置页宿主半：把 workspace 权限列表暴露给浏览器，并写入当前进程的随机令牌。
 *
 * 浏览器半（client.js）只负责画界面；读/写仍由这里走 workspaceRegistry，
 * 避免客户端直接猜文件路径。路由和 splash-video 一样只挂在 loopback 的
 * DSH webServer 上，并要求 x-dsh-doubao-bridge-token。
 */

import crypto from 'node:crypto'
import type { DesktopMode } from './policy.js'
import { isDesktopMode, readWorkspacePolicy, writeWorkspacePolicy } from './policy.js'

export const POLICY_UI_PATH = '/_dsh-doubao-bridge'

const JSON_LIMIT = 64 * 1024
const TOKEN_HEADER = 'x-dsh-doubao-bridge-token'

interface WorkspaceLike {
  id?: unknown
  path?: unknown
  title?: unknown
}

interface WebRequest {
  url?: string
  method?: string
  headers: Record<string, string | string[] | undefined>
  on(event: 'data' | 'end' | 'error', listener: (chunk?: Buffer | Error) => void): void
  destroy(): void
}

interface WebResponse {
  writeHead(status: number, headers: Record<string, string>): void
  end(body: string): void
  destroy(): void
  headersSent: boolean
}

function sendJson(res: WebResponse, status: number, value: unknown): void {
  const body = `${JSON.stringify(value)}\n`
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': String(Buffer.byteLength(body)),
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
  })
  res.end(body)
}

function sendText(res: WebResponse, status: number, text: string): void {
  res.writeHead(status, {
    'content-type': 'text/plain; charset=utf-8',
    'content-length': String(Buffer.byteLength(text)),
    'cache-control': 'no-store',
  })
  res.end(text)
}

function sameToken(left: unknown, right: string): boolean {
  if (typeof left !== 'string' || left.length !== right.length) return false
  return crypto.timingSafeEqual(Buffer.from(left), Buffer.from(right))
}

function authorized(req: WebRequest, url: URL, token: string): boolean {
  const header = req.headers[TOKEN_HEADER]
  const provided = Array.isArray(header) ? header[0] : header ?? url.searchParams.get('t') ?? ''
  return sameToken(provided, token)
}

function readJson(req: WebRequest): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    let size = 0
    const chunks: Buffer[] = []
    req.on('data', (chunk) => {
      if (!Buffer.isBuffer(chunk)) return
      size += chunk.length
      if (size > JSON_LIMIT) {
        req.destroy()
        reject(Object.assign(new Error('payload too large'), { status: 413 }))
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      try {
        const text = Buffer.concat(chunks).toString('utf8')
        const value: unknown = text === '' ? {} : JSON.parse(text)
        resolve(value !== null && typeof value === 'object' && !Array.isArray(value)
          ? value as Record<string, unknown>
          : {})
      } catch {
        reject(Object.assign(new Error('invalid json'), { status: 400 }))
      }
    })
    req.on('error', (error) => reject(error))
  })
}

function workspaceList(ctx: any, globalMode: DesktopMode) {
  const registry = ctx.get?.('workspaceRegistry') ?? ctx.workspaceRegistry
  const list: WorkspaceLike[] = typeof registry?.list === 'function' ? registry.list() : []
  return {
    globalMode,
    workspaces: list.map((workspace) => {
      const path = typeof workspace.path === 'string' ? workspace.path : ''
      const policy = readWorkspacePolicy(path, globalMode)
      return {
        workspaceId: String(workspace.id ?? path),
        title: String(workspace.title ?? path),
        path,
        mode: policy.mode,
        source: policy.source,
        file: policy.file ?? '',
      }
    }),
  }
}

export function installDesktopPolicyUi(ctx: any, globalMode: DesktopMode, log: (message: string) => void): void {
  const web = ctx.get?.('webServer') ?? ctx.webServer
  if (web === undefined || typeof web.register !== 'function') return

  const token = crypto.randomBytes(16).toString('hex')
  const handler = async (req: WebRequest, res: WebResponse): Promise<void> => {
    try {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1')
      if (!url.pathname.startsWith(POLICY_UI_PATH)) {
        sendText(res, 404, 'not found')
        return
      }
      if (!authorized(req, url, token)) {
        sendJson(res, 403, { error: 'forbidden' })
        return
      }
      const rest = url.pathname.slice(POLICY_UI_PATH.length) || '/'

      if (rest === '/state' && (req.method === 'GET' || req.method === 'HEAD')) {
        sendJson(res, 200, workspaceList(ctx, globalMode))
        return
      }

      if (rest === '/mode' && req.method === 'POST') {
        const body = await readJson(req)
        const workspaceId = typeof body.workspaceId === 'string' ? body.workspaceId : ''
        const mode = body.mode
        if (!isDesktopMode(mode)) {
          sendJson(res, 400, { error: 'mode 只能是 all 或 cloud-only' })
          return
        }
        const registry = ctx.get?.('workspaceRegistry') ?? ctx.workspaceRegistry
        const list: WorkspaceLike[] = typeof registry?.list === 'function' ? registry.list() : []
        const target = list.find((workspace) => String(workspace.id ?? workspace.path) === workspaceId)
        if (target === undefined || typeof target.path !== 'string') {
          sendJson(res, 404, { error: 'workspace 不存在' })
          return
        }
        writeWorkspacePolicy(target.path, mode)
        sendJson(res, 200, { ok: true, ...workspaceList(ctx, globalMode) })
        return
      }

      sendJson(res, 404, { error: 'not found' })
    } catch (error) {
      if (res.headersSent) {
        res.destroy()
        return
      }
      const status = Number((error as { status?: unknown })?.status) || 500
      sendJson(res, status, { error: error instanceof Error ? error.message : 'server error' })
    }
  }

  ctx.effect(() => web.register({ kind: 'prefix', path: POLICY_UI_PATH, handler }))
  ctx.on('webserver/index-inject', (rows: any) => {
    if (!Array.isArray(rows)) return
    const boot = `window.__DSH_DOUBAO_BRIDGE__ = ${JSON.stringify({ base: POLICY_UI_PATH, token })};`
    rows.push({ kind: 'script', placement: 'body', text: boot })
  })
  log(`[doubao-bridge] 桌面权限设置页已挂载：${POLICY_UI_PATH}`)
}
