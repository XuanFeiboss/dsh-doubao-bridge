/**
 * 模型分支测试：真实 Chromium + 假豆包页面，直接驱动 DoubaoAdapter.stream。
 *
 * 覆盖：模型目录、workspace/历史注入、增量、DSH 官方 tool-call 流、
 * 工具结果续跑、compaction 注入、附件上传。
 *
 * 运行：node test/adapter.mjs
 */

import { createServer } from 'node:http'
import { readFile, writeFile } from 'node:fs/promises'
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

const system = (text) => ({
  role: 'system',
  content: [{ type: 'text', text }],
  source: { kind: 'system-prompt' },
})
const user = (text) => ({ role: 'user', content: [{ type: 'text', text }], source: { kind: 'user' } })
const assistant = (text) => ({
  role: 'assistant',
  content: [{ type: 'text', text }],
  source: { kind: 'model', provider: 'doubao', model: 'doubao-web' },
})

async function collect(adapter, options) {
  const chunks = []
  for await (const chunk of adapter.stream(options)) chunks.push(chunk)
  const deltas = chunks.filter((chunk) => chunk.type === 'text-delta')
  const text = deltas.map((chunk) => chunk.text).join('')
  const finish = chunks.findLast((chunk) => chunk.type === 'finish')
  return { chunks, text, deltas: deltas.length, finish }
}

const imagePath = join(profile, 'pixel.png')
await writeFile(imagePath, Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  'base64',
))

try {
  const bridge = new DoubaoBridge(config, (message) => console.log(`  ${message}`))
  const adapter = new DoubaoAdapter(bridge, { resolveImagePath: () => imagePath, skillHints: { 'doubao-cloud-computer': '云电脑' } })

  const models = await adapter.listModels('doubao')
  check('模型目录有本机豆包', models.some((model) => model.id === 'doubao-web'))
  check('provider 名称 = 豆包', adapter.providerInfo('doubao').name === '豆包')
  const resolved = await adapter.resolveModel('doubao', 'doubao-web')
  check('模型声明 text+image', resolved.inputModalities?.includes('text') === true && resolved.inputModalities?.includes('image') === true)

  let longResult = await collect(adapter, {
    provider: 'doubao',
    model: 'doubao-web',
    sessionId: 'long-session',
    messages: [system('Working directory: /tmp/dsh-work'), user('长回复测试')],
  })
  check('长回复保持多处流式', longResult.deltas > 1, `${String(longResult.deltas)} 段`)
  check('长回复内容完整', longResult.text.startsWith('长回复：') && longResult.text.length > 800, `${String(longResult.text.length)} chars`)

  const history = [
    system('Working directory: /tmp/dsh-work\nYou are DSH.'),
    user('之前的问题'),
    assistant('之前的回答'),
    user('适配器测试'),
    { role: 'user', content: [{ type: 'text', text: 'Time sampled while preparing turn 1' }], source: { kind: 'time-context' } },
  ]
  let result = await collect(adapter, {
    provider: 'doubao',
    model: 'doubao-web',
    sessionId: 'history-session',
    messages: history,
  })
  check('首次回复是文本', result.text.includes('收到：适配器测试'), result.text.slice(0, 80))
  check('短回复也有增量', result.deltas >= 1, `${String(result.deltas)} 段`)
  check('首次 finish=stop', result.finish?.reason.kind === 'stop')
  check('注入原生 workspace', bridge.lastSentText.includes('Working directory: /tmp/dsh-work'))
  check('注入完整历史', bridge.lastSentText.includes('之前的回答'))
  check('过滤 time-context', !bridge.lastSentText.includes('Time sampled'))

  result = await collect(adapter, {
    provider: 'doubao',
    model: 'doubao-web',
    sessionId: 'history-session',
    messages: [...history, user('第二次')],
  })
  check('第二轮增量只发新消息', bridge.lastSentText.includes('第二次') && !bridge.lastSentText.includes('之前的回答'))
  check('第二轮正常回复', result.text.includes('收到：第二次'))

  const toolSchema = {
    name: 'bash',
    description: 'Run a shell command',
    parameters: { type: 'object', properties: { command: { type: 'string' } }, required: ['command'] },
  }
  const toolStart = [
    system('Working directory: /tmp/dsh-work\nYou are DSH.'),
    user('请调用 bash 工具执行 echo dsh-tool-ok，然后告诉我结果'),
  ]
  result = await collect(adapter, {
    provider: 'doubao',
    model: 'doubao-web',
    sessionId: 'tool-session',
    messages: toolStart,
    tools: [toolSchema],
  })
  const toolCall = result.chunks.find((chunk) => chunk.type === 'block-end' && chunk.block.type === 'tool-call')
  check('工具 schema 进入注入', bridge.lastSentText.includes('DSH 工具协议') && bridge.lastSentText.includes('- bash:'))
  check('发出官方 tool-call 分片', toolCall !== undefined, JSON.stringify(toolCall?.block ?? null))
  check('tool-call finish=tool-calls', result.finish?.reason.kind === 'tool-calls')
  const call = toolCall?.block
  const toolCallId = call?.type === 'tool-call' ? call.id : undefined
  const toolName = call?.type === 'tool-call' ? call.name : undefined
  const toolArguments = call?.type === 'tool-call' ? call.arguments : undefined
  check('tool-call 名称正确', toolName === 'bash')
  check('tool-call 参数正确', toolArguments === '{"command":"echo dsh-tool-ok","description":"run echo"}')

  const assistantToolCall = {
    role: 'assistant',
    content: [{ type: 'tool-call', id: toolCallId, name: 'bash', arguments: toolArguments }],
    source: { kind: 'model', provider: 'doubao', model: 'doubao-web' },
  }
  const toolResult = {
    role: 'tool',
    content: [{ type: 'text', text: 'dsh-tool-ok' }],
    source: { kind: 'tool', callId: toolCallId },
    toolCallId,
    isError: false,
  }
  result = await collect(adapter, {
    provider: 'doubao',
    model: 'doubao-web',
    sessionId: 'tool-session',
    messages: [...toolStart, assistantToolCall, toolResult],
    tools: [toolSchema],
  })
  check('工具结果作为增量发回', bridge.lastSentText.includes('[TOOL_RESULT') && bridge.lastSentText.includes('dsh-tool-ok'))
  check('工具后续跑完成', result.text.includes('工具执行结果：dsh-tool-ok'), result.text)
  check('工具后续 finish=stop', result.finish?.reason.kind === 'stop')

  const skillSchema = {
    name: 'skill',
    description: 'Load the full instructions for a skill',
    parameters: { type: 'object', properties: { name: { type: 'string' } }, required: ['name'] },
  }
  const skillCatalog = {
    role: 'user',
    content: [{ type: 'text', text: '<available_skills>\n- `doubao-cloud-computer`: 在豆包云电脑执行自包含任务\n</available_skills>' }],
    source: {
      kind: 'skill-catalog',
      form: 'catalog',
      entries: [{ name: 'doubao-cloud-computer', description: '在豆包云电脑执行自包含任务' }],
    },
  }
  const skillStart = [
    system('Working directory: /tmp/dsh-work\nYou are DSH.'),
    user('请加载云电脑技能'),
    skillCatalog,
  ]
  result = await collect(adapter, {
    provider: 'doubao',
    model: 'doubao-web',
    sessionId: 'skill-session',
    messages: skillStart,
    tools: [skillSchema],
  })
  const skillCall = result.chunks.find((chunk) => chunk.type === 'block-end' && chunk.block.type === 'tool-call')
  check('skill manifest 只发 name|trigger', bridge.lastSentText.includes('[DSH_SKILLS v1]') && bridge.lastSentText.includes('doubao-cloud-computer|云电脑'))
  const manifestBlock = bridge.lastSentText.match(/\[DSH_SKILLS v1\][\s\S]*?\[\/DSH_SKILLS\]/)?.[0] ?? ''
  check('skill manifest 足够短', manifestBlock.length > 0 && manifestBlock.length < 80, `${String(manifestBlock.length)} chars`)
  check('skill 正文不进入 bootstrap', !bridge.lastSentText.includes('# 豆包云电脑（DSH ⇄ 豆包双端 skill）'))
  check('skill 工具协议可加载', bridge.lastSentText.includes('调用 skill 工具加载完整说明'))
  check('发出 skill 官方 tool-call', skillCall?.block.type === 'tool-call' && skillCall.block.name === 'skill')
  check('skill 参数正确', skillCall?.block.type === 'tool-call' && skillCall.block.arguments === '{"name":"doubao-cloud-computer"}')
  const skillCallId = skillCall?.block.type === 'tool-call' ? skillCall.block.id : undefined
  const skillBody = '<skill_content name="doubao-cloud-computer">\n<skill_instructions>\n# 豆包云电脑（DSH ⇄ 豆包双端 skill）\n测试正文\n</skill_instructions>\n</skill_content>'
  const assistantSkillCall = {
    role: 'assistant',
    content: [{ type: 'tool-call', id: skillCallId, name: 'skill', arguments: '{"name":"doubao-cloud-computer"}' }],
    source: { kind: 'model', provider: 'doubao', model: 'doubao-web' },
  }
  const skillResult = {
    role: 'tool',
    content: [{ type: 'text', text: skillBody }],
    source: { kind: 'tool', callId: skillCallId },
    toolCallId: skillCallId,
    isError: false,
  }
  result = await collect(adapter, {
    provider: 'doubao',
    model: 'doubao-web',
    sessionId: 'skill-session',
    messages: [...skillStart, assistantSkillCall, skillResult],
    tools: [skillSchema],
  })
  check('skill 正文首次按需发送', bridge.lastSentText.includes('<skill_instructions>') && bridge.lastSentText.includes('测试正文'))
  check('skill 正文不回传 manifest', !bridge.lastSentText.includes('[DSH_SKILLS v1]'))
  check('skill 加载后继续回答', result.text.includes('云电脑技能已加载'), result.text)

  result = await collect(adapter, {
    provider: 'doubao',
    model: 'doubao-web',
    sessionId: 'skill-session',
    messages: [...skillStart, assistantSkillCall, skillResult, user('继续')],
    tools: [skillSchema],
  })
  check('skill 正文不重复发送', !bridge.lastSentText.includes('<skill_instructions>') && bridge.lastSentText.includes('继续'))

  result = await collect(adapter, {
    provider: 'doubao',
    model: 'doubao-web',
    sessionId: 'skill-clear-session',
    messages: skillStart,
    tools: [skillSchema],
  })
  result = await collect(adapter, {
    provider: 'doubao',
    model: 'doubao-web',
    sessionId: 'skill-clear-session',
    messages: [
      ...skillStart,
      { id: 'clear-user', role: 'user', content: [{ type: 'text', text: '目录清空' }], source: { kind: 'user' } },
      {
        role: 'user',
        content: [{ type: 'text', text: '<available_skills>\n</available_skills>' }],
        source: { kind: 'skill-catalog', form: 'catalog', update: true, entries: [] },
      },
    ],
    tools: [skillSchema],
  })
  check('skill 目录清空会发空更新', bridge.lastSentText.includes('[DSH_SKILLS_UPDATE]') && bridge.lastSentText.includes('[DSH_SKILLS v1]\n[/DSH_SKILLS v1]'))

  result = await collect(adapter, {
    provider: 'doubao',
    model: 'doubao-web',
    sessionId: 'skill-history-session',
    messages: [
      system('Working directory: /tmp/dsh-work'),
      user('上一步'),
      assistantSkillCall,
      skillResult,
      user('继续'),
    ],
    tools: [skillSchema],
  })
  check('历史里的 skill 正文压成缓存占位', bridge.lastSentText.includes('<skill_content name="doubao-cloud-computer" cached="1"/>'))
  check('历史不重复展开 skill 正文', !bridge.lastSentText.includes('测试正文'))

  result = await collect(adapter, {
    provider: 'doubao',
    model: 'doubao-web',
    sessionId: 'compact-session',
    purpose: 'compaction',
    messages: [
      system('Working directory: /tmp/dsh-work\nYou are DSH.'),
      user('一段需要压缩的长对话'),
      user('You are now acting as a compaction engine for this AI coding assistant. Compact the conversation ABOVE.'),
    ],
  })
  check('compaction 注入豆包', bridge.lastSentText.includes('compaction engine') && bridge.lastSentText.includes('一段需要压缩的长对话'))
  check('compaction 返回摘要', result.text.includes('Primary Request and Intent'), result.text)
  check('compaction finish=stop', result.finish?.reason.kind === 'stop')

  result = await collect(adapter, {
    provider: 'doubao',
    model: 'doubao-web',
    sessionId: 'attachment-session',
    messages: [
      system('Working directory: /tmp/dsh-work'),
      {
        role: 'user',
        content: [
          { type: 'text', text: '附件测试' },
          {
            type: 'image',
            attachment: {
              attachmentId: 'sha256:test',
              name: 'pixel.png',
              mediaType: 'image/png',
              bytes: 68,
              width: 1,
              height: 1,
            },
          },
        ],
        source: { kind: 'user' },
      },
      { role: 'user', content: [{ type: 'text', text: 'Time sampled while preparing turn 1' }], source: { kind: 'time-context' } },
    ],
  })
  check('附件路径进入提示词', bridge.lastSentText.includes('[DSH_ATTACHMENTS]') && bridge.lastSentText.includes(imagePath))
  check('附件没有上传失败', !bridge.lastSentText.includes('附件上传失败'), bridge.lastSentText.slice(-300))
  check('附件进入豆包 file input', bridge.lastUploadedFiles.includes(imagePath), JSON.stringify(bridge.lastUploadedFiles))
  check('附件回复正常', result.text.includes('已收到附件'), result.text)
} finally {
  child.kill('SIGKILL')
  server.close()
  try { rmSync(profile, { recursive: true, force: true }) } catch {}
}

if (failures > 0) process.exit(1)
console.log('\nALL PASS')
