/**
 * 插件配置：CDP 端口、轮询节奏与可覆盖的 DOM 选择器。
 *
 * 默认选择器来自豆包网页版/客户端当前版本（Tiptap ProseMirror 输入框、
 * `[data-testid="message_text_content"]` 消息正文）。豆包改版时可在这里
 * 覆盖，不需要改代码。
 */

import z from '@deepseek-ai/schemastery'

export interface SelectorConfig {
  /** 消息正文节点选择器；留空使用内置的 message_text_content 探测。 */
  message: string
  /** 用户消息容器选择器；留空用角色/几何启发式判断。 */
  userMessage: string
  /** 输入框选择器；留空按 Tiptap / textarea 顺序探测。 */
  input: string
  /** 发送按钮选择器；留空按 #flow-end-msg-send 等候选探测。 */
  send: string
}

export interface Config {
  /** 总开关。 */
  enabled: boolean
  /** 豆包客户端/浏览器打开的 CDP 调试端口。 */
  cdpPort: number
  /** 可选：显式指定 Doubao.exe / DoubaoWork.exe 的完整路径；留空自动探测。 */
  doubaoExe: string
  /** 启动时自动尝试连接；关闭后需显式调用 doubao_attach。 */
  autoAttach: boolean
  /** 页面快照轮询间隔（毫秒）。 */
  pollMs: number
  /** 内存中保留的最大消息条数。 */
  maxMessages: number
  /** doubao_send 等待回复的默认超时（毫秒）。 */
  waitTimeoutMs: number
  /** DOM 选择器覆盖。 */
  selectors: SelectorConfig
  /** 全局桌面权限；workspace 的 .dsh/doubao-bridge.json 可覆盖。 */
  desktopMode: 'all' | 'cloud-only'
  /** 输出诊断日志。 */
  debug: boolean
}

export const Config: z<Config> = z.object({
  enabled: z.boolean().default(true).description('总开关：关闭后不注册模型分支与工具'),
  cdpPort: z.number().default(9333).min(1024).max(65535).description('豆包客户端的 Chrome DevTools 调试端口'),
  doubaoExe: z.string().default('').description('豆包客户端可执行文件完整路径，留空自动探测（运行进程/注册表/常见目录）'),
  autoAttach: z.boolean().default(true).description('插件启动时自动尝试连接豆包页面'),
  pollMs: z.number().default(1000).min(200).max(10000).description('页面快照轮询间隔（毫秒）'),
  maxMessages: z.number().default(200).min(20).max(2000).description('内存中保留的最大消息条数'),
  waitTimeoutMs: z.number().default(120000).min(5000).max(600000).description('doubao_send 等待回复的默认超时（毫秒）'),
  selectors: z.object({
    message: z.string().default('').description('消息正文节点选择器，留空自动探测'),
    userMessage: z.string().default('').description('用户消息容器选择器，留空按角色/位置判断'),
    input: z.string().default('').description('输入框选择器，留空自动探测'),
    send: z.string().default('').description('发送按钮选择器，留空自动探测'),
  }).default({ message: '', userMessage: '', input: '', send: '' }),
  desktopMode: z.union([z.const('all'), z.const('cloud-only')]).default('all')
    .description('全局桌面权限：all=本机桌面+云电脑，cloud-only=只允许云电脑'),
  debug: z.boolean().default(false).description('输出连接与解析诊断日志'),
})
