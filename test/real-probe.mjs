import { spawn } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DoubaoBridge } from '../lib/index.js'

const port = 9338
const profile = mkdtempSync(join(tmpdir(), 'db-real-'))
const child = spawn('/usr/local/bin/chromium', [
  '--headless=new', '--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage',
  `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`,
  'https://www.doubao.com/chat/',
], { stdio: 'ignore' })
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
for (let i = 0; i < 80; i += 1) {
  try { const r = await fetch(`http://127.0.0.1:${port}/json/version`, { signal: AbortSignal.timeout(800) }); if (r.ok) break } catch {}
  await sleep(250)
}
const config = { enabled: true, cdpPort: port, autoAttach: false, pollMs: 1000, maxMessages: 50, waitTimeoutMs: 10000, selectors: { message: '', userMessage: '', input: '', send: '' }, debug: true }
const bridge = new DoubaoBridge(config, (m) => console.log(`  ${m}`))
try {
  const status = await bridge.attach(port)
  console.log('ATTACH', { connected: status.connected, url: status.pageUrl, input: status.inputReady, send: status.sendReady, messages: status.messages.length })
  const before = await bridge.probe()
  console.log('PROBE BEFORE', { input: before.input?.tag, send: before.send, counts: before.counts })
  const fill = await bridge.fill('豆包桥自检：这条不会发送')
  console.log('FILL', fill)
  await sleep(500)
  const after = await bridge.probe()
  console.log('PROBE AFTER', { send: after.send, counts: after.counts })
  console.log('INPUT TEXT', await bridge.inputText?.())
} catch (error) {
  console.error('ERROR', error)
} finally {
  await bridge.detach()
  child.kill('SIGKILL')
  try { rmSync(profile, { recursive: true, force: true }) } catch {}
  process.exit(0)
}
