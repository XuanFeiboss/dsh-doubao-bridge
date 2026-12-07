/**
 * Workspace 桌面权限：`all` 允许本机桌面 + 云电脑；`cloud-only` 只允许云电脑。
 *
 * 全局默认在插件 config 里；单个 workspace 可在
 * `<workspace>/.dsh/doubao-bridge.json` 里覆盖：
 *   { "desktopMode": "cloud-only" }
 *
 * 工具执行时按当前 agent 的 working directory 解析 workspace 根，再读覆盖文件。
 * 模型分支的传输本身不受影响；受限的是会读写本机豆包页面的工具。
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve, sep } from 'node:path'

export type DesktopMode = 'all' | 'cloud-only'

export const DESKTOP_POLICY_FILE = '.dsh/doubao-bridge.json'

export interface DesktopPolicyState {
  mode: DesktopMode
  source: 'global' | 'workspace'
  workspacePath?: string
  file?: string
}

export interface DesktopPolicyHost {
  globalMode: DesktopMode
  workingDirectory?: {
    ensure(agent: unknown, signal?: AbortSignal): Promise<string>
  }
  workspaceRegistry?: {
    list(): Array<{ path: string }>
  }
}

export interface DesktopPolicy {
  resolve(agent: unknown, signal?: AbortSignal): Promise<DesktopPolicyState>
  set(agent: unknown, mode: DesktopMode, signal?: AbortSignal): Promise<DesktopPolicyState>
}

export function isDesktopMode(value: unknown): value is DesktopMode {
  return value === 'all' || value === 'cloud-only'
}

/** 只接受 workspace 根下的 `.dsh/doubao-bridge.json`，不跟随用户传入路径。 */
function policyPath(root: string): string {
  return join(root, DESKTOP_POLICY_FILE)
}

/** 读取某个 workspace 的有效权限；文件不存在时返回全局默认（只读，不写文件）。 */
export function readWorkspacePolicy(workspacePath: string, globalMode: DesktopMode): DesktopPolicyState {
  const file = policyPath(workspacePath)
  const workspaceMode = readWorkspaceMode(workspacePath)
  if (workspaceMode !== undefined) {
    return { mode: workspaceMode, source: 'workspace', workspacePath, file }
  }
  return { mode: globalMode, source: 'global', workspacePath, file }
}

/** 写入某个 workspace 的覆盖文件；供设置页与工具共用。 */
export function writeWorkspacePolicy(workspacePath: string, mode: DesktopMode): DesktopPolicyState {
  if (!isDesktopMode(mode)) throw new Error(`invalid desktop mode: ${String(mode)}`)
  const file = policyPath(workspacePath)
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, JSON.stringify({ desktopMode: mode }, null, 2) + '\n', 'utf8')
  return { mode, source: 'workspace', workspacePath, file }
}

function readWorkspaceMode(root: string | undefined): DesktopMode | undefined {
  if (root === undefined) return undefined
  const file = policyPath(root)
  if (!existsSync(file)) return undefined
  try {
    const value: unknown = JSON.parse(readFileSync(file, 'utf8'))
    if (value === null || typeof value !== 'object') return undefined
    const mode = (value as Record<string, unknown>)['desktopMode']
    return isDesktopMode(mode) ? mode : undefined
  } catch {
    return undefined
  }
}

/** 最长前缀匹配，避免 cwd 在子目录时误用父 workspace 的策略。 */
function findWorkspaceRoot(workspaces: readonly { path: string }[], cwd: string): string | undefined {
  const target = resolve(cwd)
  const matches = workspaces
    .map((workspace) => resolve(workspace.path))
    .filter((root) => target === root || target.startsWith(root.endsWith(sep) ? root : root + sep))
    .sort((left, right) => right.length - left.length)
  return matches[0]
}

export function createDesktopPolicy(host: DesktopPolicyHost): DesktopPolicy {
  async function rootOf(agent: unknown, signal?: AbortSignal): Promise<string | undefined> {
    let cwd: string | undefined
    try {
      if (agent !== undefined && host.workingDirectory !== undefined) {
        cwd = await host.workingDirectory.ensure(agent, signal)
      }
    } catch {
      return undefined
    }
    if (cwd === undefined) return undefined
    return findWorkspaceRoot(host.workspaceRegistry?.list() ?? [], cwd) ?? resolve(cwd)
  }

  return {
    async resolve(agent, signal) {
      const workspacePath = await rootOf(agent, signal)
      if (workspacePath === undefined) return { mode: host.globalMode, source: 'global' }
      return readWorkspacePolicy(workspacePath, host.globalMode)
    },

    async set(agent, mode, signal) {
      if (!isDesktopMode(mode)) throw new Error(`invalid desktop mode: ${String(mode)}`)
      const workspacePath = await rootOf(agent, signal)
      if (workspacePath === undefined) throw new Error('当前会话没有可用 workspace，无法写入桌面权限')
      return writeWorkspacePolicy(workspacePath, mode)
    },
  }
}
