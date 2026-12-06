/**
 * 云电脑桥测试：真实 Chromium + 假豆包工作页面。
 * 验证“工作任务 → 云电脑”切换、状态读取和发送。
 *
 * 运行：node test/cloud.mjs
 */

import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { spawn } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DoubaoBridge } from '../lib/index.js'

const CDP_PORT = 9336
const HTTP_PORT = 8101
const chromium = process.env.CHROMIUM ?? '/usr/local/bin/chromium'

const html = await readFile(new URL('./fake-work.html', import.meta.url))
const server = createServer((_req, res) => {
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
  res.end(html)
})
await new Promise((resolve) => server.listen(HTTP_PORT, '127.0.0.1', resolve))

const profile = mkdtempSync(join(tmpdir(), 'doubao-cloud-'))
const child = spawn(chromium, [
  '--headless=new', '--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage',
  `--remote-debugging-port=${String(CDP_PORT)}`, `--user-data-dir=${profile}`,
  `http://127.0.0.1:${String(HTTP_PORT)}/`,
], { stdio: 'ignore' })

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
for (let index = 0; index < 80; index += 1) {
  try {
    const response = await fetch(`http://127.0.0.1:${String(CDP_PORT)}/json/version`, { signal: AbortSignal.timeout(800) })
    if (response.ok) break
  } catch { /* retry */ }
  await sleep(250)
}

let failures = 0
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail === '' ? '' : ` — ${detail}`}`)
  if (!ok) failures += 1
}

try {
  const bridge = new DoubaoBridge({
    enabled: true,
    cdpPort: CDP_PORT,
    autoAttach: false,
    pollMs: 500,
    maxMessages: 200,
    waitTimeoutMs: 20000,
    selectors: { message: '', userMessage: '', input: '', send: '' },
    debug: true,
  }, (message) => console.log(`  ${message}`))

  const before = await bridge.cloudStatus()
  check('初始不是云电脑', before.mode !== 'cloud', before.mode)

  const switched = await bridge.ensureCloudRuntime()
  check('切换到云电脑', switched.ok === true && switched.mode === 'cloud', JSON.stringify(switched))
  check('输入框可用', switched.inputReady === true)
  check('切换后有变化', switched.changed === true)

  const again = await bridge.ensureCloudRuntime()
  check('已在云电脑时不重复切换', again.ok === true && again.mode === 'cloud' && again.changed === false, JSON.stringify(again))

  const sent = await bridge.send('在云电脑里测试', { wait: true, timeoutMs: 15000 })
  check('云电脑发送成功', sent.sent === true, JSON.stringify({ sent: sent.sent, error: sent.error }))
  check('收到云电脑回复', sent.reply.includes('云电脑收到：在云电脑里测试'), sent.reply)
} finally {
  child.kill('SIGKILL')
  server.close()
  try { rmSync(profile, { recursive: true, force: true }) } catch {}
}

if (failures > 0) process.exit(1)
console.log('\nALL PASS')
