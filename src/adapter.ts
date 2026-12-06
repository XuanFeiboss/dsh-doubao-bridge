/**
 * DSH 模型分支：把本机豆包当成一个普通 provider 注册进 `ctx.llm`。
 *
 * 模型选择器（含 dsh-composer-model-controls）读的是同一份 model catalog，
 * 因此这里不需要任何自定义客户端 UI：`providerInfo` + `listModels` 就足够
 * 让「豆包 / 本机豆包」出现在模型分支里。
 *
 * 豆包网页本身没有 function calling，这一支只做文本对话；工具调用请切回
 * 原生模型。每一轮只把 DSH 的最后一条用户文本发到豆包当前会话，回复按
 * 页面快照增量转成 text-delta。
 */

import {
  LlmAdapter,
  LlmError,
  type ContentBlock,
  type GenerateOptions,
  type LlmModelInfo,
  type LlmResolvedModelInfo,
  type StreamChunk,
} from '@deepseek-ai/dsh-llm'
import type { DoubaoBridge } from './bridge/manager.js'

const PROVIDER = 'doubao'
const MODEL = 'doubao-web'

const sleep = async (ms: number): Promise<void> => await new Promise((resolve) => setTimeout(resolve, ms))

function latestUserText(messages: GenerateOptions['messages'], onlyRealUser = true): string {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index]
    if (message === undefined || message.role !== 'user') continue
    // DSH 会把时间/工作区等上下文以 user 角色注入；只取真正由用户发出的那一条。
    const source = 'source' in message ? message.source : undefined
    if (onlyRealUser && source !== undefined && source.kind !== 'user') continue
    const text = message.content
      .filter((block): block is Extract<ContentBlock, { type: 'text' }> => block.type === 'text')
      .map((block) => block.text)
      .join('\n')
      .trim()
    if (text !== '') return text
  }
  return ''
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
  const title = titleFromPrompt(latestUserText(options.messages, false))
  yield { type: 'block-start', index: 0, blockType: 'text' }
  yield { type: 'text-delta', index: 0, text: title }
  yield { type: 'block-end', index: 0, block: { type: 'text', text: title } }
  yield { type: 'usage', usage: { inputTokens: 1, outputTokens: estimateTokens(title) } }
  yield { type: 'finish', reason: { kind: 'stop' } }
}

export class DoubaoAdapter extends LlmAdapter {
  constructor(private readonly bridge: DoubaoBridge) {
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
      description: 'CDP 桥接当前豆包会话；纯文本对话，不支持工具调用',
      inputModalities: ['text'],
      badge: { text: '本机', tone: 'info' },
    }]
  }

  override async resolveModel(provider: string, model: string): Promise<LlmResolvedModelInfo> {
    return {
      provider,
      id: model,
      name: model === MODEL ? '本机豆包' : model,
      description: 'CDP 桥接当前豆包会话；纯文本对话，不支持工具调用',
      inputModalities: ['text'],
      context: { contextWindow: 32000 },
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
    if (options.purpose !== undefined) {
      throw new LlmError(`豆包模型分支不支持 ${options.purpose} 辅助请求；请切回原生模型`, 'MODEL_UNSUPPORTED')
    }

    const text = latestUserText(options.messages)
    if (text === '') {
      throw new LlmError('豆包分支需要至少一条文本用户消息', 'INVALID_REQUEST')
    }

    const status = this.bridge.connected ? this.bridge.status : await this.bridge.attach()
    if (!status.connected) {
      throw new LlmError(`豆包未连接：${status.lastError === '' ? '请先用调试端口启动豆包' : status.lastError}`, 'SERVER')
    }

    let emitted = ''
    let final = ''
    let failure: unknown
    let done = false
    const pending: string[] = []

    const sending = this.bridge.send(text, {
      wait: true,
      onUpdate: (reply) => { pending.push(reply) },
    }).then((result) => {
      final = result.reply
      if (!result.ok && result.reply === '') {
        failure = new LlmError((result.error ?? '') === '' ? '豆包没有返回内容' : result.error!, 'SERVER')
      }
    }).catch((error: unknown) => {
      failure = error
    }).finally(() => {
      done = true
    })

    yield { type: 'block-start', index: 0, blockType: 'text' }

    while (!done || pending.length > 0) {
      if (options.signal?.aborted === true) {
        failure = new LlmError('豆包请求已取消', 'ABORTED')
        break
      }
      if (pending.length === 0) {
        await sleep(100)
        continue
      }
      const reply = pending.shift()!
      if (reply.length > emitted.length) {
        const delta = reply.slice(emitted.length)
        emitted = reply
        yield { type: 'text-delta', index: 0, text: delta }
      }
    }

    if (failure === undefined) await sending
    if (options.signal?.aborted === true) {
      throw new LlmError('豆包请求已取消', 'ABORTED')
    }
    if (failure !== undefined) throw failure
    if (final.length > emitted.length) {
      yield { type: 'text-delta', index: 0, text: final.slice(emitted.length) }
      emitted = final
    }
    if (emitted === '') {
      throw new LlmError('豆包没有返回内容', 'EMPTY_RESPONSE')
    }

    yield { type: 'block-end', index: 0, block: { type: 'text', text: emitted } }
    yield { type: 'usage', usage: { inputTokens: estimateTokens(text), outputTokens: estimateTokens(emitted) } }
    yield { type: 'finish', reason: { kind: 'stop' } }
  }
}
