/**
 * 端到端集成测试：真实 Chromium + CDP + 注入脚本 + 假豆包页面。
 *
 * 运行：node test/integration.mjs
 */

import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { spawn } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DoubaoBridge } from '../lib/index.js'

const PORT = 9333
const HTTP_PORT = 8099
const chromium = process.env.CHROMIUM ?? '/usr/local/bin/chromium'

const html = await readFile(new URL('./fake-doubao.html', import.meta.url))
const server = createServer((req, res) => {
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
  res.end(html)
})
await new Promise((resolve) => server.listen(HTTP_PORT, '127.0.0.1', resolve))

const profile = mkdtempSync(join(tmpdir(), 'doubao-cdp-'))
const child = spawn(chromium, [
  '--headless=new',
  '--no-sandbox',
  '--disable-gpu',
  '--disable-dev-shm-usage',
  `--remote-debugging-port=${String(PORT)}`,
  `--user-data-dir=${profile}`,
  `http://127.0.0.1:${String(HTTP_PORT)}/`,
], { stdio: 'ignore' })

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

async function waitForPort() {
  for (let index = 0; index < 60; index += 1) {
    try {
      const response = await fetch(`http://127.0.0.1:${String(PORT)}/json/version`, { signal: AbortSignal.timeout(800) })
      if (response.ok) return true
    } catch { /* retry */ }
    await sleep(250)
  }
  return false
}

const config = {
  enabled: true,
  cdpPort: PORT,
  autoAttach: false,
  pollMs: 500,
  maxMessages: 200,
  waitTimeoutMs: 20000,
  selectors: { message: '', userMessage: '', input: '', send: '' },
  debug: true,
}

let failures = 0
function check(name, ok, detail = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail === '' ? '' : ` — ${detail}`}`)
  if (!ok) failures += 1
}

try {
  const ready = await waitForPort()
  check('CDP 端口启动', ready)
  if (!ready) throw new Error('chromium 没有开调试端口')

  const bridge = new DoubaoBridge(config, (message) => console.log(`  ${message}`))
  const attached = await bridge.attach(PORT)
  check('attach 成功', attached.connected, attached.lastError)
  check('初始消息数 = 1', attached.messages.length === 1, JSON.stringify(attached.messages))
  check('输入框可用', attached.inputReady === true)
  check('发送按钮可用', attached.sendReady === true)

  const probe = await bridge.probe()
  check('probe 成功', probe.ok === true, probe.error ?? '')
  check('probe 找到输入框', probe.input !== null && probe.input !== undefined)
  check('probe 找到发送按钮', probe.send !== null && probe.send !== undefined)

  const result = await bridge.send('测试消息', { wait: true, timeoutMs: 20000 })
  check('发送成功', result.sent === true, result.error ?? '')
  check('收到回复', result.reply.includes('收到：测试消息'), result.reply.slice(0, 120))

  await sleep(600)
  const status = await bridge.refresh()
  const roles = status.messages.map((message) => message.role).join(',')
  check('消息数量 = 3', status.messages.length === 3, `${String(status.messages.length)} 条: ${roles}`)
  check('角色顺序 user,assistant', roles === 'assistant,user,assistant', roles)
  check('rev 递增', status.rev > 0, String(status.rev))

  const second = await bridge.send('第二条', { wait: true, timeoutMs: 20000 })
  check('第二条也收到回复', second.reply.includes('收到：第二条'), second.reply.slice(0, 80))

  await bridge.detach()
} catch (error) {
  console.error('TEST ERROR', error)
  failures += 1
} finally {
  child.kill('SIGKILL')
  server.close()
  try { rmSync(profile, { recursive: true, force: true }) } catch { /* chromium may still hold files */ }
}

console.log(failures === 0 ? '\nALL PASS' : `\n${String(failures)} FAILURE(S)`)
process.exit(failures === 0 ? 0 : 1)
