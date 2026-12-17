/**
 * 无头豆包：用本机 Chromium/Chrome/Edge 的无头模式跑一个本地豆包页面，
 * 通过 CDP 暴露给 dsh-doubao-bridge，当成“豆包”来用。
 *
 * 它是本地模拟页面（不是真实豆包模型）：支持同样的 DOM 协议——
 * 消息节点 / Tiptap 输入框 / 发送按钮 / 模型选择 / 工作区选择 /
 * 本地电脑与云电脑切换 / 深度思考与联网搜索开关 / 新对话 / 文件上传 /
 * 流式回复与工具调用文本协议——因此桥接层、DSH 模型分支和所有 UI 工具
 * 都可以原样作用在它上面。
 */

import { createServer, type Server } from 'node:http'
import { execFileSync, spawn, type ChildProcess } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { AddressInfo } from 'node:net'
import { cdpVersion } from './bridge/cdp.js'

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

export interface HeadlessStatus {
  running: boolean
  port: number
  httpPort: number
  pid: number
  pageUrl: string
  chromium: string
  startedAt: number
  error?: string
}

export interface StartHeadlessOptions {
  /** CDP 调试端口，默认 9333（与插件 cdpPort 一致）。 */
  port?: number
  /** 本地页面 HTTP 端口，默认 0（随机空闲端口）。 */
  httpPort?: number
  /** 显式指定 Chromium/Chrome/Edge 可执行文件。 */
  chromium?: string
  /** 等待调试端口就绪的最长时间（毫秒）。 */
  waitMs?: number
  /** 页面标题（默认“豆包 - 无头版”）。 */
  title?: string
}

interface Instance {
  port: number
  httpPort: number
  server: Server
  child: ChildProcess
  profileDir: string
  chromium: string
  pageUrl: string
  startedAt: number
}

let instance: Instance | null = null

/** 找一个可用的 Chromium 内核浏览器。 */
export function findChromium(): string {
  const fromEnv = process.env.DOUBAO_HEADLESS_CHROMIUM ?? process.env.CHROMIUM ?? process.env.CHROME_PATH ?? ''
  if (fromEnv !== '' && existsSync(fromEnv)) return fromEnv

  const candidates: string[] = []
  if (process.platform === 'win32') {
    const pf = process.env.PROGRAMFILES ?? 'C:\\Program Files'
    const pf86 = process.env['PROGRAMFILES(X86)'] ?? 'C:\\Program Files (x86)'
    const local = process.env.LOCALAPPDATA ?? ''
    candidates.push(
      join(pf, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      join(pf86, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      join(local, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      join(pf, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
      join(pf86, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
      join(local, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
      join(pf, 'Chromium', 'Application', 'chrome.exe'),
    )
  } else if (process.platform === 'darwin') {
    candidates.push(
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      '/Applications/Chromium.app/Contents/MacOS/Chromium',
      '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    )
  } else {
    candidates.push(
      '/usr/local/bin/chromium',
      '/usr/bin/chromium',
      '/usr/bin/chromium-browser',
      '/usr/bin/google-chrome',
      '/usr/bin/google-chrome-stable',
      '/usr/bin/microsoft-edge',
      '/snap/bin/chromium',
    )
    for (const name of ['chromium', 'chromium-browser', 'google-chrome', 'google-chrome-stable']) {
      try {
        const found = execFileSync('which', [name], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
        if (found !== '') candidates.unshift(found)
      } catch { /* ignore */ }
    }
  }
  for (const candidate of candidates) {
    if (candidate !== '' && existsSync(candidate)) return candidate
  }
  return ''
}

function currentStatus(extra: Partial<HeadlessStatus> = {}): HeadlessStatus {
  if (instance === null) {
    return { running: false, port: 0, httpPort: 0, pid: 0, pageUrl: '', chromium: '', startedAt: 0, ...extra }
  }
  return {
    running: instance.child.exitCode === null,
    port: instance.port,
    httpPort: instance.httpPort,
    pid: instance.child.pid ?? 0,
    pageUrl: instance.pageUrl,
    chromium: instance.chromium,
    startedAt: instance.startedAt,
    ...extra,
  }
}

/** 查询当前无头豆包状态。 */
export function headlessStatus(): HeadlessStatus {
  if (instance !== null && instance.child.exitCode !== null) {
    // 进程已经意外退出：清理残留的 HTTP 服务但保留状态用于报错。
    const dead = instance
    instance = null
    try { dead.server.close() } catch { /* ignore */ }
    try { rmSync(dead.profileDir, { recursive: true, force: true }) } catch { /* ignore */ }
    return { running: false, port: dead.port, httpPort: dead.httpPort, pid: 0, pageUrl: dead.pageUrl, chromium: dead.chromium, startedAt: 0, error: '无头豆包进程已退出' }
  }
  return currentStatus()
}

/** 读取并向客户端提供的内置无头页面路径。 */
export function headlessPagePath(): string {
  return fileURLToPath(new URL('../assets/headless-doubao.html', import.meta.url))
}

function killTree(child: ChildProcess): void {
  if (child.pid === undefined) return
  if (process.platform === 'win32') {
    try {
      execFileSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true, timeout: 5000 })
    } catch {
      try { child.kill() } catch { /* ignore */ }
    }
    return
  }
  try { child.kill('SIGTERM') } catch { /* ignore */ }
  setTimeout(() => {
    if (child.exitCode === null) {
      try { child.kill('SIGKILL') } catch { /* ignore */ }
    }
  }, 800).unref?.()
}

/** 启动无头豆包（若已在同一端口运行则复用）。 */
export async function startHeadlessDoubao(options: StartHeadlessOptions = {}): Promise<HeadlessStatus & { reused?: boolean }> {
  const port = options.port ?? 9333
  const waitMs = options.waitMs ?? 20000

  if (instance !== null && instance.child.exitCode === null && instance.port === port) {
    return { ...currentStatus(), reused: true }
  }
  if (instance !== null) await stopHeadlessDoubao()

  const chromium = findChromium()
  if (chromium === '') {
    return currentStatus({ error: '没有找到 Chromium/Chrome/Edge；可设置环境变量 DOUBAO_HEADLESS_CHROMIUM 指定浏览器路径' })
  }
  const pagePath = headlessPagePath()
  if (!existsSync(pagePath)) {
    return currentStatus({ error: `无头页面文件不存在：${pagePath}` })
  }
  const html = readFileSync(pagePath)
  const title = options.title ?? '豆包 - 无头版'

  const server = createServer((req, res) => {
    const url = req.url ?? '/'
    if (url === '/favicon.ico') {
      res.writeHead(204)
      res.end()
      return
    }
    const page = html.toString('utf8').replace(/<title>[^<]*<\/title>/, `<title>${title}</title>`)
    res.writeHead(200, {
      'content-type': 'text/html; charset=utf-8',
      'content-length': Buffer.byteLength(page),
      'cache-control': 'no-store',
    })
    res.end(page)
  })
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(options.httpPort ?? 0, '127.0.0.1', () => resolve())
  })
  const httpPort = (server.address() as AddressInfo).port
  const pageUrl = `http://127.0.0.1:${String(httpPort)}/doubao`

  const profileDir = mkdtempSync(join(tmpdir(), 'dsh-headless-doubao-'))
  const args = [
    '--headless=new',
    '--no-sandbox',
    '--disable-gpu',
    '--disable-dev-shm-usage',
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-background-timer-throttling',
    '--disable-renderer-backgrounding',
    '--disable-backgrounding-occluded-windows',
    '--remote-allow-origins=*',
    `--remote-debugging-port=${String(port)}`,
    `--user-data-dir=${profileDir}`,
    '--window-size=1280,900',
    pageUrl,
  ]
  const child = spawn(chromium, args, { stdio: 'ignore', windowsHide: true })
  child.on('error', () => { /* 退出码/端口超时会兜底 */ })

  const started = Date.now()
  let ready = false
  while (Date.now() - started < waitMs) {
    if (child.exitCode !== null) break
    if (await cdpVersion(port, 800) !== undefined) {
      ready = true
      break
    }
    await sleep(250)
  }
  if (!ready) {
    killTree(child)
    await new Promise<void>((resolve) => server.close(() => resolve()))
    try { rmSync(profileDir, { recursive: true, force: true }) } catch { /* ignore */ }
    return currentStatus({
      port,
      httpPort,
      pageUrl,
      chromium,
      error: child.exitCode !== null
        ? `无头浏览器启动后立即退出（退出码 ${String(child.exitCode)}）；可能缺少依赖或被沙箱拦截`
        : `${String(Math.round(waitMs / 1000))} 秒内调试端口 ${String(port)} 没有就绪；端口可能已被占用`,
    })
  }

  instance = { port, httpPort, server, child, profileDir, chromium, pageUrl: pageUrl, startedAt: Date.now() }
  child.on('exit', () => { /* headlessStatus() 会清理 */ })
  return currentStatus()
}

/** 停止无头豆包，释放端口和临时用户目录。 */
export async function stopHeadlessDoubao(): Promise<HeadlessStatus> {
  if (instance === null) return currentStatus()
  const cur = instance
  instance = null
  killTree(cur.child)
  await sleep(300)
  await new Promise<void>((resolve) => {
    try { cur.server.close(() => resolve()) } catch { resolve() }
  })
  try { rmSync(cur.profileDir, { recursive: true, force: true }) } catch { /* ignore */ }
  return { running: false, port: cur.port, httpPort: cur.httpPort, pid: 0, pageUrl: cur.pageUrl, chromium: cur.chromium, startedAt: 0 }
}

/** 清理函数：进程退出时调用。 */
export function stopHeadlessDoubaoSync(): void {
  if (instance === null) return
  const cur = instance
  instance = null
  if (cur.child.exitCode === null) killTree(cur.child)
  try { cur.server.close() } catch { /* ignore */ }
  try { rmSync(cur.profileDir, { recursive: true, force: true }) } catch { /* ignore */ }
}

/** 别名，便于外部调用。 */
export const getHeadlessStatus = headlessStatus
