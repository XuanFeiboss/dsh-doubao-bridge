/**
 * 模型分支测试：真实 Chromium + 假豆包页面，直接驱动 DoubaoAdapter.stream。
 *
 * 运行：node test/adapter.mjs
 */

import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { spawn } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DoubaoBridge, DoubaoAdapter } from '../lib/index.js'

const CDP_PORT = 9334
const HTTP_PORT = 8100
const chromium = process.env.CHROMIUM ?? '/usr/local/bin/chromium'

const html = await readFile(new URL('./fake-doubao.html', import.meta.url))
const server = createServer((_req, res) => {
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
  res.end(html)
})
await new Promise((resolve) => server.listen(HTTP_PORT, '127.0.0.1', resolve))

const profile = mkdtempSync(join(tmpdir(), 'doubao-adapter-'))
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

const config = {
  enabled: true,
  cdpPort: CDP_PORT,
  autoAttach: false,
  pollMs: 500,
  maxMessages: 200,
  waitTimeoutMs: 20000,
  selectors: { message: '', userMessage: '', input: '', send: '' },
  debug: true,
}

let failures = 0
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail === '' ? '' : ` — ${detail}`}`)
  if (!ok) failures += 1
}

try {
  const bridge = new DoubaoBridge(config, (message) => console.log(`  ${message}`))
  const adapter = new DoubaoAdapter(bridge)

  const models = await adapter.listModels('doubao')
  check('模型目录有本机豆包', models.some((model) => model.id === 'doubao-web'))
  check('provider 名称 = 豆包', adapter.providerInfo('doubao').name === '豆包')

  let text = ''
  let deltas = 0
  let finished = false
  for await (const chunk of adapter.stream({
    provider: 'doubao',
    model: 'doubao-web',
    messages: [{ role: 'user', content: [{ type: 'text', text: '适配器测试' }], source: { kind: 'user' } }, { role: 'user', content: [{ type: 'text', text: 'Time sampled while preparing turn 1' }], source: { kind: 'time-context', form: 'snapshot', sections: [] } }],
  })) {
    if (chunk.type === 'text-delta') { text += chunk.text; deltas += 1 }
    if (chunk.type === 'finish') finished = true
  }
  check('流式 text-delta', deltas > 0, `${String(deltas)} 段`)
  check('收到豆包回复', text.includes('收到：适配器测试'), text)
  check('finish', finished)
} finally {
  child.kill('SIGKILL')
  server.close()
  try { rmSync(profile, { recursive: true, force: true }) } catch {}
}

if (failures > 0) process.exit(1)
console.log('\nALL PASS')
