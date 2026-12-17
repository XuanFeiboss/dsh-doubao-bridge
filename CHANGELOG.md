# Changelog

## 0.7.0 — 2026-12-17

一键启动豆包 + 豆包界面操作 + 无头豆包。

- 一键启动：`launchDoubao` / `doubao_launch` 自动探测 Doubao.exe（运行进程、注册表 `HKCU\Software\Doubao`、常见目录），关闭未开调试端口的旧进程后用 `--remote-debugging-port` 重启，等待 CDP 就绪并自动连接；配置新增 `doubaoExe`
- 界面操作：注入脚本 v4，新增 `uiState` / `openOptions` / `chooseOption` / `clickControl` / `closeMenus` / `newChat`；`BridgeStatus` 增加 `model` / `workspace` / `runtime` / `workspaceKind`
- 新工具：`doubao_launch`、`doubao_ui`、`doubao_model`、`doubao_workspace`、`doubao_new_chat`、`doubao_headless`
- 无头豆包：`assets/headless-doubao.html` + `src/headless.ts`，用本机 Chromium/Chrome/Edge 无头模式跑本地模拟豆包页面，走同一套 CDP 桥接与 UI 协议，可当豆包使用
- 修复菜单选项收集：只把点击前已可见的选项算作旧选项，兼容菜单常驻 DOM 的页面
- 选项匹配支持按行精确匹配（如“旗舰模型\n豆包 2.0 Pro”里的“豆包 2.0 Pro”）
- 新增 `test/headless.mjs` 端到端测试；`files` 加入 `assets`
- 版本 0.6.1 → 0.7.0

## 0.6.1 — 2026-12-07

修复豆包回复已经结束但 DSH 仍停在旧内容的问题。

- `send` 不再只依赖豆包页面的“停止生成”按钮判断结束：文本静默 1.2 秒（streaming 时 2.2 秒）即收尾，避免按钮残留导致一直等到超时
- `send` 轮询从 700ms 降到 300ms，减少 DSH 与豆包之间的可见延迟
- CDP 短暂断开时先重新 attach 并继续等待，不再立刻把半截回复当成最终结果
- 最终 DOM 文本不是流式前缀（Markdown/代码块重渲染）时，不再追加重复片段，由 `block-end` 携带完整回复收尾
- 版本 0.6.0 → 0.6.1

## 0.6.0 — 2026-12-07

设置页可视开关：按 workspace 切换「允许全部桌面 / 只允许云电脑」。

- 浏览器半 `client.js` 注册 `settings.section`：列出所有 workspace，每个 workspace 两个选项
- 宿主新增 `/_dsh-doubao-bridge/state` 与 `/mode` 路由，使用进程随机令牌
- 设置页与 `doubao_desktop_policy` 共用 `<workspace>/.dsh/doubao-bridge.json`
- 新增 `readWorkspacePolicy` / `writeWorkspacePolicy`，设置页不猜路径，只按 workspace id 写入
- `package.json` 声明 `dsh.client`，安装后由 DSH 自动加载浏览器半，无需单独登记
- 版本 0.5.0 → 0.6.0

## 0.5.0 — 2026-12-06

workspace 桌面权限：允许全部桌面，或只允许云电脑。

- 新增 `desktopMode: 'all' | 'cloud-only'`，默认 `all`
- workspace 级覆盖：`<workspace>/.dsh/doubao-bridge.json` 的 `desktopMode` 优先于插件全局默认
- 新增 `doubao_desktop_policy({ mode? })` 工具：读取/写入当前 workspace 权限
- `cloud-only` 下拒绝 `doubao_attach`、`doubao_probe`、`doubao_history`、`doubao_send`、`doubao_doctor`，保留 `doubao_cloud_status`、`doubao_cloud_task`、`doubao_status` 和权限工具
- `doubao_status` 增加当前桌面权限与配置来源
- 新增 `test/policy.mjs`：global 默认、workspace 覆盖、写回、无 workspace 回退
- 工具总数 8 → 9

## 0.4.0 — 2026-12-06

把 `doubao-cloud-computer` 从“DSH 单端 runtime skill”改成 DSH ⇄ 豆包双端协议，按需加载。

- 新增 `skills/doubao-cloud-computer/protocol.json`：DSH 与豆包共用的 `dsh-skill/1` 契约（name / trigger / version）
- DSH 侧仍注册完整 `SKILL.md`；豆包侧只收一行 `name|trigger` manifest，不传 description/正文/hash
- 豆包需要正文时调用 DSH `skill` 工具；DSH 返回 `<skill_content>`，每个会话只发送一次
- 历史里的旧 skill 正文压成 `<skill_content name="..." cached="1"/>`，需要时再加载
- skill 目录变化时发整份 `[DSH_SKILLS_UPDATE]`；目录清空会发空 manifest，避免残留旧技能
- `SKILL.md` frontmatter 增加 `protocol` / `trigger` / `version`；description 缩短，降低 DSH skill catalog 常驻 token
- `test/adapter.mjs` 新增 skill manifest 长度、正文不进入 bootstrap、按需加载、正文不重复、历史压缩、目录清空测试
- 单技能 manifest 为 55 字符（name|trigger），正文只在加载时出现

## 0.3.0 — 2026-12-06

把 0.2 的边界项接进 DSH 官方接口。

- 工具调用：读取 `options.tools`，把工具 schema 注入提示词；解析豆包的 `tool_calls` JSON，转成 DSH 官方 `tool-call` 流分片，工具由 DSH 执行
- 工具结果：把 DSH 的 `tool` 消息作为增量发回豆包，支持多步工具调用
- 附件：模型声明 `text + image`；解析 DSH image attachment 路径，通过 CDP `DOM.setFileInputFiles` 上传到豆包 file input
- 文件：从 DSH file handle 的 `saved at "..."` 文本提取路径并上传
- workspace/历史注入：每个会话首次请求注入完整 system prompt（含 working-directory/workspace）、工具清单和真实历史；后续只发增量
- 页面切换/重新 attach 自动重新 bootstrap
- `compaction`：不再报 `MODEL_UNSUPPORTED`，把压缩 prompt 直接注入豆包会话，返回摘要；`/compact` 已验证
- 新增 runtime skill `doubao-cloud-computer`，随插件注册
- 新增工具 `doubao_cloud_status`、`doubao_cloud_task`：切换豆包工作“工作任务 → 云电脑”并执行任务
- `doubao_send` 增加 `files` 参数
- `DoubaoBridge` 增加 `uploadFiles`、`cloudStatus`、`ensureCloudRuntime`
- 图片/附件支持同机路径；上传失败降级为路径提示
- 保留流式 `text-delta`；工具 JSON 开头时先缓冲，避免把 tool_calls 当文本流出
- 新增 `test/cloud.mjs`；扩展 `test/adapter.mjs` 覆盖工具调用、历史注入、压缩、附件、流式
- 仍未支持：`auto-review`、语音、多账号隔离、云电脑文件自动回写

## 0.2.0 — 2026-12-06

改成 DSH 模型分支，不再单独开面板。

- 新增 `DoubaoAdapter`，通过 `ctx.llm.registerAdapter(['doubao'], ...)` 注册为模型 provider
- 模型选择器出现 `豆包 → 本机豆包`，走 DSH 原生 model catalog，兼容 `dsh-composer-model-controls`
- 删除客户端 bundle、右侧抽屉、HTTP/SSE 面板与一次性 token 注入
- 模型分支把每轮真实用户消息发到豆包当前会话，回复按增量转成 `text-delta`
- 过滤 DSH 以 `user` 角色注入的 `time-context` / `skill-catalog` 等上下文，避免误发
- `session-title` 辅助请求在本地生成，不占用豆包会话
- `compaction` / `auto-review` 等辅助请求明确报 `MODEL_UNSUPPORTED`
- `DoubaoBridge.send` 增加 `onUpdate` 回调，支持流式回传
- 新增 `test/adapter.mjs`：真实 Chromium + 假豆包页面驱动模型分支
- 仍保留 6 个 Agent 工具：status / attach / probe / history / send / doctor

## 0.1.0 — 2026-12-06

首个可用版本，独立面板形态。

- CDP 连接豆包客户端/网页，注入渲染进程桥接脚本（`Runtime.evaluate`，非扫内存）
- 消息抽取：`[data-testid="message_text_content"]` + 角色/几何判定，支持选择器覆盖
- 输入：Tiptap ProseMirror 的 `execCommand('insertText')`，失败回退 CDP `Input.insertText`
- 发送：`#flow-end-msg-send` / `[data-testid="chat_input_send_button"]`，回退 Enter
- 工具：`doubao_status`、`doubao_attach`、`doubao_probe`、`doubao_history`、`doubao_send`、`doubao_doctor`
- DSH Web 面板：composer 胶囊 + 右侧抽屉，SSE + 轮询双通道
- 一次性 token 鉴权 + index 注入
- Windows 带调试端口启动脚本、进程/端口诊断
- 测试：假豆包页面端到端（发送/回复/连续两轮）、真实豆包网页版选择器自检
