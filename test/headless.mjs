/**
 * 无头豆包端到端测试：用云主机的 Chromium 启动内置模拟豆包页面，
 * 再通过真实的 DoubaoBridge（CDP + 注入脚本）连接并操作 UI。
 *
 * 运行：node test/headless.mjs
 */

import { DoubaoBridge, startHeadlessDoubao, stopHeadlessDoubao, headlessStatus } from '../lib/index.js'

const PORT = 9340
let failures = 0
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail === '' ? '' : ` — ${detail}`}`)
  if (!ok) failures += 1
}

const bridge = new DoubaoBridge({
  enabled: true,
  cdpPort: PORT,
  doubaoExe: '',
  autoAttach: false,
  pollMs: 300,
  maxMessages: 200,
  waitTimeoutMs: 15000,
  selectors: { message: '', userMessage: '', input: '', send: '' },
  desktopMode: 'all',
  debug: false,
}, (message) => console.log(`  ${message}`))

try {
  const started = await startHeadlessDoubao({ port: PORT })
  check('无头豆包启动', started.running === true, started.error ?? `pid=${String(started.pid)} http=${String(started.httpPort)}`)
  if (!started.running) throw new Error(started.error ?? 'start failed')

  const status = await bridge.attach(PORT)
  check('桥接连接', status.connected === true, status.lastError)
  check('初始模型', status.model === '豆包 2.0 Pro', status.model)
  check('初始工作区', status.workspace === '默认工作区', status.workspace)

  const initial = await bridge.uiState()
  check('uiState modes 含深度思考', initial.modes.some((item) => item.text === '深度思考'), JSON.stringify(initial.modes))

  const openedModel = await bridge.openOptions('model')
  check('展开模型菜单', openedModel.ok === true && openedModel.options.length === 3, (openedModel.options ?? []).map((item) => item.text).join(','))
  await bridge.closeMenus()

  const chosenModel = await bridge.chooseOption('model', '豆包 2.0')
  check('切换模型', chosenModel.ok === true && chosenModel.after?.model === '豆包 2.0', JSON.stringify(chosenModel.after ?? chosenModel.error))

  const chosenWorkspace = await bridge.chooseOption('workspace', '项目工作区')
  check('切换工作区', chosenWorkspace.ok === true && chosenWorkspace.after?.workspace === '项目工作区', JSON.stringify(chosenWorkspace.after ?? chosenWorkspace.error))

  // 运行环境按钮只在“工作任务”下可见。
  const tab = await bridge.clickControl('工作任务')
  check('切到工作任务', tab.ok === true, JSON.stringify(tab))
  await new Promise((resolve) => setTimeout(resolve, 500))
  const chosenCloud = await bridge.chooseOption('runtime', '云电脑')
  check('切换云电脑', chosenCloud.ok === true && chosenCloud.after?.runtime === '云电脑' && chosenCloud.after?.workspaceKind === 'cloud', JSON.stringify(chosenCloud.after ?? chosenCloud.error))
  const chosenLocal = await bridge.chooseOption('runtime', '本地电脑')
  check('切回本地电脑', chosenLocal.ok === true && chosenLocal.after?.runtime === '本地电脑', JSON.stringify(chosenLocal.after ?? chosenLocal.error))

  const clicked = await bridge.clickControl('深度思考')
  check('点击深度思考', clicked.ok === true && clicked.toggled === true && clicked.pressed === 'true', JSON.stringify(clicked))

  const fresh = await bridge.newChat()
  check('新建对话', fresh.ok === true, JSON.stringify(fresh))

  const sent = await bridge.send('测试消息', { wait: true, timeoutMs: 10000 })
  check('发送并收到回复', sent.ok === true && sent.reply.includes('收到：测试消息') && sent.reply.includes('豆包 2.0') && sent.reply.includes('项目工作区'), sent.reply || sent.error)

  const afterSend = await bridge.uiState()
  check('回复后 UI 状态', afterSend.model === '豆包 2.0' && afterSend.workspace === '项目工作区', `${afterSend.model} / ${afterSend.workspace} / ${afterSend.runtime}`)

  await bridge.detach()
  const stopped = await stopHeadlessDoubao()
  check('停止无头豆包', stopped.running === false && headlessStatus().running === false)
} catch (error) {
  console.error('TEST ERROR:', error)
  failures += 1
  try { await stopHeadlessDoubao() } catch { /* ignore */ }
}

console.log(failures === 0 ? '\nALL PASS' : `\n${String(failures)} FAILED`)
process.exit(failures === 0 ? 0 : 1)