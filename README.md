# dsh-doubao-bridge

把本机豆包接成 DeepSeek Harness 的**一个模型分支**，不单独开面板。

装好后在 DSH 模型选择器里会出现：

```
豆包
└── 本机豆包   [本机]
```

选中它，之后在 DSH 输入框里正常对话：DSH 把原生 system prompt（含 workspace）、对话历史、工具 schema 和附件投影给豆包，豆包的回复再按 DSH 官方流协议回到 DSH。

- 宿主：DSH 0.2.x（`web` profile），Node 22.19+ / 24+
- 豆包侧：Windows 桌面客户端（内置 Chromium），或 Chromium 内核的豆包网页版
- 连接方式：Chrome DevTools Protocol（CDP）注入渲染进程，不依赖截图/OCR
- 兼容：走 DSH 原生 model catalog；原生模型选择器和读 `ctx.modelDirectories` 的 `dsh-composer-model-controls` 都会看到这个分支

## 0.7.0 新增

- **一键启动豆包**：新增 `doubao_launch` 工具（以及 `doubao_attach({ launch: true })`）。自动探测 `Doubao.exe`：运行中进程 → 注册表 `HKCU\Software\Doubao` → 常见安装目录；豆包在跑但没开调试端口时会先关闭旧进程，带 `--remote-debugging-port=9333 --remote-allow-origins=*` 重启，再自动注入桥接并返回当前模型/工作区/运行环境。Windows 专用；可在配置 `doubaoExe` 里显式指定路径。
- **豆包界面操作**：
  - `doubao_ui`：`state` 读取模型/工作区/运行环境/模式开关；`inspect` 列出全部可见控件；`open` 展开下拉并列出选项；`choose` 选项；`click` 点控件（如“深度思考”“联网搜索”“工作任务”）；`new_chat` 新对话。
  - `doubao_model`：查看或切换模型（如“豆包 2.0”“豆包 1.6 思考版”）。
  - `doubao_workspace`：查看或切换工作区名称，或 `local/cloud/本地电脑/云电脑` 切换运行环境。
  - `doubao_new_chat`：新建对话。
- **无头豆包**：`doubao_headless({ action: "start" | "stop" | "status" })` 用本机 Chromium/Chrome/Edge 无头模式运行内置模拟豆包页面（`assets/headless-doubao.html`），暴露同样的 CDP 桥接协议，支持模型/工作区/云电脑切换、深度思考/联网搜索开关、新对话、附件上传、流式回复和 tool_calls 文本协议，可以在没有豆包客户端的环境里当“豆包”用来跑 DSH。
- 状态栏 `doubao_status` 与 `BridgeStatus` 增加 `model` / `workspace` / `runtime` / `workspaceKind`。
- 桥接注入脚本升级到 v4；新增 `test/headless.mjs` 端到端测试（云主机 Chromium 实测通过）。

## 0.6.0 新增

- **设置页可视开关**：DSH 设置 → **豆包桌面权限**，按 workspace 列出所有已注册目录，每个目录可直接点选「允许全部桌面 / 只允许云电脑」。
- **浏览器半**：`client.js` 通过 `settings.section` 注册页面；宿主 `/_dsh-doubao-bridge` 路由提供 workspace 列表与写入，带本次进程随机令牌。
- **和工具共用同一份权限**：设置页写 `<workspace>/.dsh/doubao-bridge.json`，`doubao_desktop_policy` 与 Agent 工具读取同一文件。
- 不需要手工编辑 JSON；改完立即生效，下次工具调用读取新权限。

## 0.5.0 新增

- **workspace 桌面权限**：新增 `desktopMode`，可选 `all`（允许本机桌面 + 云电脑）或 `cloud-only`（只允许云电脑）。
- **workspace 级覆盖**：在 workspace 根目录写 `.dsh/doubao-bridge.json` 即可覆盖全局默认；子目录会匹配最近的 workspace 根。
- **`doubao_desktop_policy` 工具**：查看或写入当前 workspace 的权限，不用手工编辑 JSON。
- **cloud-only 强制拦截**：`doubao_attach`、`doubao_probe`、`doubao_history`、`doubao_send`、`doubao_doctor` 会明确拒绝；`doubao_cloud_status` / `doubao_cloud_task` 仍可用，`doubao_status` 只读状态和当前权限。
- 模型分支的传输不受影响；限制作用于会读写本机豆包桌面的工具。

## 0.4.0 新增

- **DSH ⇄ 豆包双端 Skill 协议**：`doubao-cloud-computer` 不再只存在于 DSH。DSH 侧保留完整 `SKILL.md`，豆包侧只收一行 `name|trigger` manifest；需要正文时通过 DSH `skill` 工具按需加载，加载一次后不再重复传输。
- **最省 token 的线路**：单技能 manifest 只有 55 字符（`[DSH_SKILLS v1]` + `doubao-cloud-computer|云电脑` + 闭合标签），不传 description、正文或 hash；历史里的旧 skill 正文压成 `<skill_content name="..." cached="1"/>`。
- **共用契约**：`skills/doubao-cloud-computer/protocol.json` 定义 `dsh-skill/1` 的 name / trigger / version，DSH 注册和豆包 manifest 都从这里读。
- **目录变化**：skill 目录变化时发整份 `[DSH_SKILLS_UPDATE]`；目录清空发空 manifest，避免旧技能残留。

## 0.3.0 已具备

- **工具调用**：接 DSH 官方 `tool-call` 流。豆包没有原生 function calling，适配器把工具 schema 注入提示词，模型按约定输出 `tool_calls` JSON，适配器再转成 DSH 的 `tool-call` 分片；工具执行仍由 DSH 完成。
- **附件**：模型声明 `text + image`；DSH 的 image attachment 会被解析成路径并通过 CDP 塞进豆包页面 `input[type=file]`。DSH 的 file handle 文本也会自动提取 `saved at "..."` 路径并上传。
- **原生 workspace/历史注入**：每个 DSH 会话第一次请求注入完整 system prompt、工具清单和真实历史；后续只发增量，不重复历史。
- **自动压缩**：`purpose: "compaction"` 不再报不支持，而是把压缩 prompt 直接注入豆包当前会话，返回摘要给 DSH。`/compact` 已验证可用。
- **豆包云电脑 Skill**：内置 `doubao-cloud-computer` 技能，并注册 `doubao_cloud_status` / `doubao_cloud_task` 工具，可切到豆包工作的“工作任务 → 云电脑”执行任务。

## 它是什么

- 一个标准 `LlmAdapter`：`providerInfo` 返回 `豆包`，`listModels` 返回 `本机豆包`
- 一个模型分支：注册进 `ctx.llm`，由 DSH 的模型控件切换，不注册任何客户端 bundle
- 一个桥：把 DSH 的请求投影成豆包可读文本，把豆包回复投影回 DSH 的 text / tool-call 流

## 它不是什么

- 不是独立侧边面板，也没有「豆包」胶囊按钮
- 不是扫 V8 堆。豆包内置 Chromium 147，直接扫内存会被压缩指针/JIT/版本漂移拖垮
- 工具调用不是豆包原生能力，是 DSH 官方接口 + 豆包侧文本协议模拟。豆包如果没按 JSON 协议输出，工具就不会执行
- 不代理 DSH 的 `auto-review` 安全审查；需要 Auto 审查时请切回原生模型
- 不把 `time-context` 这类注入上下文当用户消息发给豆包；会话标题也在本地生成

## 安装

```powershell
dsh plugin --profile web add "D:\path\dsh-doubao-bridge-0.7.0.tgz"
```

或直接从 GitHub 安装：

```powershell
dsh plugin --profile web add "github:XuanFeiboss/dsh-doubao-bridge#v0.7.0"
```

装完**完全退出 DSH**（托盘也退），再启动。

## 让豆包开放调试端口

豆包默认不开 CDP。**必须先完全退出豆包**（任务栏 + 托盘），再带参数启动：

```powershell
& "$env:LOCALAPPDATA\Doubao\Application\Doubao.exe" `
  --remote-debugging-port=9333 `
  --remote-allow-origins=*
```

办公版把 `Doubao.exe` 换成 `DoubaoWork.exe`。也可以用仓库里的脚本：

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\launch-doubao-debug.ps1 -Port 9333
```

> 豆包已经在跑但没带调试端口时，Chromium 单例会忽略新参数。插件不会自动杀进程，请自己完全退出后重开。

## 使用

1. 启动带调试端口的豆包，打开一个对话页
2. 打开 DSH，新建或进入一个会话
3. 点输入框右下角的模型控件，选择 `豆包 → 本机豆包`
4. 正常输入并发送

行为说明：

- 豆包当前打开的对话就是上下文；在豆包里切换对话，DSH 这边下一轮也会跟着切
- 每个 DSH 会话第一次请求会把 DSH 的 system prompt、workspace、历史和工具清单注入豆包；之后只发新消息/工具结果
- 页面切换或重新 attach 后会自动重新 bootstrap，避免把旧状态当成“已发送”
- 会话标题在本地生成，不占用豆包请求
- 手动 `/compact` 或长对话自动压缩会直接在豆包会话里插入压缩 prompt；豆包页面会看到这段请求，这是预期行为

## 工具调用怎么工作

DSH 每轮把 `options.tools` 交给适配器，适配器在提示词末尾附上：

```
## DSH 工具协议
{"tool_calls":[{"name":"工具名","arguments":{...}}]}
```

豆包只输出这个 JSON 时，适配器解析成：

- `block-start` + `tool-call-delta` + `block-end`（DSH 官方 tool-call 分片）
- `finish: { kind: "tool-calls" }`

DSH 执行工具后，把 `tool` 消息放回请求；适配器把工具结果作为增量发给豆包，豆包继续输出最终回答。

注意：

- 豆包可能不严格遵守 JSON 协议，尤其是长上下文或复杂工具。必要时重试或切回原生模型
- 工具调用会让豆包页面出现工具结果文本，属于桥接行为
- 首轮连接可能等豆包页面/输入框就绪；连接建立后后续会快很多

## 附件

- 图片：DSH image content block → `ctx.attachments` 路径 → CDP `DOM.setFileInputFiles` → 豆包 file input
- 文件：DSH 会把 file block 投影成带 `saved at "..."` 的 handle 文本，适配器提取路径后同样上传
- DSH 和豆包必须在同一台机器，或路径在豆包机器上可见；否则上传失败，适配器会退化为把路径写进提示词
- 豆包页面没有 `input[type=file]` 时，会尝试点“上传/附件/+/图片”按钮后再找；仍失败会明确报错
- 附件上限为每次最多 8 个新路径；已上传过的路径不会重复上传

## 豆包云电脑 Skill

插件启动时会注册 runtime skill `doubao-cloud-computer`，并注册两个工具：

- `doubao_cloud_status`：查看当前是本地电脑、云电脑还是未识别
- `doubao_cloud_task({ text, files?, wait?, timeoutMs? })`：切到“工作任务 → 云电脑”，上传可选附件，发送任务并等待回复

### DSH ⇄ 豆包双端 Skill

同一份 skill 由两端共同持有：

- DSH 端：`ctx.skills` 注册完整 `SKILL.md`，`skill` 工具负责返回正文。
- 豆包端：只接收 `[DSH_SKILLS v1]` + `doubao-cloud-computer|云电脑` 这一行；任务匹配时调用 `skill` 工具加载正文，不把 manifest 当正文。

最省 token 的传输规则：

1. bootstrap 只发 `name|trigger`，单技能 55 字符；不发 description、正文、hash。
2. 正文只在豆包调用 `skill({"name":"doubao-cloud-computer"})` 时返回一次。
3. 后续轮次不再发 manifest，也不再发正文；历史里的旧正文压成 `<skill_content name="..." cached="1"/>`。
4. skill 目录变化才发整份 `[DSH_SKILLS_UPDATE]`；目录清空发空 manifest。

`skills/doubao-cloud-computer/protocol.json` 是两端共用的契约文件；`SKILL.md` 是 DSH 侧正文。manifest 里的 trigger 来自 `protocol.json`，不会把整篇正文塞进每轮上下文。

适用：

- 用户明确要求用豆包云电脑
- 长时间、可无人值守的云端任务
- 不需要读取 DSH 本地工作区的任务

不适用：

- 需要读 DSH 工作区/本机文件（云电脑是隔离沙箱）
- 需要把云电脑文件直接写回本地
- 普通聊天

云电脑入口依赖豆包工作客户端版本；找不到“工作任务/云电脑”时，工具会返回明确错误，不会假装切换成功。

## workspace 桌面权限

在 DSH **设置 → 豆包桌面权限** 里可以直接切换每个 workspace，不用手工写文件。页面会列出所有已注册 workspace；选中「允许全部桌面」或「只允许云电脑」后立即写入该 workspace 的 `.dsh/doubao-bridge.json`。

如果偏好命令行/工具方式，也仍然可用：

两种模式：

| 模式 | 含义 | 本机桌面工具 | 云电脑工具 |
| --- | --- | --- | --- |
| `all` | 允许全部桌面 | 可用 | 可用 |
| `cloud-only` | 只允许云电脑 | `doubao_attach` / `doubao_probe` / `doubao_history` / `doubao_send` / `doubao_doctor` 拒绝 | `doubao_cloud_status` / `doubao_cloud_task` 可用 |

三层配置，优先级从高到低：

1. **workspace 覆盖**：`<workspace>/.dsh/doubao-bridge.json`
   ```json
   { "desktopMode": "cloud-only" }
   ```
2. **插件全局默认**：`cordis.patch.yml` 的 `doubao-bridge.config.desktopMode`
3. **内置默认**：`all`

用工具切换当前 workspace（等价于设置页操作）：

```json
{"mode": "cloud-only"}
```

或只读：

```json
{}
```

`doubao_desktop_policy` 会返回 `mode`、`source`（`workspace` / `global`）和实际配置文件路径。`cloud-only` 下仍保留 `doubao_status` 只读状态和 `doubao_desktop_policy`，方便切回 `all`。

注意：模型分支本身仍把对话发到当前豆包页面；“只允许云电脑”限制的是会读写本机豆包桌面的工具，不是 DSH 的模型传输。

## 配置

`cordis.patch.yml` 里的 `doubao-bridge` 行可以整行覆盖：

```yaml
- id: doubao-bridge
  name: dsh-doubao-bridge
  config:
    enabled: true
    cdpPort: 9333
    autoAttach: true
    pollMs: 1000
    maxMessages: 200
    waitTimeoutMs: 120000
    desktopMode: all   # all | cloud-only；workspace 可覆盖
    selectors:
      message: ''      # 消息正文节点，留空用 [data-testid="message_text_content"]
      userMessage: ''  # 用户消息容器，留空按角色/几何判断
      input: ''        # 输入框，留空用 .tiptap.ProseMirror
      send: ''         # 发送按钮，留空用 #flow-end-msg-send / aria=发送
    debug: false
```

豆包改版导致抓不到消息或发不出去时：

1. 调用工具 `doubao_probe`
2. 看 `counts`、`samples`、`input`、`send`、`testIds`
3. 把对应 CSS 选择器填进 `selectors`，重启 DSH

## 工具

模型分支之外，插件注册 9 个工具，给没选豆包分支的 Agent 显式操作豆包：

- `doubao_status`：连接状态、页面、消息条数、最近错误、当前桌面权限
- `doubao_attach({ port?, launch? })`：连接；Windows 下 `launch=true` 可在豆包未运行时带调试端口启动
- `doubao_probe`：DOM 探测，改版校准用
- `doubao_history({ limit? })`：读最近消息
- `doubao_send({ text, wait?, timeoutMs?, files? })`：发消息并等回复，可先上传附件
- `doubao_cloud_status`：查看本地电脑/云电脑
- `doubao_cloud_task({ text, files?, wait?, timeoutMs? })`：切云电脑并发任务
- `doubao_desktop_policy({ mode? })`：查看/设置当前 workspace 的 `all` / `cloud-only`
- `doubao_doctor({ port? })`：进程、安装路径、端口、target 诊断

## 为什么是 CDP 注入，不是扫内存

豆包桌面端自带一整个 Chromium 分支（147.x），消息文本活在 V8 堆里，受压缩指针、JIT 和内部分代影响；直接 `ReadProcessMemory` 扫字符串既不稳定，也会随版本失效。

这里通过 CDP 把桥接脚本注入页面主世界（MAIN world），拿到 `document`、`MutationObserver` 和输入框事件。它落在渲染进程内存里，但不解析堆布局，所以豆包小版本更新不会整体失效；真改版时只需要换 DOM 选择器。

前提是豆包进程开放了 `--remote-debugging-port`。如果客户端安全策略禁用了 DevTools，插件会明确报“端口没开”，不会假装连上。

## 安全与边界

- CDP 端口只应开在 loopback；不要把 9333 暴露到局域网
- 插件不读取豆包账号密码、不上传对话到外部；消息只存在 DSH 进程和豆包页面 DOM 里
- 工具调用和附件会把 DSH 的 system prompt、历史、工具 schema、文件路径交给本机豆包；不要在不信任的豆包环境里使用
- `doubao_send` / `doubao_cloud_task` 会真实操作豆包窗口并发送内容，调用前请确认文本
- 不支持：豆包原生 function calling、语音、多账号隔离、云电脑文件自动回写
- `auto-review` 辅助请求仍不支持；长会话建议用 `/compact` 或新建会话

## 已验证

- DSH 模型选择器出现 `豆包 → 本机豆包`，与原生 model catalog 正常合并
- 真实 DSH UI：豆包发起 `bash` 工具调用 → DSH 执行 → 工具结果回传 → 最终回复 `工具执行结果：dsh-tool-ok`
- 真实 DSH UI：`/compact` 成功，报告 `Compacted 4 history items (~757 tokens)`
- 首次注入包含 `Working directory: /tmp/dsh-work`、历史回复；第二轮只发增量
- 真实 DSH UI：上传图片后，附件路径进入提示词并通过 `DOM.setFileInputFiles` 进入豆包 file input（假页面记录到上传文件）
- 双端 skill：bootstrap 只出现 55 字符 manifest，完整 `SKILL.md` 不进入；`skill` 工具首次加载后才出现正文，后续不重复；历史正文压成缓存占位
- 假豆包工作页：`工作任务 → 云电脑` 切换、状态读取、发送、回复全部通过
- 长回复保持多段 `text-delta`（测试 8 段）
- 未验证：Windows 桌面客户端实机。当前验证环境是 Linux 云主机 + Chromium 假豆包页面；桌面端和网页版共用 Chromium DOM，差异主要在启动参数和安装路径

## 开发

```bash
npm install
npm run build
npm run typecheck
node test/adapter.mjs       # 模型分支、工具调用、历史注入、压缩、附件、流式
node test/integration.mjs   # 真 Chromium + CDP + 假豆包页面
node test/cloud.mjs         # 工作任务 → 云电脑切换
node test/real-probe.mjs    # 真实豆包网页版选择器自检（需要外网）
```
