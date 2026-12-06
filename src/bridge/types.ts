/** 消息角色。 */
export type MessageRole = 'user' | 'assistant'

/** 页面里的一条消息。 */
export interface DoubaoMessage {
  id: string
  role: MessageRole
  text: string
}

/** 一次页面快照。 */
export interface DoubaoSnapshot {
  ok: boolean
  url: string
  title: string
  messages: DoubaoMessage[]
  streaming: boolean
  inputReady: boolean
  sendReady: boolean
  revision: number
  error?: string
}

/** 桥接状态，供工具、HTTP 与面板共用。 */
export interface BridgeStatus {
  connected: boolean
  port: number
  pageUrl: string
  pageTitle: string
  rev: number
  updatedAt: number
  streaming: boolean
  inputReady: boolean
  sendReady: boolean
  messages: DoubaoMessage[]
  lastError: string
  attachedAt: number
}

/** doubao_probe 的返回。 */
export interface ProbeResult {
  ok: boolean
  url?: string
  title?: string
  input?: Record<string, unknown> | null
  send?: Record<string, unknown> | null
  counts?: Record<string, number>
  testIds?: string[]
  samples?: Array<Record<string, unknown>>
  error?: string
}

/** doubao_send 的返回。 */
export interface SendResult {
  ok: boolean
  sent: boolean
  reply: string
  waitedMs: number
  via?: string
  error?: string
}

/** 豆包工作的运行环境状态。 */
export interface CloudStatus {
  ok: boolean
  mode: 'local' | 'cloud' | 'unknown'
  runtimeText?: string
  inputReady: boolean
  sendReady: boolean
  url: string
  title: string
  body: string
  changed?: boolean
  error?: string
}
