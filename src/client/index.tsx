/**
 * 浏览器半边：只做一件事——把豆包桥入口挂到输入框 dock 上。
 */

import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-slots'
import { DoubaoBridgeDock } from './Panel.js'

export const inject = ['slots']

export function apply(ctx: Context): void {
  ctx.slots.inject('conversation.composer.dock', () => ctx.slots.register({
    name: 'conversation.composer.dock',
    id: 'doubao-bridge',
    order: 16,
  }, DoubaoBridgeDock))
}
