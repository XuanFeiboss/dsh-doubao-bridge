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
  const VERSION = 4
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

  // ===== 通用 UI 控件操作：模型 / 工作区 / 运行环境 / 开关 / 任意按钮 =====
  const sleep = (ms: number): Promise<void> => new Promise((resolve) => { window.setTimeout(resolve, ms) })

  const isDisabled = (el: HTMLElement): boolean => {
    if (el instanceof HTMLButtonElement && el.disabled) return true
    if (el.getAttribute('aria-disabled') === 'true') return true
    return false
  }

  const controlLabel = (el: HTMLElement | null): string => {
    if (el === null) return ''
    return norm(el.getAttribute('aria-label') || el.getAttribute('title') || el.innerText || el.textContent || '')
  }

  const describeTrigger = (el: HTMLElement | null): Record<string, unknown> | null => {
    if (el === null) return null
    return {
      text: norm(el.innerText || el.textContent || ''),
      aria: el.getAttribute('aria-label') ?? '',
      testid: el.getAttribute('data-testid') ?? '',
      tag: el.tagName,
    }
  }

  const stateAttrs = (el: HTMLElement | null): Record<string, unknown> => {
    if (el === null) return {}
    return {
      pressed: el.getAttribute('aria-pressed'),
      checked: el.getAttribute('aria-checked'),
      selected: el.getAttribute('aria-selected'),
      expanded: el.getAttribute('aria-expanded'),
      disabled: isDisabled(el),
    }
  }

  const loosePointer = (el: HTMLElement): boolean => {
    try {
      if (el.style.cursor === 'pointer') return true
      const cls = typeof el.className === 'string' ? el.className : ''
      return /cursor[-_]?pointer/i.test(cls)
    } catch {
      return false
    }
  }

  let candCacheRevision = -1
  let candCache: HTMLElement[] = []

  const uiCandidates = (): HTMLElement[] => {
    if (candCacheRevision === revision) return candCache
    const selector = 'button, a, select, [role="button"], [role="menuitem"], [role="menuitemradio"], [role="menuitemcheckbox"], [role="option"], [role="radio"], [role="switch"], [role="tab"], [role="combobox"], [aria-haspopup], [aria-pressed], [aria-checked], [data-testid]'
    const list = Array.from(document.querySelectorAll(selector)) as HTMLElement[]
    // 一些版本用普通 div/span 当按钮：只补充光标为 pointer、文本很短的叶子节点。
    for (const el of Array.from(document.querySelectorAll('div, span')) as HTMLElement[]) {
      if (list.length > 600) break
      if (el.childElementCount > 3 || !loosePointer(el)) continue
      const text = norm(el.innerText || el.textContent || '')
      if (text === '' || text.length > 24 || text.includes('\n')) continue
      list.push(el)
    }
    const ranked = list
      .filter((el) => {
        const rect = el.getBoundingClientRect()
        if (rect.width < 4 || rect.height < 4 || rect.width > 620 || rect.height > 160) return false
        if (!visible(el)) return false
        const text = norm(el.innerText || el.textContent || '')
        if (text.length > 80) return false
        return text !== '' || (el.getAttribute('aria-label') ?? '') !== ''
      })
      .sort((a, b) => {
        const rank = (el: HTMLElement): number => {
          if (el.tagName === 'BUTTON') return 3
          if (/^(button|menuitem|menuitemradio|option|radio|switch|tab|combobox)$/.test(el.getAttribute('role') ?? '')) return 3
          if (el.hasAttribute('aria-haspopup')) return 2
          return 1
        }
        return rank(b) - rank(a)
      })
    const seen = new Set<string>()
    const result: HTMLElement[] = []
    for (const el of ranked) {
      const rect = el.getBoundingClientRect()
      const key = `${norm(el.innerText || el.textContent || '')}|${el.getAttribute('aria-label') ?? ''}|${String(el.getAttribute('data-testid') ?? '')}|${String(Math.round(rect.top))}|${String(Math.round(rect.left))}`
      if (seen.has(key)) continue
      seen.add(key)
      result.push(el)
    }
    candCacheRevision = revision
    candCache = result.slice(0, 140)
    return candCache
  }

  const triggerScore = (el: HTMLElement, target: string): number => {
    if (!visible(el) || isDisabled(el)) return -1000
    const text = norm(el.innerText || el.textContent || '')
    const aria = el.getAttribute('aria-label') ?? ''
    const title = el.getAttribute('title') ?? ''
    const tid = (el.getAttribute('data-testid') ?? '').toLowerCase()
    const cls = (typeof el.className === 'string' ? el.className : '').toLowerCase()
    const blob = `${text} ${aria} ${title} ${tid} ${cls}`.toLowerCase()
    if (text.length > 40 || text.includes('\n')) return -1000
    if (/发送|上传|语音|停止|附件|send|upload|voice|stop|attach/i.test(`${text} ${aria}`)) return -1000
    const t = target.trim().toLowerCase()
    const line = text.toLowerCase()
    let score = 0
    let inComposer = false
    try {
      inComposer = el.closest('[data-testid*="chat_input" i], [data-testid*="composer" i], [class*="composer" i], [class*="chat-input" i], [class*="input-area" i], [class*="input-box" i], [class*="input-container" i]') !== null
    } catch { /* ignore */ }
    if (!inComposer) {
      const rect = el.getBoundingClientRect()
      inComposer = rect.top > (window.innerHeight || 800) * 0.55
    }
    if (inComposer) score += 25
    if (el.hasAttribute('aria-haspopup') || el.hasAttribute('aria-expanded')) score += 40
    if (el.tagName === 'BUTTON' || el.getAttribute('role') === 'button' || el.getAttribute('role') === 'combobox') score += 20

    if (target === 'model') {
      if (/模型|model/.test(`${text} ${aria} ${title} ${tid}`)) score += 120
      if (/^(豆包|doubao)(\s|$|[\d.])/i.test(text) || /^(豆包|doubao)\s*(pro|lite|think|思考|快速)/i.test(text)) score += 80
      if (/深度思考|联网搜索/.test(text)) score -= 150
    } else if (target === 'workspace') {
      if (/工作区|工作目录|workspace/i.test(`${text} ${aria} ${title} ${tid}`)) score += 120
      if (text === '本地电脑' || text === '云电脑') score -= 80
      if (/新对话|新建|搜索|设置|模型/.test(text)) score -= 100
    } else if (target === 'runtime') {
      if (text === '本地电脑' || text === '云电脑') score += 100
      else return -1000
    } else if (target === 'mode') {
      if (/深度思考|思考|联网|搜索|模式|自动|快捷/.test(`${text} ${aria}`)) score += 90
      if (/模型|model|发送/.test(`${text} ${aria}`)) score -= 100
    } else {
      if (line === t) score += 120
      else if (aria.toLowerCase() === t) score += 110
      else if (line.startsWith(t)) score += 80
      else if (line.includes(t) || blob.includes(t)) score += 50
    }
    return score
  }

  const findTrigger = (target: string): HTMLElement | null => {
    const t = target.trim()
    if (t === '') return null
    if (/^[.#\[]/.test(t)) {
      try {
        const direct = (Array.from(document.querySelectorAll(t)) as HTMLElement[]).find((el) => visible(el))
        if (direct !== undefined) return direct
      } catch { /* 不是选择器 */ }
    }
    let best: HTMLElement | null = null
    let bestScore = 0
    for (const el of uiCandidates()) {
      const score = triggerScore(el, target)
      if (score > bestScore) {
        bestScore = score
        best = el
      }
    }
    return bestScore >= 20 ? best : null
  }

  const OPTION_SELECTOR = '[role="menuitem"], [role="menuitemradio"], [role="menuitemcheckbox"], [role="option"], [role="radio"], [role="tab"]'

  let openedTrigger: HTMLElement | null = null
  let openedOptions: HTMLElement[] = []

  const pressEscape = async (): Promise<void> => {
    const target = (document.activeElement as HTMLElement | null) ?? document.body
    for (const type of ['keydown', 'keyup'] as const) {
      const init = { key: 'Escape', code: 'Escape', keyCode: 27, which: 27, bubbles: true, cancelable: true }
      try { target.dispatchEvent(new KeyboardEvent(type, init as KeyboardEventInit)) } catch { /* ignore */ }
      try { document.dispatchEvent(new KeyboardEvent(type, init as KeyboardEventInit)) } catch { /* ignore */ }
    }
    await sleep(140)
  }

  const closeMenus = async (): Promise<Record<string, unknown>> => {
    await pressEscape()
    if (openedOptions.some((el) => el.isConnected && visible(el))) await pressEscape()
    openedTrigger = null
    openedOptions = []
    return { ok: true }
  }

  const collectOptions = (trigger: HTMLElement | null, before: WeakSet<Element>): HTMLElement[] => {
    const pool: HTMLElement[] = []
    const push = (el: HTMLElement): void => {
      if (el === trigger) return
      if (before.has(el)) return
      if (!visible(el) || isDisabled(el)) return
      const text = norm(el.innerText || el.textContent || '')
      const aria = el.getAttribute('aria-label') ?? ''
      if (text === '' && aria === '') return
      const rect = el.getBoundingClientRect()
      if (rect.width < 8 || rect.height < 8 || rect.width > 560 || rect.height > 180) return
      if (text.length > 120) return
      pool.push(el)
    }
    for (const el of Array.from(document.querySelectorAll(OPTION_SELECTOR)) as HTMLElement[]) push(el)
    if (pool.length === 0) {
      const containers = Array.from(document.querySelectorAll('[role="menu"], [role="listbox"], [role="dialog"], [data-radix-popper-content-wrapper], [class*="popover" i], [class*="dropdown" i], [class*="popper" i], [class*="select-menu" i], [class*="menu-content" i], [class*="menu-inner" i]')) as HTMLElement[]
      for (const box of containers) {
        if (!visible(box)) continue
        for (const el of Array.from(box.querySelectorAll('button, li, [tabindex], div, span')) as HTMLElement[]) {
          if (el.childElementCount > 3) continue
          push(el)
        }
      }
    }
    const seen = new Set<string>()
    const result: HTMLElement[] = []
    for (const el of pool) {
      const text = norm(el.innerText || el.textContent || '') || (el.getAttribute('aria-label') ?? '')
      if (seen.has(text)) continue
      if (result.some((parent) => parent.contains(el))) continue
      seen.add(text)
      result.push(el)
    }
    return result.slice(0, 40)
  }

  const openOptions = async (target: string): Promise<Record<string, unknown>> => {
    let name = target.trim()
    if (name === '') return { ok: false, target, options: [], error: 'EMPTY_TARGET' }
    let trig = findTrigger(name)
    if (trig === null && name === 'workspace') {
      // 有的版本没有独立的“工作区”下拉，把“本地电脑/云电脑”当成工作区选择。
      name = 'runtime'
      trig = findRuntimeButton() ?? findTrigger('runtime')
    }
    if (trig === null && name === 'runtime') trig = findRuntimeButton() ?? findTrigger('runtime')
    if (trig === null) return { ok: false, target: name, options: [], error: 'TRIGGER_NOT_FOUND' }

    await closeMenus()
    const before = new WeakSet<Element>()
    // 只把“点击前已可见”的选项算作旧选项；有些页面菜单常驻 DOM、只是 display:none 切换，不能因此被排除。
    for (const el of Array.from(document.querySelectorAll(OPTION_SELECTOR))) {
      if (visible(el as HTMLElement)) before.add(el)
    }
    const attrBefore = stateAttrs(trig)
    clickNode(trig)
    let options: HTMLElement[] = []
    for (let i = 0; i < 8; i += 1) {
      await sleep(160)
      options = collectOptions(trig, before)
      if (options.length > 0) break
    }
    openedTrigger = trig
    openedOptions = options
    const triggerText = controlLabel(trig)
    if (options.length === 0) {
      const attrAfter = stateAttrs(trig)
      const toggled = JSON.stringify(attrBefore) !== JSON.stringify(attrAfter)
      return {
        ok: false,
        target: name,
        triggerText,
        options: [],
        toggled,
        pressed: (attrAfter.pressed as string | null | undefined) ?? null,
        checked: (attrAfter.checked as string | null | undefined) ?? null,
        error: toggled ? 'TRIGGER_TOGGLED' : 'NO_OPTIONS',
      }
    }
    return {
      ok: true,
      target: name,
      triggerText,
      options: options.map((el) => ({
        text: norm(el.innerText || el.textContent || '') || (el.getAttribute('aria-label') ?? ''),
        aria: el.getAttribute('aria-label') ?? undefined,
        selected: el.getAttribute('aria-selected') === 'true' || el.getAttribute('aria-checked') === 'true',
        disabled: isDisabled(el),
        testid: el.getAttribute('data-testid') ?? undefined,
      })),
    }
  }

  const uiState = (withControls: boolean): Record<string, unknown> => {
    const modelEl = findTrigger('model')
    const workspaceEl = findTrigger('workspace')
    const runtimeEl = findRuntimeButton()
    const runtimeText = runtimeEl === null ? '' : norm(runtimeEl.innerText || runtimeEl.textContent || '')
    const kind = runtimeText === '云电脑' ? 'cloud' : runtimeText === '本地电脑' ? 'local' : 'unknown'
    const modes: Array<Record<string, unknown>> = []
    const modeRe = /^(深度思考|思考|联网搜索|联网|自动|帮我写作|写作|图片生成|视频生成|翻译|编程|更多)$/i
    const input = findInput()
    let scope: HTMLElement | null = null
    if (input !== null) {
      const scopeSelector = '[data-testid*="chat_input" i], [data-testid*="composer" i], [class*="composer" i], [class*="chat-input" i], [class*="input-area" i], [class*="input-box" i], [class*="input-container" i], [class*="chat_input" i]'
      const direct = input.closest(scopeSelector) as HTMLElement | null
      const hasModeIn = (root: HTMLElement): boolean => Array.from(root.querySelectorAll('button, [role="button"], [role="switch"], [aria-pressed], [aria-checked]'))
        .some((el) => el !== input && visible(el as HTMLElement) && (modeRe.test(norm(el.textContent || '')) || el.getAttribute('aria-pressed') !== null || el.getAttribute('aria-checked') !== null))
      if (direct !== null && hasModeIn(direct)) {
        scope = direct
      } else {
        // 向上找第一个包含模式开关/模式按钮的容器（最多 10 层），找不到再退回直接作用域。
        let node: HTMLElement | null = input.parentElement
        for (let i = 0; i < 10 && node !== null; i += 1) {
          if (hasModeIn(node)) {
            scope = node
            break
          }
          node = node.parentElement
        }
        if (scope === null && direct !== null) scope = direct
      }
    }
    if (scope !== null) {
      for (const el of Array.from(scope.querySelectorAll('button, [role="button"], [role="switch"], [aria-pressed], [aria-checked]')) as HTMLElement[]) {
        if (!visible(el) || el === input) continue
        const text = norm(el.innerText || el.textContent || '') || (el.getAttribute('aria-label') ?? '')
        if (text === '' || text.length > 16) continue
        const pressed = el.getAttribute('aria-pressed')
        const checked = el.getAttribute('aria-checked')
        if (modeRe.test(text) || pressed !== null || checked !== null) {
          if (modes.some((item) => item.text === text)) continue
          modes.push({ text, pressed, checked, disabled: isDisabled(el) })
        }
      }
    }
    const out: Record<string, unknown> = {
      ok: true,
      url: location.href,
      title: document.title,
      model: modelEl === null ? '' : controlLabel(modelEl),
      workspace: workspaceEl === null ? '' : controlLabel(workspaceEl),
      runtime: runtimeText,
      workspaceKind: kind,
      modes: modes.slice(0, 12),
      triggers: {
        model: describeTrigger(modelEl),
        workspace: describeTrigger(workspaceEl),
        runtime: describeTrigger(runtimeEl),
      },
    }
    if (withControls) {
      out.controls = uiCandidates().slice(0, 80).map((el) => ({
        text: norm(el.innerText || el.textContent || ''),
        aria: el.getAttribute('aria-label') ?? '',
        role: el.getAttribute('role') ?? '',
        tag: el.tagName,
        testid: el.getAttribute('data-testid') ?? '',
        selected: el.getAttribute('aria-selected'),
        checked: el.getAttribute('aria-checked'),
        pressed: el.getAttribute('aria-pressed'),
        disabled: isDisabled(el),
      }))
    }
    return out
  }

  const chooseOption = async (target: string, value: string): Promise<Record<string, unknown>> => {
    const desired = norm(value)
    if (desired === '') return { ok: false, target, options: [], error: 'EMPTY_VALUE' }
    const before = uiState(false)
    const opened = await openOptions(target)
    if (opened.ok !== true || openedOptions.length === 0) {
      return { ok: false, target: String(opened.target ?? target), triggerText: opened.triggerText, options: [], error: String(opened.error ?? 'NO_OPTIONS') }
    }
    const targetName = String(opened.target ?? target)
    const normLoose = (s: string): string => s.toLowerCase().replace(/[\s·\-_/|:：()（）\[\]【】]+/g, '')
    const aliases = (v: string): string[] => {
      const out = [v, normLoose(v)]
      const low = v.trim().toLowerCase()
      if (targetName === 'runtime' || targetName === 'workspace') {
        if (low === 'local' || low === '本地' || low === '本机' || low === '本地电脑' || low === 'local pc') out.push('本地电脑', 'local')
        if (low === 'cloud' || low === '云' || low === '云端' || low === '云电脑' || low === 'cloud pc') out.push('云电脑', 'cloud')
      }
      return out
    }
    const wanted = aliases(desired).map((item) => item.toLowerCase())
    const wantedLoose = wanted.map(normLoose)
    const desiredLow = desired.toLowerCase()
    let matchedIndex = -1
    let matchedScore = 0
    openedOptions.forEach((el, index) => {
      const rawText = el.innerText || el.textContent || ''
      // 选项里常带副标题/描述（如“旗舰模型\n豆包 2.0 Pro”）：把每一行也当独立候选，保证精确匹配到模型名本身。
      const lines = rawText.split(/\n+/).map((line) => norm(line)).filter((line) => line !== '')
      const variants = Array.from(new Set([
        norm(rawText),
        ...lines,
        norm(el.getAttribute('aria-label') ?? ''),
        norm(el.getAttribute('title') ?? ''),
      ].filter((item) => item !== '')))
      let score = 0
      for (const variant of variants) {
        const lower = variant.toLowerCase()
        const loose = normLoose(variant)
        if (lower === desiredLow) score = Math.max(score, 100)
        else if (wanted.includes(lower)) score = Math.max(score, 95)
        else if (wantedLoose.includes(loose)) score = Math.max(score, 90)
        else if (desiredLow.length >= 2 && lower.startsWith(desiredLow)) score = Math.max(score, 80)
        else if (wanted.some((item) => item.length >= 2 && lower.includes(item))) score = Math.max(score, 70)
        else if (desiredLow.length >= 2 && lower.includes(desiredLow)) score = Math.max(score, 60)
      }
      if (score > matchedScore) {
        matchedScore = score
        matchedIndex = index
      }
    })
    const optionTexts = ((opened.options as Array<{ text?: string }>) ?? []).map((item) => String(item.text ?? ''))
    if (matchedIndex < 0) {
      await closeMenus()
      return { ok: false, target: targetName, triggerText: opened.triggerText, options: optionTexts, error: 'OPTION_NOT_FOUND' }
    }
    const chosenEl = openedOptions[matchedIndex]!
    const chosenText = norm(chosenEl.innerText || chosenEl.textContent || '') || (chosenEl.getAttribute('aria-label') ?? '')
    clickNode(chosenEl)
    await sleep(700)
    openedTrigger = null
    openedOptions = []
    const after = uiState(false)
    const pick = (s: Record<string, unknown>): Record<string, unknown> => ({ model: s.model, workspace: s.workspace, runtime: s.runtime, workspaceKind: s.workspaceKind })
    return {
      ok: true,
      target: targetName,
      chosen: chosenText,
      changed: JSON.stringify(pick(before)) !== JSON.stringify(pick(after)),
      triggerText: opened.triggerText,
      options: optionTexts,
      before: pick(before),
      after: pick(after),
    }
  }

  const clickControl = async (needle: string): Promise<Record<string, unknown>> => {
    const want = norm(needle)
    if (want === '') return { ok: false, clicked: false, error: 'EMPTY' }
    let el: HTMLElement | null = null
    if (/^[.#\[]/.test(want)) {
      try {
        el = (Array.from(document.querySelectorAll(want)) as HTMLElement[]).find((node) => visible(node)) ?? null
      } catch { /* 不是选择器 */ }
    }
    if (el === null) {
      const cands = uiCandidates()
      const exact = cands.filter((node) => {
        const text = norm(node.innerText || node.textContent || '')
        return text === want || (node.getAttribute('aria-label') ?? '') === want || (node.getAttribute('data-testid') ?? '') === want
      })
      const pool = exact.length > 0 ? exact : cands.filter((node) => {
        const text = norm(node.innerText || node.textContent || '')
        return text.includes(want) || (node.getAttribute('aria-label') ?? '').includes(want)
      })
      el = pool[0] ?? null
    }
    if (el === null) el = findTextNode(want)
    if (el === null) return { ok: false, clicked: false, error: 'CONTROL_NOT_FOUND' }
    const before = stateAttrs(el)
    const label = controlLabel(el)
    clickNode(el)
    await sleep(400)
    const after = el.isConnected ? stateAttrs(el) : {}
    return {
      ok: true,
      clicked: true,
      text: label,
      toggled: JSON.stringify(before) !== JSON.stringify(after) || !el.isConnected,
      pressed: (after.pressed as string | null | undefined) ?? null,
      checked: (after.checked as string | null | undefined) ?? null,
      before: JSON.stringify(before),
      after: JSON.stringify(after),
    }
  }

  const newChat = async (): Promise<Record<string, unknown>> => {
    const labels = ['新对话', '新建对话', '新聊天', '新建聊天', '开启新对话', '新建会话', '新会话']
    let el: HTMLElement | null = null
    for (const node of uiCandidates()) {
      const text = norm(node.innerText || node.textContent || '')
      const aria = node.getAttribute('aria-label') ?? ''
      const tid = node.getAttribute('data-testid') ?? ''
      if (labels.includes(text) || labels.includes(aria) || /new[-_ ]?(chat|conversation)/i.test(tid) || labels.some((label) => aria.includes(label))) {
        el = node
        break
      }
    }
    if (el === null) return { ok: false, clicked: false, error: 'NEW_CHAT_NOT_FOUND' }
    const label = controlLabel(el)
    clickNode(el)
    await sleep(650)
    return { ok: true, clicked: true, text: label, url: location.href }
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
    uiState,
    openOptions,
    chooseOption,
    closeMenus,
    clickControl,
    newChat,
  }
}
