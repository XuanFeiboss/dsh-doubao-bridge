/**
 * 跨平台进程/端口诊断，以及 Windows 下“一键启动豆包并开放调试端口”。
 *
 * 查找安装路径的顺序：配置覆盖 → 正在运行的进程路径 → 注册表
 * HKCU\Software\Doubao 的 InstallDir → 常见安装目录。
 *
 * `launchDoubao` 默认允许重启：豆包在跑但没带调试端口时，Chromium 单例会忽略
 * 新参数，所以会先请求关闭窗口、再强制结束残留进程，然后带参数重新启动。
 * 需要保留当前豆包会话时传 `restart: false`。
 */

import { execFile, execFileSync } from 'node:child_process'
import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { cdpVersion, listCdpTargets, type CdpTarget } from './bridge/cdp.js'

const execFileAsync = promisify(execFile)

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

export interface ProcessInfo {
  pid: number
  name: string
  command: string
}

export interface DoctorResult {
  os: string
  processes: ProcessInfo[]
  exePath: string
  portOpen: boolean
  targets: CdpTarget[]
  hint: string
}

/** 列出名字里带 doubao 的进程。 */
export async function listDoubaoProcesses(): Promise<ProcessInfo[]> {
  if (process.platform === 'win32') {
    try {
      const { stdout } = await execFileAsync('tasklist', ['/FO', 'CSV', '/NH'], { maxBuffer: 8 * 1024 * 1024, windowsHide: true })
      return stdout
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter((line) => line !== '')
        .map((line) => {
          const cells = line.split('","').map((cell) => cell.replace(/^"|"$/g, ''))
          return { pid: Number(cells[1] ?? 0), name: cells[0] ?? '', command: '' }
        })
        .filter((item) => /doubao/i.test(item.name))
    } catch {
      return []
    }
  }
  try {
    const { stdout } = await execFileAsync('ps', ['-eo', 'pid=,comm=,args='], { maxBuffer: 8 * 1024 * 1024 })
    return stdout
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => /doubao/i.test(line))
      .map((line) => {
        const match = /^(\d+)\s+(\S+)\s+(.*)$/.exec(line)
        return {
          pid: Number(match?.[1] ?? 0),
          name: match?.[2] ?? '',
          command: match?.[3] ?? '',
        }
      })
  } catch {
    return []
  }
}

/** Windows：读取正在运行的豆包进程可执行文件路径（最准确的安装位置）。 */
function runningDoubaoExe(): string {
  if (process.platform !== 'win32') return ''
  const script = "Get-Process -Name Doubao,DoubaoWork -ErrorAction SilentlyContinue | Where-Object { $_.Path } | Select-Object -First 1 -ExpandProperty Path"
  try {
    const out = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
      encoding: 'utf8',
      timeout: 4000,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim()
    return out !== '' && existsSync(out) ? out : ''
  } catch {
    return ''
  }
}

/** Windows：读取注册表 HKCU\Software\Doubao 的 InstallDir / ExeFileName。 */
function registryDoubaoPaths(): string[] {
  if (process.platform !== 'win32') return []
  const readValue = (name: string): string => {
    try {
      const out = execFileSync('reg.exe', ['query', 'HKCU\\Software\\Doubao', '/v', name], {
        encoding: 'utf8',
        timeout: 4000,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'ignore'],
      })
      const match = new RegExp(`${name}\\s+REG_[A-Z_]+\\s+(.+)`, 'i').exec(out)
      return match?.[1]?.trim() ?? ''
    } catch {
      return ''
    }
  }
  const dir = readValue('InstallDir')
  const exeName = readValue('ExeFileName') || 'Doubao.exe'
  if (dir === '') return []
  const paths = [
    join(dir, exeName),
    join(dir, 'app', exeName),
    join(dir, 'Application', exeName),
  ]
  // 有些安装把 exe 放在 app 下的版本目录里。
  const appDir = join(dir, 'app')
  if (existsSync(appDir)) {
    try {
      const versions = readdirSync(appDir, { withFileTypes: true })
        .filter((entry) => entry.isDirectory())
        .map((entry) => entry.name)
        .sort()
        .reverse()
      for (const version of versions) paths.push(join(appDir, version, exeName))
    } catch { /* ignore */ }
  }
  return paths
}

/** 在配置覆盖、运行进程、注册表和常见安装位置里找主程序。 */
export function findDoubaoExe(override?: string): string {
  if (override !== undefined && override !== '' && existsSync(override)) return override
  if (process.platform !== 'win32') return ''

  const running = runningDoubaoExe()
  if (running !== '') return running

  for (const path of registryDoubaoPaths()) {
    if (existsSync(path)) return path
  }

  const local = process.env.LOCALAPPDATA ?? ''
  const candidates: string[] = [
    join(local, 'Doubao', 'Application', 'Doubao.exe'),
    join(local, 'DoubaoWork', 'Application', 'DoubaoWork.exe'),
    join(local, 'Programs', 'Doubao', 'Doubao.exe'),
    join(process.env.PROGRAMFILES ?? 'C:\\Program Files', 'Doubao', 'Doubao.exe'),
    join(process.env['PROGRAMFILES(X86)'] ?? 'C:\\Program Files (x86)', 'Doubao', 'Doubao.exe'),
  ]
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate
  }
  const appDir = join(local, 'Doubao', 'Application')
  if (existsSync(appDir)) {
    try {
      const versions = readdirSync(appDir, { withFileTypes: true })
        .filter((entry) => entry.isDirectory())
        .map((entry) => entry.name)
        .sort()
        .reverse()
      for (const version of versions) {
        const exe = join(appDir, version, 'Doubao.exe')
        if (existsSync(exe)) return exe
      }
    } catch { /* ignore */ }
  }
  return ''
}

export interface QuitResult {
  ok: boolean
  stopped: number
  error?: string
}

/** Windows：关闭所有豆包进程。先请求主窗口正常关闭，残留进程再强制结束。 */
export async function quitDoubao(waitMs = 8000): Promise<QuitResult> {
  if (process.platform !== 'win32') return { ok: true, stopped: 0 }
  const before = await listDoubaoProcesses()
  if (before.length === 0) return { ok: true, stopped: 0 }
  const names = Array.from(new Set(before.map((item) => item.name.replace(/\.exe$/i, '')).filter((name) => name !== '')))
  const listLiteral = names.map((name) => `'${name.replace(/'/g, "''")}'`).join(',')
  const script = [
    `$names = @(${listLiteral})`,
    '$procs = Get-Process -Name $names -ErrorAction SilentlyContinue',
    'foreach ($p in $procs) { try { if ($p.MainWindowHandle -ne 0) { [void]$p.CloseMainWindow() } } catch {} }',
    'Start-Sleep -Milliseconds 1500',
    '$left = Get-Process -Name $names -ErrorAction SilentlyContinue',
    'if ($left) { $left | Stop-Process -Force -ErrorAction SilentlyContinue }',
  ].join('; ')
  await execFileAsync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
    timeout: 15000,
    windowsHide: true,
  }).catch(() => undefined)

  const deadline = Date.now() + waitMs
  while (Date.now() < deadline) {
    const now = await listDoubaoProcesses()
    if (now.length === 0) return { ok: true, stopped: before.length }
    await sleep(300)
  }
  const left = await listDoubaoProcesses()
  return {
    ok: left.length === 0,
    stopped: before.length - left.length,
    ...(left.length === 0 ? {} : { error: `还有 ${String(left.length)} 个豆包进程没有退出` }),
  }
}

export interface LaunchOptions {
  /** 显式指定 Doubao.exe 路径，覆盖自动探测。 */
  exe?: string
  /** 豆包已在运行但没开调试端口时，是否先关闭再重启。默认 true。 */
  restart?: boolean
  /** 等待调试端口就绪的最长时间（毫秒）。 */
  waitMs?: number
  log?: (message: string) => void
}

export interface LaunchResult {
  ok: boolean
  exe: string
  port: number
  /** 端口本来就已经是调试端口，无需启动。 */
  alreadyOpen?: boolean
  /** 本次关闭的旧豆包进程数。 */
  stopped?: number
  error?: string
}

/**
 * 一键启动豆包并开放 CDP 调试端口。
 *
 * - 调试端口已经可用：直接成功返回（`alreadyOpen: true`）；
 * - 豆包在运行但没开端口：`restart !== false` 时自动关闭旧进程后重启；
 * - 启动后等待 `/json/version` 就绪。
 */
export async function launchDoubao(port: number, options: LaunchOptions | number = {}): Promise<LaunchResult> {
  const opts: LaunchOptions = typeof options === 'number' ? { waitMs: options } : options
  const waitMs = opts.waitMs ?? 30000
  const restart = opts.restart !== false
  const log = opts.log ?? (() => {})

  const exeBefore = findDoubaoExe(opts.exe)
  if (await cdpVersion(port, 1000) !== undefined) {
    return { ok: true, exe: exeBefore, port, alreadyOpen: true, stopped: 0 }
  }
  if (process.platform !== 'win32') {
    return { ok: false, exe: '', port, error: '自动启动豆包客户端只支持 Windows；当前系统可以改用 doubao_headless 启动无头豆包' }
  }

  const existing = await listDoubaoProcesses()
  let stopped = 0
  if (existing.length > 0) {
    if (!restart) {
      return {
        ok: false,
        exe: exeBefore,
        port,
        error: '豆包已经在运行但没有开放调试端口；请完全退出豆包后再启动，或允许一键启动自动重启',
      }
    }
    log(`[doubao-bridge] 关闭正在运行的豆包进程（${String(existing.length)} 个）…`)
    const quit = await quitDoubao()
    stopped = quit.stopped
    if (!quit.ok) {
      return { ok: false, exe: exeBefore, port, stopped, error: quit.error ?? '无法关闭正在运行的豆包' }
    }
  }

  const exe = exeBefore !== '' ? exeBefore : findDoubaoExe(opts.exe)
  if (exe === '') {
    return { ok: false, exe, port, stopped, error: '没有找到 Doubao.exe，请在配置 doubaoExe 或参数 exe 里指定完整路径' }
  }
  log(`[doubao-bridge] 启动豆包：${exe}（调试端口 ${String(port)}）`)
  const { spawn } = await import('node:child_process')
  const child = spawn(exe, [`--remote-debugging-port=${String(port)}`, '--remote-allow-origins=*'], {
    detached: true,
    stdio: 'ignore',
    windowsHide: false,
  })
  child.unref()

  const started = Date.now()
  while (Date.now() - started < waitMs) {
    const version = await cdpVersion(port, 1000)
    if (version !== undefined) return { ok: true, exe, port, stopped }
    await sleep(800)
  }
  return {
    ok: false,
    exe,
    port,
    stopped,
    error: `已启动 ${exe}，但 ${String(Math.round(waitMs / 1000))} 秒内调试端口没有起来；客户端可能禁用了 DevTools，或仍被旧进程占用`,
  }
}

/** 汇总进程、端口与 target。 */
export async function doctor(port: number): Promise<DoctorResult> {
  const processes = await listDoubaoProcesses()
  const version = await cdpVersion(port)
  let targets: CdpTarget[] = []
  if (version !== undefined) {
    try { targets = await listCdpTargets(port) } catch { targets = [] }
  }
  const portOpen = version !== undefined
  const exePath = findDoubaoExe()
  let hint: string
  if (portOpen) {
    hint = targets.some((target) => /doubao|豆包/i.test(`${target.url} ${target.title}`))
      ? '调试端口可用，且找到了豆包页面；可以直接 doubao_attach'
      : '调试端口可用，但没有找到豆包页面；请确认豆包已打开对话页'
  } else if (processes.length > 0) {
    hint = '豆包在运行，但没有开调试端口；调用 doubao_launch 可以自动关闭旧进程并带调试端口重启'
  } else {
    hint = '豆包没有运行；调用 doubao_launch 可以一键启动并连接'
  }
  return { os: process.platform, processes, exePath, portOpen, targets, hint }
}