---
name: doubao-cloud-computer
description: 在豆包云电脑执行自包含任务
whenToUse: 用户提到豆包云电脑、云端沙箱，或任务需要豆包工作的云电脑时使用。
protocol: dsh-skill/1
trigger: 云电脑
version: 1
---

# 豆包云电脑（DSH ⇄ 豆包双端 skill）

这是同一份 skill 的两端：

- **DSH 端**：完整正文在本文件，由 `ctx.skills` 注册；DSH 负责执行 `skill` 工具并返回正文。
- **豆包端**：只收到一行 `name|trigger` 摘要；任务匹配时通过 `skill` 工具按需加载本文件，不把摘要当正文。

## 线路（dsh-skill/1）

DSH 在 bootstrap 时发：

```text
[DSH_SKILLS v1]
doubao-cloud-computer|云电脑
[/DSH_SKILLS]
```

豆包需要正文时只发一个工具调用：

```json
{"tool_calls":[{"name":"skill","arguments":{"name":"doubao-cloud-computer"}}]}
```

DSH 返回 `<skill_content name="doubao-cloud-computer">…</skill_content>`。正文每个会话只加载一次；DSH 历史里会把旧正文压成 `<skill_content name="…" cached="1"/>`，需要时再加载。

## 什么时候用

适合：用户明确要求豆包云电脑；长时间、可无人值守的云端任务；不想占用本机的任务。

不适合：需要读取 DSH 工作区或本机文件；需要把云电脑文件直接写回本地；普通聊天。

## 怎么执行

优先调用 `doubao_cloud_task`：

```json
{"text": "完整、自包含的任务描述", "files": ["可选的本机绝对路径"]}
```

工具会连接豆包、切到“工作任务 → 云电脑”、上传可选附件、发送任务并等待回复。只想看当前环境时调用 `doubao_cloud_status`，`mode` 为 `local`、`cloud` 或 `unknown`。

云电脑看不到 DSH 对话，任务必须自包含：写清交付物、输入文件、输出格式和保存位置、依赖安装、遇到不确定时先问还是自行决定。

## 失败处理

- `mode` 不是 `cloud`：确认豆包工作已登录、客户端支持云电脑，或手动切到“工作任务 → 云电脑”后重试。
- 上传失败：云电脑与本机隔离，文件不会自动过去；让用户手动上传，或改成不依赖本地文件的任务。
- 回复很慢：云电脑任务可能长时间运行；不要重复发送，先看页面是否仍在执行。

## 边界

云电脑是豆包产品里的沙箱，不是 DSH 的执行环境；DSH 的 `bash`、文件工具不会在云电脑里执行。不要在任务里放密码、Token 等敏感信息。
