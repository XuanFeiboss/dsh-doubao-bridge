/**
 * 注入到豆包页面主世界（MAIN world）的桥接脚本。
 *
 * 只做三件事：
 *   1. 从 DOM 里按豆包当前结构抽取消息（角色 + 正文）；
 *   2. 找到输入框，清空并聚焦，交给 CDP Input.insertText 写入；
 *   3. 找到发送按钮或回退到 Enter，提交消息。
 *
 * 脚本用函数序列化注入，避免 bundler 对模板字符串里反引号的转义问题。
 * 函数必须完全自包含：不能引用模块作用域里的任何变量。
 */

import type { SelectorConfig } from '../config.js'

export interface InjectConfig extends SelectorConfig {}

export function buildBridgeScript(cfg: InjectConfig): string {
  return `(${bridgeMain.toString()})(${JSON.stringify(cfg)});`
}

function bridgeMain(CFG: InjectConfig): void {
  const VERSION = 3
  const w = window as unknown as Record<string, any>
  if (w.__DSH_DOUBAO__ !== undefined && w.__DSH_DOUBAO__.version === VERSION) {
    w.__DSH_DOUBAO__.configure(CFG)
    return
  }

  let cfg: InjectConfig = CFG
  let revision = 1

  const norm = (value: unknown): string => String(value ?? '')
    .replace(/\u200b/g, '')
    .replace(/\r\n?/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/[ \t]+\n/g, '\n')
    .trim()

  const qsa = (sel: string): HTMLElement[] => {
    if (sel === '') return []
    try {
      return Array.from(document.querySelectorAll(sel)) as HTMLElement[]
    } catch {
      return []
    }
  }

  const visible = (el: HTMLElement | null): boolean => {
    if (el === null || !el.isConnected) return false
    const rect = el.getBoundingClientRect()
    if (rect.width < 2 || rect.height < 2) return false
    const style = window.getComputedStyle(el)
    return style.display !== 'none' && style.visibility !== 'hidden' && Number(style.opacity) !== 0
  }

  const blobOf = (el: HTMLElement): string => {
    let cls = ''
    try {
      cls = typeof el.className === 'string' ? el.className : String((el.className as any)?.baseVal ?? '')
    } catch {
      cls = ''
    }
    const tid = el.getAttribute?.('data-testid') ?? ''
    const role = el.getAttribute?.('data-role') ?? ''
    return `${cls} ${el.id} ${tid} ${role}`.toLowerCase()
  }

  const USER_RE = /(send[\s_-]?message|message[\s_-]?send|user[\s_-]?message|message[\s_-]?user|chat[\s_-]?user|user[\s_-]?bubble|human[\s_-]?message|question[\s_-]?content)/
  const AI_RE = /(assistant|answer[\s_-]?content|receive[\s_-]?message|message[\s_-]?receive|ai[\s_-]?message|message[\s_-]?ai|bot[\s_-]?message|markdown[\s_-]?body|response[\s_-]?content)/

  const roleOf = (el: HTMLElement): 'user' | 'assistant' => {
    let node: HTMLElement | null = el
    let depth = 0
    while (node !== null && depth < 14) {
      const blob = blobOf(node)
      if (cfg.userMessage !== '') {
        try {
          if (node.matches(cfg.userMessage)) return 'user'
        } catch { /* invalid selector is reported by probe */ }
      }
      if (USER_RE.test(blob)) return 'user'
      if (AI_RE.test(blob)) return 'assistant'
      node = node.parentElement
      depth += 1
    }
    const rect = el.getBoundingClientRect()
    const vw = window.innerWidth || document.documentElement.clientWidth || 0
    if (rect.width > 0 && rect.width < vw * 0.72 && rect.left > vw * 0.26) return 'user'
    return 'assistant'
  }

  const messageNodes = (): HTMLElement[] => {
    const pick = (sel: string): HTMLElement[] => qsa(sel).filter(visible)
    let list: HTMLElement[] = []
    if (cfg.message !== '') list = pick(cfg.message)
    if (list.length === 0) list = pick('[data-testid="message_text_content"]')
    if (list.length === 0) list = pick('[data-testid*="message_text" i]')
    if (list.length === 0) list = pick('[data-testid*="message-content" i]')
    if (list.length === 0) {
      const main = (document.querySelector('[data-testid="chat_route_layout"] main') ?? document.querySelector('main')) as HTMLElement | null
      if (main !== null) list = Array.from(main.querySelectorAll('[class*="markdown" i]')) as HTMLElement[]
      list = list.filter(visible)
    }
    const set = new Set(list)
    return list.filter((el) => {
      let p: HTMLElement | null = el.parentElement
      while (p !== null) {
        if (set.has(p)) return false
        p = p.parentElement
      }
      return true
    })
  }

  const isStreaming = (): boolean => {
    const selectors = [
      '[data-testid="stop-button"]',
      'button[aria-label*="停止"]',
      'button[aria-label*="Stop" i]',
      '[class*="stop-generat" i]',
    ]
    for (const sel of selectors) {
      if (qsa(sel).some(visible)) return true
    }
    return false
  }

  const findInput = (): HTMLElement | null => {
    const selectors = [
      cfg.input,
      '[data-testid="chat_input_input"] .tiptap.ProseMirror',
      '.tiptap.ProseMirror',
      '[data-testid="chat_input"] [contenteditable="true"]',
      '[contenteditable="true"][role="textbox"]',
      '[contenteditable="true"]',
      'textarea',
    ]
    for (const sel of selectors) {
      if (sel === '') continue
      const el = qsa(sel).find(visible)
      if (el !== undefined) return el
    }
    return null
  }

  const findSend = (): HTMLElement | null => {
    const selectors = [
      cfg.send,
      '#flow-end-msg-send',
      '#flow-end-msg-send *',
      '[data-testid="send-button"]',
      'button[aria-label*="发送"]',
      'button[aria-label*="Send" i]',
      'button[type="submit"]',
    ]
    for (const sel of selectors) {
      if (sel === '') continue
      const list = qsa(sel).filter((el) => {
        if (!visible(el)) return false
        if (el instanceof HTMLButtonElement && el.disabled) return false
        if (el.getAttribute('aria-disabled') === 'true') return false
        return true
      })
      if (list.length > 0) return list[list.length - 1] ?? null
    }
    return null
  }

  const focusInput = (): Record<string, unknown> => {
    const el = findInput()
    if (el === null) return { ok: false, error: 'INPUT_NOT_FOUND' }
    el.scrollIntoView({ block: 'center' })
    el.focus()
    try { el.click() } catch { /* ignore */ }
    if (el instanceof HTMLTextAreaElement || el instanceof HTMLInputElement) {
      el.select()
    } else {
      const selection = window.getSelection()
      if (selection !== null) {
        const range = document.createRange()
        range.selectNodeContents(el)
        selection.removeAllRanges()
        selection.addRange(range)
        document.execCommand('delete')
      }
    }
    return { ok: true, tag: el.tagName, cls: blobOf(el).slice(0, 160) }
  }

  const inputText = (): string => {
    const el = findInput()
    if (el === null) return ''
    if (el instanceof HTMLTextAreaElement || el instanceof HTMLInputElement) return norm(el.value)
    return norm(el.innerText)
  }

  const fill = async (text: string): Promise<Record<string, unknown>> => {
    const focused = focusInput()
    if (focused.ok !== true) return focused
    const el = findInput()
    if (el === null) return { ok: false, error: 'INPUT_NOT_FOUND' }
    await new Promise((resolve) => setTimeout(resolve, 60))
    if (el instanceof HTMLTextAreaElement || el instanceof HTMLInputElement) {
      const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
      const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set
      setter?.call(el, text)
      el.dispatchEvent(new Event('input', { bubbles: true }))
      el.dispatchEvent(new Event('change', { bubbles: true }))
    } else {
      const ok = document.execCommand('insertText', false, text)
      if (ok !== true || norm(el.innerText) === '') {
        el.textContent = text
        el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: text }))
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 80))
    return { ok: inputText() !== '', text: inputText().slice(0, 200), tag: el.tagName }
  }

  const submit = (): Record<string, unknown> => {
    const btn = findSend()
    if (btn !== null) {
      btn.click()
      return { ok: true, via: 'button', cls: blobOf(btn).slice(0, 120) }
    }
    const el = findInput()
    if (el !== null) {
      const options = { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true }
      el.dispatchEvent(new KeyboardEvent('keydown', options as KeyboardEventInit))
      el.dispatchEvent(new KeyboardEvent('keypress', options as KeyboardEventInit))
      el.dispatchEvent(new KeyboardEvent('keyup', options as KeyboardEventInit))
      return { ok: true, via: 'enter' }
    }
    return { ok: false, error: 'SEND_NOT_FOUND' }
  }

  const snapshot = (): Record<string, unknown> => {
    const nodes = messageNodes()
    const messages: Array<Record<string, unknown>> = []
    nodes.forEach((el, index) => {
      const text = norm(el.innerText ?? el.textContent ?? '')
      if (text === '') return
      messages.push({ id: `m${index}`, role: roleOf(el), text })
    })
    return {
      ok: true,
      url: location.href,
      title: document.title,
      messages,
      streaming: isStreaming(),
      inputReady: findInput() !== null,
      sendReady: findSend() !== null,
      revision,
    }
  }

  const findRuntimeButton = (): HTMLElement | null => {
    const nodes = Array.from(document.querySelectorAll('button, [role="button"], [role="menuitem"], div, span')) as HTMLElement[]
    const candidates = nodes.filter((el) => {
      if (!visible(el)) return false
      const text = norm(el.innerText ?? el.textContent ?? '')
      if (text !== '本地电脑' && text !== '云电脑') return false
      const rect = el.getBoundingClientRect()
      return rect.width > 8 && rect.height > 8 && rect.width < 420 && rect.height < 100
    })
    candidates.sort((a, b) => {
      const ra = a.getBoundingClientRect()
      const rb = b.getBoundingClientRect()
      return ra.width * ra.height - rb.width * rb.height
    })
    return candidates[0] ?? null
  }

  const clickNode = (el: HTMLElement): void => {
    try {
      el.scrollIntoView({ block: 'center' })
    } catch { /* ignore */ }
    const rect = el.getBoundingClientRect()
    const init = {
      bubbles: true,
      cancelable: true,
      view: window,
      clientX: rect.left + rect.width / 2,
      clientY: rect.top + rect.height / 2,
    }
    try { el.dispatchEvent(new PointerEvent('pointerdown', init)) } catch { /* ignore */ }
    try { el.dispatchEvent(new MouseEvent('mousedown', init)) } catch { /* ignore */ }
    try { el.dispatchEvent(new MouseEvent('mouseup', init)) } catch { /* ignore */ }
    try { el.click() } catch { /* ignore */ }
  }

  const findTextNode = (needle: string): HTMLElement | null => {
    const nodes = Array.from(document.querySelectorAll('button, [role="button"], [role="menuitem"], a, div, span')) as HTMLElement[]
    const candidates = nodes.filter((el) => {
      if (!visible(el)) return false
      const text = norm(el.innerText ?? el.textContent ?? '')
      if (text !== needle) return false
      const rect = el.getBoundingClientRect()
      return rect.width > 6 && rect.height > 6 && rect.width < 460 && rect.height < 120
    })
    candidates.sort((a, b) => {
      const ra = a.getBoundingClientRect()
      const rb = b.getBoundingClientRect()
      return ra.width * ra.height - rb.width * rb.height
    })
    return candidates[0] ?? null
  }

  const cloudStatus = (): Record<string, unknown> => {
    const runtime = findRuntimeButton()
    const runtimeText = runtime === null ? '' : norm(runtime.innerText ?? runtime.textContent ?? '')
    return {
      ok: true,
      mode: runtimeText === '云电脑' ? 'cloud' : runtimeText === '本地电脑' ? 'local' : 'unknown',
      runtimeText,
      inputReady: findInput() !== null,
      sendReady: findSend() !== null,
      url: location.href,
      title: document.title,
      body: norm(document.body?.innerText ?? '').slice(0, 300),
    }
  }

  const ensureCloudRuntime = async (): Promise<Record<string, unknown>> => {
    const before = cloudStatus()
    if (before.inputReady === true && before.mode === 'cloud') return { ...before, changed: false }

    // 不在工作任务页时，先点左侧“工作任务”。找不到也没关系，后面继续尝试运行时按钮。
    // 注意：聊天页也有输入框，所以不能只看 inputReady；只要没有运行时按钮就尝试切工作任务。
    if (findRuntimeButton() === null && findTextNode('工作任务') !== null) {
      clickNode(findTextNode('工作任务')!)
      await new Promise((resolve) => setTimeout(resolve, 1200))
    }

    const runtime = findRuntimeButton()
    if (runtime !== null && norm(runtime.innerText ?? runtime.textContent ?? '') !== '云电脑') {
      clickNode(runtime)
      await new Promise((resolve) => setTimeout(resolve, 350))
    }

    const cloud = findTextNode('云电脑')
    if (cloud !== null) {
      clickNode(cloud)
      await new Promise((resolve) => setTimeout(resolve, 1000))
    } else if (norm(document.body?.innerText ?? '').includes('云电脑')) {
      // 有的版本把“云电脑”做成菜单项，文本里带图标/副标题；退化为按包含匹配。
      const nodes = Array.from(document.querySelectorAll('[role="menuitem"], button, div')) as HTMLElement[]
      const hit = nodes.find((el) => {
        if (!visible(el)) return false
        const text = norm(el.innerText ?? el.textContent ?? '')
        if (text !== '云电脑' && !text.startsWith('云电脑')) return false
        const rect = el.getBoundingClientRect()
        return rect.width > 6 && rect.height > 6 && rect.width < 460 && rect.height < 100
      })
      if (hit !== undefined) {
        clickNode(hit)
        await new Promise((resolve) => setTimeout(resolve, 1000))
      }
    }

    const after = cloudStatus()
    return { ...after, changed: true }
  }

  const probe = (): Record<string, unknown> => {
    const count = (sel: string): number => {
      try { return document.querySelectorAll(sel).length } catch { return -1 }
    }
    const describe = (el: HTMLElement | null): Record<string, unknown> | null => {
      if (el === null) return null
      const rect = el.getBoundingClientRect()
      return {
        tag: el.tagName,
        id: el.id,
        cls: String(el.className).slice(0, 200),
        testid: el.getAttribute('data-testid'),
        aria: el.getAttribute('aria-label'),
        text: norm(el.innerText).slice(0, 120),
        rect: { x: Math.round(rect.x), y: Math.round(rect.y), w: Math.round(rect.width), h: Math.round(rect.height) },
      }
    }
    const nodes = messageNodes()
    const samples = nodes.slice(-5).map((el) => ({
      role: roleOf(el),
      ...describe(el),
    }))
    const buttons = Array.from(document.querySelectorAll('button')) as HTMLButtonElement[]
    const sendCandidates = buttons
      .filter((btn) => visible(btn))
      .filter((btn) => /send|发送/i.test(`${btn.getAttribute('aria-label') ?? ''} ${btn.id} ${String(btn.className)}`))
      .slice(0, 8)
      .map((btn) => describe(btn))
    return {
      ok: true,
      url: location.href,
      title: document.title,
      input: describe(findInput()),
      send: describe(findSend()),
      sendCandidates,
      counts: {
        message_nodes: nodes.length,
        message_text_content: count('[data-testid="message_text_content"]'),
        message_testid_any: count('[data-testid*="message" i]'),
        message_class_any: count('[class*="message" i]'),
        markdown_class_any: count('[class*="markdown" i]'),
        contenteditable: count('[contenteditable="true"]'),
        textarea: count('textarea'),
        buttons: count('button'),
      },
      testIds: Array.from(new Set(Array.from(document.querySelectorAll('[data-testid]')).map((el) => el.getAttribute('data-testid') ?? '')))
        .filter((id) => /message|chat|input|send/i.test(id))
        .slice(0, 60),
      samples,
    }
  }

  const configure = (next: InjectConfig): void => {
    cfg = next
    revision += 1
  }

  const observer = new MutationObserver(() => { revision += 1 })
  const start = (): void => {
    if (document.body !== null) {
      observer.observe(document.body, { childList: true, subtree: true, characterData: true })
    } else {
      window.setTimeout(start, 300)
    }
  }
  start()

  w.__DSH_DOUBAO__ = {
    version: VERSION,
    configure,
    snapshot,
    probe,
    focusInput,
    fill,
    submit,
    inputText,
    cloudStatus,
    ensureCloudRuntime,
  }
}
