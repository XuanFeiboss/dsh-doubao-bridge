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
  /** 豆包当前页面上识别到的模型/工作区/运行环境（可能为空字符串）。 */
  model: string
  workspace: string
  runtime: string
  workspaceKind: WorkspaceKind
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

/** 运行环境：本地电脑 / 云电脑 / 未识别。 */
export type WorkspaceKind = 'local' | 'cloud' | 'unknown'

/** 页面上一个可交互控件的摘要。 */
export interface UiTrigger {
  text: string
  aria?: string
  testid?: string
  tag?: string
}

/** 一个开关/模式按钮（如“深度思考”“联网搜索”）。 */
export interface UiMode {
  text: string
  pressed?: string | null
  checked?: string | null
  disabled?: boolean
}

/** 页面上一个可见的按钮/菜单项/选项。 */
export interface UiControl {
  text: string
  aria?: string
  role?: string
  tag?: string
  testid?: string
  selected?: string | null
  checked?: string | null
  pressed?: string | null
  disabled?: boolean
}

/** 当前 UI 状态：模型、工作区、运行环境与可见控件。 */
export interface UiState {
  ok: boolean
  url?: string
  title?: string
  model: string
  workspace: string
  runtime: string
  workspaceKind: WorkspaceKind
  modes: UiMode[]
  triggers?: Record<string, UiTrigger | null>
  controls?: UiControl[]
  error?: string
}

/** 展开某个下拉菜单后看到的选项。 */
export interface UiOption {
  text: string
  aria?: string
  selected?: boolean
  disabled?: boolean
  testid?: string
}

export interface OpenOptionsResult {
  ok: boolean
  target: string
  triggerText?: string
  options: UiOption[]
  toggled?: boolean
  pressed?: string | null
  checked?: string | null
  error?: string
}

export interface ChooseOptionResult {
  ok: boolean
  target: string
  chosen?: string
  changed?: boolean
  triggerText?: string
  before?: { model?: string; workspace?: string; runtime?: string; workspaceKind?: string }
  after?: { model?: string; workspace?: string; runtime?: string; workspaceKind?: string }
  options?: string[]
  error?: string
}

export interface ClickControlResult {
  ok: boolean
  clicked?: boolean
  text?: string
  toggled?: boolean
  pressed?: string | null
  checked?: string | null
  before?: string
  after?: string
  error?: string
}

export interface NewChatResult {
  ok: boolean
  clicked?: boolean
  text?: string
  url?: string
  error?: string
}