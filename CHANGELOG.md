# Changelog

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
