# dsh-doubao-bridge

把本机豆包接成 DeepSeek Harness 的**一个模型分支**，不单独开面板。

装好后在 DSH 模型选择器里会出现：

```
豆包
└── 本机豆包   [本机]
```

选中它，之后在 DSH 输入框里正常对话即可：DSH 把当前轮真实用户消息发到豆包当前会话，豆包的回复再流式回到 DSH。

- 宿主：DSH 0.2.x（`web` profile），Node 22.19+ / 24+
- 豆包侧：Windows 桌面客户端（内置 Chromium），或 Chromium 内核的豆包网页版
- 连接方式：Chrome DevTools Protocol（CDP）注入渲染进程，不依赖截图/OCR
- 兼容：走 DSH 原生 model catalog；原生模型选择器和读 `ctx.modelDirectories` 的 `dsh-composer-model-controls` 都会看到这个分支

## 它是什么

- 一个标准 `LlmAdapter`：`providerInfo` 返回 `豆包`，`listModels` 返回 `本机豆包`
- 一个模型分支：注册进 `ctx.llm`，由 DSH 的模型控件切换，不注册任何客户端 bundle
- 一个文本桥：只把真实用户消息发到豆包，把回复按增量转成 DSH 的 `text-delta`

## 它不是什么

- 不是独立侧边面板，也没有「豆包」胶囊按钮
- 不是扫 V8 堆。豆包内置 Chromium 147，直接扫内存会被压缩指针/JIT/版本漂移拖垮
- 不支持 function calling。豆包网页没有工具调用协议；需要工具时切回原生模型
- 不会把 DSH 的 `time-context`、`skill-catalog` 等注入上下文发到豆包；会话标题也在本地生成，不污染豆包会话

## 安装

```powershell
dsh plugin --profile web add "D:\path\dsh-doubao-bridge-0.2.0.tgz"
```

或直接从 GitHub 安装：

```powershell
dsh plugin --profile web add "github:XuanFeiboss/dsh-doubao-bridge#v0.2.0"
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
- DSH 切换到豆包之前的历史不会回放给豆包；豆包只看到选中之后你发的消息
- 每轮只发送最后一条 `source.kind === "user"` 的真实用户消息
- 会话标题在本地从首条用户消息生成，不会占用豆包一次请求
- 长对话触发 DSH 自动压缩（`purpose: "compaction"`）时，豆包分支会明确报不支持；建议新建会话或切回原生模型
- 工具调用、附件、语音、多账号隔离都不支持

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

模型分支之外，插件仍注册 6 个工具，给没选豆包分支的 Agent 显式操作豆包：

- `doubao_status`：连接状态、页面、消息条数、最近错误
- `doubao_attach({ port?, launch? })`：连接；Windows 下 `launch=true` 可在豆包未运行时带调试端口启动
- `doubao_probe`：DOM 探测，改版校准用
- `doubao_history({ limit? })`：读最近消息
- `doubao_send({ text, wait?, timeoutMs? })`：发消息并等回复
- `doubao_doctor({ port? })`：进程、安装路径、端口、target 诊断

## 为什么是 CDP 注入，不是扫内存

豆包桌面端自带一整个 Chromium 分支（147.x），消息文本活在 V8 堆里，受压缩指针、JIT 和内部分代影响；直接 `ReadProcessMemory` 扫字符串既不稳定，也会随版本失效。

这里通过 CDP 把桥接脚本注入页面主世界（MAIN world），拿到 `document`、`MutationObserver` 和输入框事件。它落在渲染进程内存里，但不解析堆布局，所以豆包小版本更新不会整体失效；真改版时只需要换 DOM 选择器。

前提是豆包进程开放了 `--remote-debugging-port`。如果客户端安全策略禁用了 DevTools，插件会明确报“端口没开”，不会假装连上。

## 安全与边界

- CDP 端口只应开在 loopback；不要把 9333 暴露到局域网
- 插件不读取豆包账号密码、不上传对话；消息只存在 DSH 进程和豆包页面 DOM 里
- `doubao_send` 会真实操作豆包窗口并发送内容，调用前请确认文本
- 豆包分支是文本对话，不要用它跑依赖工具调用的任务
- 不支持：多账号隔离、附件上传、语音、豆包内部路由跳转后的历史回填

## 已验证

- DSH 模型选择器出现 `豆包 → 本机豆包`，与原生 model catalog 正常合并
- 选中该分支后发送“模型分支测试三”，豆包假页面回复被流式写回 DSH，回合正常完成
- 会话标题在本地生成，未发到豆包
- DSH 的 `time-context` 注入被过滤，不会当成用户消息发出去
- 假豆包页面 + 真 Chromium + CDP：attach、发送、流式回复、连续两轮，全部通过
- 真实豆包网页版：输入框 `.tiptap.ProseMirror`、填写、发送按钮 `#flow-end-msg-send`、用户消息抽取通过
- 未验证：Windows 桌面客户端实机。桌面端和网页版共用 Chromium DOM，差异主要在启动参数和安装路径

## 开发

```bash
npm install
npm run build
node test/adapter.mjs       # 模型分支流式桥
node test/integration.mjs   # 真 Chromium + CDP + 假豆包页面
node test/real-probe.mjs    # 真实豆包网页版选择器自检（需要外网）
```
