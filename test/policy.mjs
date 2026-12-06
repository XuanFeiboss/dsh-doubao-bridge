/**
 * workspace 桌面权限测试：global 默认、workspace 覆盖、写回。
 * 运行：node test/policy.mjs
 */

import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createDesktopPolicy, createTools } from '../lib/index.js'

const root = mkdtempSync(join(tmpdir(), 'doubao-policy-'))
const nested = join(root, 'src', 'nested')
mkdirSync(nested, { recursive: true })

const host = {
  globalMode: 'all',
  workingDirectory: { ensure: async () => nested },
  workspaceRegistry: { list: () => [{ path: root }] },
}

try {
  const policy = createDesktopPolicy(host)
  let state = await policy.resolve({})
  assert.equal(state.mode, 'all')
  assert.equal(state.source, 'global')
  assert.equal(state.workspacePath, root)

  const file = join(root, '.dsh', 'doubao-bridge.json')
  mkdirSync(join(root, '.dsh'), { recursive: true })
  writeFileSync(file, JSON.stringify({ desktopMode: 'cloud-only' }), 'utf8')
  state = await policy.resolve({})
  assert.equal(state.mode, 'cloud-only')
  assert.equal(state.source, 'workspace')
  assert.equal(state.file, file)
  console.log('PASS workspace 覆盖 cloud-only')

  state = await policy.set({}, 'all')
  assert.equal(state.mode, 'all')
  assert.equal(JSON.parse(readFileSync(file, 'utf8')).desktopMode, 'all')
  console.log('PASS 写回 workspace all')

  const globalCloud = createDesktopPolicy({ ...host, globalMode: 'cloud-only' })
  rmSync(join(root, '.dsh'), { recursive: true, force: true })
  state = await globalCloud.resolve({})
  assert.equal(state.mode, 'cloud-only')
  assert.equal(state.source, 'global')
  console.log('PASS global 默认 cloud-only')

  const noWorkspace = createDesktopPolicy({ globalMode: 'all' })
  state = await noWorkspace.resolve({})
  assert.equal(state.mode, 'all')
  assert.equal(state.workspacePath, undefined)
  console.log('PASS 无 workspace 时用 global')

  const bridge = {
    connected: false,
    status: {
      connected: false, port: 0, messages: [], lastError: '',
      pageUrl: '', pageTitle: '', inputReady: false, sendReady: false,
      rev: 0, updatedAt: '', streaming: false, attachedAt: 0,
    },
    attach: async () => bridge.status,
    refresh: async () => bridge.status,
  }
  const cloudOnly = createTools(bridge, {
    resolve: async () => ({ mode: 'cloud-only', source: 'workspace' }),
    set: async () => ({ mode: 'all', source: 'workspace' }),
  })
  const exec = { agent: {}, signal: new AbortController().signal }
  for (const name of ['doubao_attach', 'doubao_probe', 'doubao_history', 'doubao_send', 'doubao_doctor']) {
    const tool = cloudOnly.find((item) => item.name === name)
    const result = await tool.execute(name === 'doubao_send' ? { text: 'x' } : {}, exec)
    assert.match(JSON.stringify(result), /只允许云电脑/, `${name} 应被拒绝`)
  }
  const status = await cloudOnly.find((item) => item.name === 'doubao_status').execute({}, exec)
  assert.equal(status.desktopMode, 'cloud-only')
  console.log('PASS cloud-only 拒绝本机工具、status 仍只读')

  const toggle = await cloudOnly.find((item) => item.name === 'doubao_desktop_policy').execute({ mode: 'all' }, exec)
  assert.equal(toggle.ok, true)
  assert.equal(toggle.mode, 'all')
  console.log('PASS doubao_desktop_policy 写回 all')
} finally {
  rmSync(root, { recursive: true, force: true })
}

console.log('\nALL PASS')
