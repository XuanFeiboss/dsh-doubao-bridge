/**
 * DSH 模型分支：把本机豆包注册成一个普通 provider。
 *
 * 豆包网页本身没有 function calling，也没有 system 角色。适配器在这里做三件事：
 *   1. 把 DSH 原生 system prompt（含 working-directory/workspace）、完整历史、
 *      工具 schema 和附件句柄投影成豆包可读的文本；
 *   2. 把豆包的文本回复按 DSH 官方流协议转回 text / tool-call 分片；
 *   3. 对 session-title 本地生成，对 compaction 直接把压缩 prompt 注入豆包会话。
 *
 * 工具执行仍由 DSH 的 tool 流水线完成，豆包侧只是“文本协议模拟 function calling”。
 */

import { randomUUID } from 'node:crypto'
import { brandString } from '@deepseek-ai/dsh-brand'
import {
  LlmAdapter,
  LlmError,
  type ContentBlock,
  type GenerateOptions,
  type LlmModelInfo,
  type LlmResolvedModelInfo,
  type StreamChunk,
  type ToolCallId,
  type ToolSchema,
} from '@deepseek-ai/dsh-llm'
import type { DoubaoBridge } from './bridge/manager.js'
import {
  attachmentPaths,
  bootstrapPrompt,
  compactionPrompt,
  deltaPrompt,
  fingerprint,
  isFreshInput,
  isRealUser,
  latestRealUserText,
  looksLikeToolStart,
  newPromptState,
  normalizeMessages,
  parseToolOutput,
  skillCatalogEntries,
  skillManifestText,
  systemText,
  toolProtocol,
  type NormalizedMessage,
  type ParsedToolOutput,
  type PromptState,
} from './prompt.js'
import type { SendResult } from './bridge/types.js'

const PROVIDER = 'doubao'
const MODEL = 'doubao-web'

export interface DoubaoAdapterOptions {
  /** 把 DSH 的 image attachment 解析成豆包机器可读的绝对路径。 */
  resolveImagePath?: (ref: Extract<ContentBlock, { type: 'image' }>['attachment']) => string | undefined
  /** 诊断日志。 */
  log?: (message: string) => void
  /** 技能名 → 超短触发词，用于最省 token 的 skill manifest。 */
  skillHints?: Readonly<Record<string, string>>
}

function estimateTokens(text: string): number {
  return Math.max(1, Math.ceil(text.length / 2))
}

/** 辅助请求（会话标题）在本地生成，绝不发到豆包，避免污染用户正在聊的会话。 */
function titleFromPrompt(prompt: string): string {
  const json = prompt.match(/\[[\s\S]*\]/)
  if (json !== null) {
    try {
      const parsed = JSON.parse(json[0]) as Array<{ text?: unknown }>
      const first = parsed.find((item) => typeof item.text === 'string')
      if (first !== undefined && typeof first.text === 'string' && first.text.trim() !== '') {
        return first.text.trim().replace(/\s+/g, ' ').slice(0, 24)
      }
    } catch { /* fall through */ }
  }
  const compact = prompt.replace(/\s+/g, ' ').trim()
  return compact === '' ? '豆包对话' : compact.slice(-24)
}

async function *titleStream(options: GenerateOptions): AsyncIterable<StreamChunk> {
  const title = titleFromPrompt(latestRealUserText(normalizeMessages(options.messages)))
  yield { type: 'block-start', index: 0, blockType: 'text' }
  yield { type: 'text-delta', index: 0, text: title }
  yield { type: 'block-end', index: 0, block: { type: 'text', text: title } }
  yield { type: 'usage', usage: { inputTokens: 1, outputTokens: estimateTokens(title) } }
  yield { type: 'finish', reason: { kind: 'stop' } }
}

export class DoubaoAdapter extends LlmAdapter {
  private readonly states = new Map<string, PromptState>()

  constructor(
    private readonly bridge: DoubaoBridge,
    private readonly options: DoubaoAdapterOptions = {},
  ) {
    super()
  }

  override providerInfo(provider: string): { id: string; name: string } {
    return { id: provider, name: '豆包' }
  }

  override async listModels(provider: string): Promise<readonly LlmModelInfo[]> {
    return [{
      provider,
      id: MODEL,
      name: '本机豆包',
      description: 'CDP 桥接当前豆包会话；支持 DSH 工具调用、附件、workspace 与历史注入',
      inputModalities: ['text', 'image'],
      badge: { text: '本机', tone: 'info' },
    }]
  }

  override async resolveModel(provider: string, model: string): Promise<LlmResolvedModelInfo> {
    return {
      provider,
      id: model,
      name: model === MODEL ? '本机豆包' : model,
      description: 'CDP 桥接当前豆包会话；支持 DSH 工具调用、附件、workspace 与历史注入',
      inputModalities: ['text', 'image'],
      context: { contextWindow: 64000 },
      defaultMaxTokens: 8192,
      // DSH 可能把变化后的 system prompt 追加到历史里；适配器会把所有
      // system/developer 文本按顺序注入，因此声明 in-history 是安全的。
      systemPromptUpdate: 'in-history',
    }
  }

  override async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    if (options.provider !== PROVIDER) {
      throw new LlmError(`豆包适配器只接受 provider=${PROVIDER}`, 'INVALID_REQUEST')
    }

    if (options.purpose === 'session-title') {
      yield *titleStream(options)
      return
    }

    if (options.purpose === 'auto-review') {
      throw new LlmError('豆包分支不代理 auto-review 安全审查；请使用原生模型或关闭 Auto 审查', 'MODEL_UNSUPPORTED')
    }

    if (options.purpose !== undefined && options.purpose !== 'compaction') {
      throw new LlmError(`豆包模型分支不支持 ${options.purpose} 辅助请求；请切回原生模型`, 'MODEL_UNSUPPORTED')
    }

    const status = this.bridge.connected ? this.bridge.status : await this.bridge.attach()
    if (!status.connected) {
      throw new LlmError(
        `豆包未连接：${status.lastError === '' ? '请先用调试端口启动豆包' : status.lastError}`,
        'SERVER',
      )
    }

    const messages = normalizeMessages(options.messages)
    const sessionKey = options.sessionId === undefined ? 'default' : String(options.sessionId)
    const pageKey = `${this.bridge.status.pageUrl}|${String(this.bridge.status.attachedAt)}`
    let state = this.states.get(sessionKey)
    if (state === undefined || state.pageKey !== pageKey) {
      state = newPromptState()
      state.pageKey = pageKey
      this.states.set(sessionKey, state)
    }

    if (options.purpose === 'compaction') {
      yield *this.streamCompaction(messages, options, state)
      return
    }

    yield *this.streamConversation(messages, options, state)
  }

  private async *streamCompaction(
    messages: readonly NormalizedMessage[],
    options: GenerateOptions,
    state: PromptState,
  ): AsyncIterable<StreamChunk> {
    const prompt = compactionPrompt(messages, options.tools)
    const reply = await this.sendWire(prompt, [], state, options, 'compaction')
    if (reply === '') throw new LlmError('豆包没有返回压缩摘要', 'EMPTY_RESPONSE')
    // 压缩结果已经作为新上下文写回 DSH；下一轮重新 bootstrap 一份压缩后的历史，
    // 避免把旧的历史继续当成“已发送”增量。
    state.bootstrapped = false
    state.sentIds.clear()
    state.systemFingerprint = ''
    state.toolsFingerprint = ''
    yield { type: 'block-start', index: 0, blockType: 'text' }
    yield { type: 'text-delta', index: 0, text: reply }
    yield { type: 'block-end', index: 0, block: { type: 'text', text: reply } }
    yield { type: 'usage', usage: { inputTokens: estimateTokens(prompt), outputTokens: estimateTokens(reply) } }
    yield { type: 'finish', reason: { kind: 'stop' } }
  }

  private async *streamConversation(
    messages: readonly NormalizedMessage[],
    options: GenerateOptions,
    state: PromptState,
  ): AsyncIterable<StreamChunk> {
    const tools = options.tools ?? []
    const system = systemText(messages)
    const skillManifest = skillManifestText(skillCatalogEntries(messages), this.options.skillHints)
    const skillFingerprint = fingerprint(skillManifest)
    const bootstrap = !state.bootstrapped
    const skillChanged = !bootstrap && state.skillFingerprint !== skillFingerprint
    const fresh = bootstrap
      ? messages
      : messages.filter((message) => !state.sentIds.has(message.id) && isFreshInput(message))
    const lastUser = [...messages].reverse().find((message) => isRealUser(message) && message.content.length > 0)

    let prompt: string
    if (bootstrap) {
      prompt = bootstrapPrompt(messages, tools, this.options.skillHints)
    } else if (fresh.length > 0) {
      prompt = deltaPrompt(messages, fresh, system, state.systemFingerprint, tools, skillManifest, skillChanged)
    } else {
      // 只有 assistant 增量（例如从旧会话恢复）时，不再把历史重复发一遍；
      // 用一条极短的继续指令让豆包接着当前页面上下文回答。
      prompt = [
        '[DSH_CONTINUATION]',
        '没有新的用户文本或工具结果。请根据当前对话上下文继续；如果不需要继续，直接说明。',
        toolProtocol(tools),
      ].filter((part) => part !== '').join('\n')
    }

    const attachmentMessages = bootstrap
      ? (lastUser === undefined ? [] : [lastUser])
      : fresh.filter((message) => message.role === 'user')
    const wire = await this.prepareWire(prompt, attachmentMessages, state, 'conversation')

    const run = this.startSend(wire, options)
    let mode: 'unknown' | 'text' | 'tool' = 'unknown'
    let emitted = ''
    let textStarted = false

    while (!run.done() || run.queue.length > 0) {
      if (options.signal?.aborted) throw new LlmError('请求已取消', 'ABORTED')
      if (run.queue.length === 0) {
        await new Promise((resolve) => setTimeout(resolve, 80))
        continue
      }
      const snapshot = run.queue.shift()
      if (snapshot === undefined || snapshot.length <= emitted.length) continue
      if (mode === 'unknown') {
        // 工具协议要求“只输出 JSON”。以 JSON/代码块/XML 开头时先整段缓冲，
        // 避免把 tool_calls 当成普通文本流出去；否则照常流式输出。
        mode = tools.length > 0 && looksLikeToolStart(snapshot) ? 'tool' : 'text'
      }
      if (mode === 'text') {
        if (!textStarted) {
          yield { type: 'block-start', index: 0, blockType: 'text' }
          textStarted = true
        }
        const delta = snapshot.slice(emitted.length)
        emitted = snapshot
        if (delta !== '') yield { type: 'text-delta', index: 0, text: delta }
      } else {
        emitted = snapshot
      }
    }

    const result = await run.final
    if (!result.ok && result.reply === '') {
      throw new LlmError((result.error ?? '') === '' ? '豆包没有返回内容' : result.error!, 'SERVER')
    }
    const reply = result.reply
    if (reply === '') throw new LlmError('豆包没有返回内容', 'EMPTY_RESPONSE')

    if (mode !== 'tool') {
      if (!textStarted) {
        // 没有收到任何增量但最终有文本（页面快照极端情况下会这样）。
        yield { type: 'block-start', index: 0, blockType: 'text' }
        textStarted = true
      }
      if (reply.length > emitted.length && reply.startsWith(emitted)) {
        yield { type: 'text-delta', index: 0, text: reply.slice(emitted.length) }
      } else if (reply !== emitted) {
        // 豆包可能在后半段重新渲染 Markdown/代码块，导致最终 DOM 文本不是
        // 之前流式前缀的严格延伸。此时不再追加重复片段，block-end 携带的
        // 完整 reply 才是这一块的权威内容。
        this.options.log?.(
          `[doubao-adapter] final reply diverged from streamed prefix (${String(emitted.length)} -> ${String(reply.length)} chars)`,
        )
      }
      yield { type: 'block-end', index: 0, block: { type: 'text', text: reply } }
    }

    if (bootstrap) {
      for (const message of messages) state.sentIds.add(message.id)
      state.bootstrapped = true
    } else {
      for (const message of messages) {
        if (!state.sentIds.has(message.id) && !isFreshInput(message)) state.sentIds.add(message.id)
      }
      for (const message of fresh) state.sentIds.add(message.id)
    }
    state.systemFingerprint = fingerprint(system)
    state.toolsFingerprint = fingerprint(tools.map((tool) => `${tool.name}:${tool.description}`).join('\n'))
    state.skillFingerprint = skillFingerprint

    const parsed = parseToolOutput(reply, tools)
    if (parsed !== null && parsed.calls.length > 0) {
      yield *this.emitToolCalls(parsed, reply, wire, mode === 'text')
      return
    }
    if (mode === 'tool') {
      // 开头像 JSON 但最终不是合法 tool_calls：按普通文本补发。
      yield { type: 'block-start', index: 0, blockType: 'text' }
      yield { type: 'text-delta', index: 0, text: reply }
      yield { type: 'block-end', index: 0, block: { type: 'text', text: reply } }
    }
    yield { type: 'usage', usage: { inputTokens: estimateTokens(wire), outputTokens: estimateTokens(reply) } }
    yield { type: 'finish', reason: { kind: 'stop' } }
  }

  private async prepareWire(
    prompt: string,
    attachmentMessages: readonly NormalizedMessage[],
    state: PromptState,
    kind: string,
  ): Promise<string> {
    const notes: string[] = []
    const paths: string[] = []
    for (const message of attachmentMessages) {
      const collected = attachmentPaths(message, this.options.resolveImagePath)
      paths.push(...collected.paths)
      notes.push(...collected.notes)
    }

    const uniquePaths = [...new Set(paths)].filter((path) => !state.uploadedPaths.has(path)).slice(0, 8)
    if (uniquePaths.length > 0) {
      const uploaded = await this.bridge.uploadFiles(uniquePaths)
      if (uploaded.ok) {
        for (const path of uniquePaths) state.uploadedPaths.add(path)
      } else {
        notes.push(`[附件上传失败：${uploaded.error ?? '未知错误'}]`)
      }
    }

    const wire = notes.length === 0
      ? prompt
      : `${prompt}\n\n[DSH_ATTACHMENTS]\n${notes.join('\n')}`
    this.options.log?.(`[doubao-adapter] ${kind} prompt ${String(wire.length)} chars, ${String(uniquePaths.length)} attachments`)
    return wire
  }

  private startSend(wire: string, options: GenerateOptions): {
    queue: string[]
    final: Promise<SendResult>
    done: () => boolean
  } {
    const queue: string[] = []
    let done = false
    const final = this.bridge.send(wire, {
      wait: true,
      onUpdate: (reply) => { queue.push(reply) },
      ...(options.signal === undefined ? {} : { signal: options.signal }),
    }).finally(() => { done = true })
    return { queue, final, done: () => done }
  }

  private async sendWire(
    prompt: string,
    attachmentMessages: readonly NormalizedMessage[],
    state: PromptState,
    options: GenerateOptions,
    kind: string,
  ): Promise<string> {
    const wire = await this.prepareWire(prompt, attachmentMessages, state, kind)
    const result = await this.startSend(wire, options).final
    if (!result.ok && result.reply === '') {
      throw new LlmError((result.error ?? '') === '' ? '豆包没有返回内容' : result.error!, 'SERVER')
    }
    if (result.reply === '') throw new LlmError('豆包没有返回内容', 'EMPTY_RESPONSE')
    return result.reply
  }

  private async *emitToolCalls(
    parsed: ParsedToolOutput,
    reply: string,
    prompt: string,
    textAlreadyEmitted: boolean,
  ): AsyncIterable<StreamChunk> {
    let index = textAlreadyEmitted ? 1 : 0
    if (!textAlreadyEmitted && parsed.prefix !== '') {
      yield { type: 'block-start', index, blockType: 'text' }
      yield { type: 'text-delta', index, text: parsed.prefix }
      yield { type: 'block-end', index, block: { type: 'text', text: parsed.prefix } }
      index += 1
    }
    for (const call of parsed.calls) {
      const id = brandString<ToolCallId>(`doubao-${randomUUID()}`)
      yield { type: 'block-start', index, blockType: 'tool-call' }
      yield { type: 'tool-call-delta', index, id, name: call.name, argumentsDelta: call.arguments }
      yield {
        type: 'block-end',
        index,
        block: { type: 'tool-call', id, name: call.name, arguments: call.arguments },
      }
      index += 1
    }
    yield {
      type: 'usage',
      usage: { inputTokens: estimateTokens(prompt), outputTokens: estimateTokens(reply) },
    }
    yield { type: 'finish', reason: { kind: 'tool-calls' } }
  }
}
