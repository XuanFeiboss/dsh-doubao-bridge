/**
 * 跨平台进程/端口诊断，以及 Windows 下带调试端口启动豆包。
 *
 * 只做“发现”和“启动”，不主动杀进程：杀豆包会丢掉用户正在跑的会话，
 * 这种操作必须由用户自己决定。
 */

import { execFile } from 'node:child_process'
import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { cdpVersion, listCdpTargets, type CdpTarget } from './bridge/cdp.js'

const execFileAsync = promisify(execFile)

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
      const { stdout } = await execFileAsync('tasklist', ['/FO', 'CSV', '/NH'], { maxBuffer: 8 * 1024 * 1024 })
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

/** 在常见的豆包安装位置里找主程序。 */
export function findDoubaoExe(): string {
  if (process.platform !== 'win32') return ''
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

export interface LaunchResult {
  ok: boolean
  exe: string
  port: number
  error?: string
}

/** 用调试端口启动豆包；已有实例时 Chromium 单例会忽略新参数，需要用户先完全退出。 */
export async function launchDoubao(port: number, waitMs = 25000): Promise<LaunchResult> {
  if (process.platform !== 'win32') {
    return { ok: false, exe: '', port, error: '自动启动只支持 Windows；其他系统请手动以调试端口启动豆包' }
  }
  const existing = await listDoubaoProcesses()
  if (existing.length > 0) {
    return {
      ok: false,
      exe: findDoubaoExe(),
      port,
      error: '豆包已经在运行；请先完全退出豆包（托盘也退出），再调用 doubao_attach 的 launch=true，或手动带 --remote-debugging-port 启动',
    }
  }
  const exe = findDoubaoExe()
  if (exe === '') return { ok: false, exe, port, error: '没有找到 Doubao.exe，请在配置里手动指定启动命令' }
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
    if (version !== undefined) return { ok: true, exe, port }
    await new Promise((resolve) => setTimeout(resolve, 800))
  }
  return { ok: false, exe, port, error: `已启动 ${exe}，但 ${String(Math.round(waitMs / 1000))} 秒内调试端口没有起来；客户端可能禁用了 DevTools` }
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
    hint = '豆包在运行，但没有开调试端口。需要完全退出后用 --remote-debugging-port 重启；插件不会自动杀进程'
  } else {
    hint = '豆包没有运行；可以调用 doubao_attach（launch=true）尝试带调试端口启动'
  }
  return { os: process.platform, processes, exePath, portOpen, targets, hint }
}
