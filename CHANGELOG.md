# Changelog

## 0.1.0 — 2026-12-06

首个可用版本。

- CDP 连接豆包客户端/网页，注入渲染进程桥接脚本（`Runtime.evaluate`，非扫内存）
- 消息抽取：`[data-testid="message_text_content"]` + 角色/几何判定，支持选择器覆盖
- 输入：Tiptap ProseMirror 的 `execCommand('insertText')`，失败回退 CDP `Input.insertText`
- 发送：`#flow-end-msg-send` / `[data-testid="chat_input_send_button"]`，回退 Enter
- 工具：`doubao_status`、`doubao_attach`、`doubao_probe`、`doubao_history`、`doubao_send`、`doubao_doctor`
- DSH Web 面板：composer 胶囊 + 右侧抽屉，SSE + 轮询双通道
- 一次性 token 鉴权 + index 注入
- Windows 带调试端口启动脚本、进程/端口诊断
- 面板请求带退避重试；自动连接重试期间的 CDP 错误不再当面板错误弹出
- 干净 profile 安装验证：`dsh plugin add` 自动并入 bundles，客户端 bundle 正常挂载
- 测试：假豆包页面端到端（发送/回复/连续两轮）、真实豆包网页版选择器自检
