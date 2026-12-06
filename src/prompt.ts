/**
 * DSH 请求 → 豆包文本协议。
 *
 * 豆包网页没有原生 function calling / system 角色，所以这里把 DSH 官方的
 * system prompt、完整对话历史、工具 schema 和附件句柄投影成一段文本协议。
 * 模型输出再被解析回 DSH 官方的 `tool-call` 流分片，工具执行仍由 DSH 的
 * tool 流水线完成。
 */

import type {
  ContentBlock,
  GenerateOptions,
  RequestMessage,
  ToolSchema,
} from '@deepseek-ai/dsh-llm'

export interface SkillCatalogEntry {
  name: string
  description: string
}

export interface NormalizedMessage {
  id: string
  role: 'system' | 'developer' | 'user' | 'assistant' | 'tool'
  content: readonly ContentBlock[]
  sourceKind?: string
  toolCallId?: string
  isError?: boolean
  /** DSH 注入的 skill-catalog 条目；只取 name/description，正文绝不随目录传输。 */
  skillEntries?: readonly SkillCatalogEntry[]
}

export interface ParsedToolCall {
  name: string
  arguments: string
}

export interface ParsedToolOutput {
  calls: ParsedToolCall[]
  /** JSON 之前的普通文本；工具调用协议要求通常为空。 */
  prefix: string
  /** 从原文里移除 JSON 后的剩余文本。 */
  rest: string
}

export interface PromptState {
  /** 已经让豆包看过的消息 id。 */
  sentIds: Set<string>
  /** 上次注入的 system/developer 文本指纹。 */
  systemFingerprint: string
  /** 上次注入的工具 schema 指纹。 */
  toolsFingerprint: string
  /** 上次注入的紧凑 skill manifest 指纹。 */
  skillFingerprint: string
  /** 上次绑定的豆包页面，页面切换后重新 bootstrap。 */
  pageKey: string
  /** 已经上传过的附件路径。 */
  uploadedPaths: Set<string>
  /** 已经 bootstrap 过。 */
  bootstrapped: boolean
}

const REAL_USER_SOURCE = 'user'

export function newPromptState(): PromptState {
  return {
    sentIds: new Set(),
    systemFingerprint: '',
    toolsFingerprint: '',
    skillFingerprint: '',
    pageKey: '',
    uploadedPaths: new Set(),
    bootstrapped: false,
  }
}

export function normalizeMessages(messages: GenerateOptions['messages']): NormalizedMessage[] {
  return messages.map((message, index) => {
    const id = 'id' in message && typeof message.id === 'string' ? message.id : `anon-${String(index)}`
    const source = 'source' in message ? message.source : undefined
    const sourceRecord = source !== undefined && typeof source === 'object'
      ? source as Record<string, unknown>
      : undefined
    const sourceKind = sourceRecord !== undefined && typeof sourceRecord['kind'] === 'string'
      ? sourceRecord['kind']
      : undefined
    const rawEntries = sourceKind === 'skill-catalog' && Array.isArray(sourceRecord?.['entries'])
      ? sourceRecord['entries']
      : []
    const skillEntries = rawEntries.flatMap((entry): SkillCatalogEntry[] => {
      if (entry === null || typeof entry !== 'object') return []
      const record = entry as Record<string, unknown>
      if (typeof record['name'] !== 'string' || typeof record['description'] !== 'string') return []
      return [{ name: record['name'], description: record['description'] }]
    })
    return {
      id,
      role: message.role,
      content: message.content,
      ...(sourceKind === undefined || sourceKind === '' ? {} : { sourceKind }),
      ...('toolCallId' in message && typeof message.toolCallId === 'string' ? { toolCallId: message.toolCallId } : {}),
      ...('isError' in message && message.isError === true ? { isError: true } : {}),
      ...(sourceKind === 'skill-catalog' ? { skillEntries } : {}),
    }
  })
}

export function isRealUser(message: NormalizedMessage): boolean {
  if (message.role !== 'user') return false
  return message.sourceKind === undefined || message.sourceKind === REAL_USER_SOURCE
}

export function textOf(content: readonly ContentBlock[]): string {
  return content
    .filter((block): block is Extract<ContentBlock, { type: 'text' }> => block.type === 'text')
    .map((block) => block.text)
    .join('\n')
    .trim()
}

export function imageBlocksOf(content: readonly ContentBlock[]): Array<Extract<ContentBlock, { type: 'image' }>> {
  return content.filter((block): block is Extract<ContentBlock, { type: 'image' }> => block.type === 'image')
}

export function toolCallsOf(content: readonly ContentBlock[]): Array<Extract<ContentBlock, { type: 'tool-call' }>> {
  return content.filter((block): block is Extract<ContentBlock, { type: 'tool-call' }> => block.type === 'tool-call')
}

export function systemText(messages: readonly NormalizedMessage[]): string {
  return messages
    .filter((message) => message.role === 'system' || message.role === 'developer')
    .map((message) => textOf(message.content))
    .filter((text) => text !== '')
    .join('\n\n')
}

export function latestRealUserText(messages: readonly NormalizedMessage[]): string {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index]
    if (message === undefined || !isRealUser(message)) continue
    const text = textOf(message.content)
    if (text !== '') return text
  }
  return ''
}

export function fingerprint(value: string): string {
  let hash = 5381
  for (let index = 0; index < value.length; index += 1) {
    hash = ((hash << 5) + hash) ^ value.charCodeAt(index)
  }
  return (hash >>> 0).toString(16)
}

export function toolsText(tools: readonly ToolSchema[] | undefined): string {
  if (tools === undefined || tools.length === 0) return ''
  return tools.map((tool) => {
    return `- ${tool.name}: ${tool.description}\n  parameters: ${JSON.stringify(tool.parameters)}`
  }).join('\n')
}

export function toolProtocol(tools: readonly ToolSchema[] | undefined): string {
  if (tools === undefined || tools.length === 0) return ''
  const hasSkillTool = tools.some((tool) => tool.name === 'skill')
  return [
    '## DSH 工具协议',
    '你可以使用下面这些 DSH 官方工具。需要工具时，只输出一个 JSON 对象（可以包在 ```json 代码块中），不要输出解释或前后缀：',
    '{"tool_calls":[{"name":"工具名","arguments":{...}}]}',
    'arguments 必须是 JSON 对象；一次调用多个工具就在 tool_calls 数组里放多个。',
    '收到“工具结果”后继续：需要更多工具就再输出 tool_calls，否则直接回答用户。',
    ...(hasSkillTool
      ? ['如果 [DSH_SKILLS] 中的技能匹配任务，先调用 skill 工具加载完整说明；不要把 manifest 当正文，也不要重复加载同一技能。']
      : []),
    '',
    toolsText(tools),
  ].join('\n')
}

/** 取最后一份 skill-catalog 的条目；DSH 的目录更新是整份替换，不能累加。 */
export function skillCatalogEntries(messages: readonly NormalizedMessage[]): SkillCatalogEntry[] {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index]
    if (message?.sourceKind === 'skill-catalog' && message.skillEntries !== undefined) {
      return [...message.skillEntries]
    }
  }
  return []
}

/**
 * 双端 skill 的最省 token 线路：
 * - 只发 `name|trigger`，不发 description/正文/hash；
 * - 正文由 DSH 的 skill 工具按需返回一次，之后走历史缓存；
 * - 目录变化时重发整份 manifest，避免增量拼接。
 */
export function skillManifestText(
  entries: readonly SkillCatalogEntry[],
  hints: Readonly<Record<string, string>> = {},
): string {
  if (entries.length === 0) return ''
  const lines = entries.map((entry) => {
    const fallback = entry.description.split(/[。；;，,\n]/u)[0] ?? ''
    const trigger = (hints[entry.name] ?? fallback)
      .replace(/\s+/gu, ' ')
      .replace(/\|/gu, '/')
      .trim()
      .slice(0, 16)
    return trigger === '' ? entry.name : `${entry.name}|${trigger}`
  })
  return ['[DSH_SKILLS v1]', ...lines, '[/DSH_SKILLS]'].join('\n')
}

/** 历史里的完整 skill 正文压成占位符；首次工具结果仍原样发送。 */
export function compactSkillContent(text: string): string {
  return text.replace(
    /<skill_content\s+name="([^"]+)"[^>]*>[\s\S]*?<\/skill_content>/gu,
    '<skill_content name="$1" cached="1"/>',
  )
}

function serializeBlock(block: ContentBlock): string {
  switch (block.type) {
    case 'text':
      return block.text
    case 'tool-call':
      return `[ASSISTANT_TOOL_CALL] ${block.name} ${block.arguments}`
    case 'image':
      return `[IMAGE_ATTACHMENT] ${block.attachment.name ?? String(block.attachment.attachmentId)}`
    case 'file':
      return `[FILE_ATTACHMENT] ${block.attachment.name}`
    case 'reasoning':
      return ''
    default:
      return ''
  }
}

export function serializeMessage(message: NormalizedMessage, compactSkills = false): string {
  const raw = message.content
    .map(serializeBlock)
    .filter((text) => text.trim() !== '')
    .join('\n')
  const body = compactSkills ? compactSkillContent(raw) : raw
  if (body === '') return ''
  switch (message.role) {
    case 'system':
    case 'developer':
      return `[SYSTEM]\n${body}`
    case 'user':
      return `[USER]\n${body}`
    case 'assistant':
      return `[ASSISTANT]\n${body}`
    case 'tool':
      return `[TOOL_RESULT call=${message.toolCallId ?? 'unknown'}${message.isError === true ? ' error=true' : ''}]\n${body}`
    default:
      return ''
  }
}

export function historyText(messages: readonly NormalizedMessage[]): string {
  return messages
    .filter((message) => message.role !== 'system' && message.role !== 'developer')
    .filter((message) => message.role !== 'user' || isRealUser(message))
    .map((message) => serializeMessage(message, true))
    .filter((text) => text !== '')
    .join('\n\n')
}

export function bootstrapPrompt(
  messages: readonly NormalizedMessage[],
  tools: readonly ToolSchema[] | undefined,
  skillHints: Readonly<Record<string, string>> = {},
): string {
  const system = systemText(messages)
  const history = historyText(messages)
  const latest = latestRealUserText(messages)
  const skillManifest = skillManifestText(skillCatalogEntries(messages), skillHints)
  return [
    '[DSH_NATIVE_CONTEXT]',
    '你正在通过 DSH 模型分支对话。下面是 DSH 原生 system prompt、工作区、工具清单和完整对话历史。',
    '',
    system === '' ? '## DSH system prompt\n(empty)' : `## DSH system prompt\n${system}`,
    '',
    toolProtocol(tools) === '' ? '## DSH 工具协议\n(本轮没有可用工具)' : toolProtocol(tools),
    ...(skillManifest === '' ? [] : ['', '## DSH 技能目录（只含 name|trigger，正文按需加载）', skillManifest]),
    '',
    '## DSH 对话历史',
    history === '' ? '(empty)' : history,
    '[/DSH_NATIVE_CONTEXT]',
    '',
    latest === ''
      ? '请确认你已读取以上 DSH 上下文。'
      : '以上是完整上下文。请只回答最后一条用户消息；不要复述上下文，不要解释这份注入说明。',
  ].join('\n')
}

export function deltaPrompt(
  messages: readonly NormalizedMessage[],
  fresh: readonly NormalizedMessage[],
  currentSystem: string,
  previousSystemFingerprint: string,
  tools: readonly ToolSchema[] | undefined,
  skillManifest = '',
  skillChanged = false,
): string {
  const parts: string[] = []
  if (fingerprint(currentSystem) !== previousSystemFingerprint) {
    parts.push('[DSH_CONTEXT_UPDATE]', currentSystem, '[/DSH_CONTEXT_UPDATE]', '')
  }
  if (skillChanged) {
    const manifest = skillManifest === '' ? '[DSH_SKILLS v1]\n[/DSH_SKILLS v1]' : skillManifest
    parts.push('[DSH_SKILLS_UPDATE]', manifest, '[/DSH_SKILLS_UPDATE]', '')
  }
  parts.push('[DSH_CONTINUATION]')
  for (const message of fresh) {
    const serialized = serializeMessage(message)
    if (serialized !== '') parts.push(serialized)
  }
  const protocol = toolProtocol(tools)
  if (protocol !== '') parts.push('', protocol)
  parts.push(
    '',
    '请根据上面的新增内容继续。需要工具时只输出 tool_calls JSON；否则直接回答最后一条用户消息，不要重复历史。',
  )
  return parts.join('\n')
}

export function compactionPrompt(messages: readonly NormalizedMessage[], tools: readonly ToolSchema[] | undefined): string {
  // options.messages 末尾已经由 DSH 压缩器附上 COMPACTION_INSTRUCTION；
  // 这里只需要把完整 system + 历史原样投影给豆包。
  return bootstrapPrompt(messages, tools).replace(
    '请只回答最后一条用户消息；不要复述上下文，不要解释这份注入说明。',
    '请按最后一条用户消息的要求输出压缩摘要。',
  )
}

/** 从 DSH 的 file handle 文本里提取可上传的绝对路径。 */
export function extractFilePaths(text: string): string[] {
  const paths = new Set<string>()
  const patterns = [
    /saved at "([^"]+)"/g,
    /verbatim read-only copy saved at "([^"]+)"/g,
    /path:\s*"([^"]+)"/g,
    /"([A-Za-z]:\\[^"]+|\/[^"]+)"/g,
  ]
  for (const pattern of patterns) {
    let match: RegExpExecArray | null
    while ((match = pattern.exec(text)) !== null) {
      const value = match[1]?.trim()
      if (value !== undefined && value !== '') paths.add(value)
    }
  }
  return [...paths]
}

function tryParseJson(value: string): unknown {
  try {
    return JSON.parse(value)
  } catch {
    return undefined
  }
}

function collectCalls(value: unknown, allowed: ReadonlySet<string>): ParsedToolCall[] {
  if (Array.isArray(value)) {
    return value.flatMap((item) => collectCalls(item, allowed))
  }
  if (value === null || typeof value !== 'object') return []
  const record = value as Record<string, unknown>
  if (Array.isArray(record['tool_calls'])) {
    return record['tool_calls'].flatMap((item) => collectCalls(item, allowed))
  }
  const nested = record['tool_call']
  if (nested !== undefined && typeof nested === 'object') {
    return collectCalls(nested, allowed)
  }
  const name = typeof record['name'] === 'string'
    ? record['name']
    : typeof record['tool'] === 'string'
      ? record['tool']
      : undefined
  if (name === undefined || !allowed.has(name)) return []
  const rawArguments = record['arguments'] ?? record['args'] ?? {}
  let argumentsText: string
  if (typeof rawArguments === 'string') {
    const parsed = tryParseJson(rawArguments)
    if (parsed === undefined) return []
    argumentsText = JSON.stringify(parsed)
  } else if (rawArguments !== null && typeof rawArguments === 'object') {
    argumentsText = JSON.stringify(rawArguments)
  } else {
    return []
  }
  return [{ name, arguments: argumentsText }]
}

function parseCandidate(candidate: string, allowed: ReadonlySet<string>): ParsedToolCall[] {
  const value = tryParseJson(candidate.trim())
  return value === undefined ? [] : collectCalls(value, allowed)
}

/** 解析豆包回复里的 tool_calls；只接受本轮真实存在的工具名。 */
export function parseToolOutput(text: string, tools: readonly ToolSchema[] | undefined): ParsedToolOutput | null {
  const allowed = new Set((tools ?? []).map((tool) => tool.name))
  if (allowed.size === 0) return null

  const fences = [...text.matchAll(/```(?:json)?\s*([\s\S]*?)```/gi)]
  for (const fence of fences) {
    const raw = fence[1] ?? ''
    const calls = parseCandidate(raw, allowed)
    if (calls.length > 0) {
      const start = fence.index ?? 0
      return {
        calls,
        prefix: text.slice(0, start).trim(),
        rest: text.slice(start + fence[0].length).trim(),
      }
    }
  }

  const tags = [...text.matchAll(/<tool_calls?>([\s\S]*?)<\/tool_calls?>/gi)]
  for (const tag of tags) {
    const raw = tag[1] ?? ''
    const calls = parseCandidate(raw, allowed)
    if (calls.length > 0) {
      const start = tag.index ?? 0
      return {
        calls,
        prefix: text.slice(0, start).trim(),
        rest: text.slice(start + tag[0].length).trim(),
      }
    }
  }

  const trimmed = text.trim()
  const whole = parseCandidate(trimmed, allowed)
  if (whole.length > 0) return { calls: whole, prefix: '', rest: '' }

  // 兜底：从第一个 { 到最后一个 }，只接受能完整解析出工具名的对象。
  const start = trimmed.indexOf('{')
  const end = trimmed.lastIndexOf('}')
  if (start >= 0 && end > start) {
    const raw = trimmed.slice(start, end + 1)
    const calls = parseCandidate(raw, allowed)
    if (calls.length > 0) {
      return { calls, prefix: trimmed.slice(0, start).trim(), rest: trimmed.slice(end + 1).trim() }
    }
  }
  return null
}

export function looksLikeToolStart(text: string): boolean {
  const trimmed = text.trimStart()
  return trimmed.startsWith('{') || trimmed.startsWith('[') || trimmed.startsWith('`') || trimmed.startsWith('<')
}

/** 把一条消息里的图片和文件句柄收集成上传候选。 */
export function attachmentPaths(
  message: NormalizedMessage,
  resolveImagePath: ((ref: Extract<ContentBlock, { type: 'image' }>['attachment']) => string | undefined) | undefined,
): { images: Array<Extract<ContentBlock, { type: 'image' }>>; paths: string[]; notes: string[] } {
  const images = imageBlocksOf(message.content)
  const paths: string[] = []
  const notes: string[] = []
  for (const image of images) {
    const name = image.attachment.name ?? String(image.attachment.attachmentId)
    const path = resolveImagePath?.(image.attachment)
    if (path !== undefined && path !== '') {
      paths.push(path)
      notes.push(`[图片 ${name}: ${path}]`)
    } else {
      notes.push(`[图片 ${name}: DSH 已收到附件，但当前环境没有可上传路径]`)
    }
  }
  const text = textOf(message.content)
  for (const path of extractFilePaths(text)) {
    paths.push(path)
    notes.push(`[文件: ${path}]`)
  }
  return { images, paths, notes }
}

/** 判断一条消息是否需要作为“新输入”发给豆包。 */
export function isFreshInput(message: NormalizedMessage): boolean {
  return message.role === 'tool' || (message.role === 'user' && isRealUser(message))
}

export type { RequestMessage }
