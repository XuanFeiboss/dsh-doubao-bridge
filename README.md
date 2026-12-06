# dsh-doubao-bridge

把豆包客户端接进 DeepSeek Harness：**监听豆包对话 → 镜像到 DSH 侧边面板 → 从面板或工具发消息回豆包**。

- 宿主：DSH 0.2.x（`web` profile），Node 22.19+ / 24+
- 豆包侧：Windows 桌面客户端（内置 Chromium），或 Chromium 内核的豆包网页版
- 连接方式：Chrome DevTools Protocol（CDP）注入渲染进程，不依赖截图/OCR

## 它能做什么

| 能力 | 入口 |
| --- | --- |
| 实时镜像豆包当前对话 | 输入框上方「豆包」胶囊 → 右侧抽屉 |
| 从 DSH 面板发消息到豆包 | 抽屉底部输入框 |
| 让 Agent 读豆包最近对话 | 工具 `doubao_history` |
| 让 Agent 发消息并取回复 | 工具 `doubao_send` |
| 连接/诊断/选择器探测 | `doubao_attach`、`doubao_doctor`、`doubao_probe` |

## 为什么是“注入渲染进程”，不是扫内存

豆包桌面端自带一整个 Chromium 分支（147.x），消息文本活在 V8 堆里，受压缩指针、JIT 和内部分代影响；直接 `ReadProcessMemory` 扫字符串既不稳定，也会随版本失效。

这里做的是**同一件事的另一半**：通过 CDP 把桥接脚本注入页面主世界（MAIN world），拿到 `document`、`MutationObserver` 和输入框事件。它落在渲染进程内存里，但不解析堆布局，所以豆包小版本更新不会整体失效；真改版时只需要换 DOM 选择器。

前提是豆包进程开放了 `--remote-debugging-port`。如果客户端安全策略禁用了 DevTools，插件会明确报“端口没开”，不会假装连上。

## 安装

```powershell
# 1. 装插件（路径换成你的 tgz）
dsh plugin --profile web add "D:\path\dsh-doubao-bridge-0.1.0.tgz"

# 2. 完全退出 DSH（托盘也退），再启动
```

仓库是私有的；从 GitHub 安装需要本机已配置好 GitHub 凭据：

```powershell
dsh plugin --profile web add "github:XuanFeiboss/dsh-doubao-bridge#v0.1.0"
```

拿不到仓库权限时，直接用上面的 tgz 安装即可。

## 让豆包开放调试端口

豆包默认不开 CDP。**必须先完全退出豆包**（任务栏 + 托盘），再带参数启动：

```powershell
& "$env:LOCALAPPDATA\Doubao\Application\Doubao.exe" `
  --remote-debugging-port=9333 `
  --remote-allow-origins=*
```

或者用仓库里的脚本：

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\launch-doubao-debug.ps1 -Port 9333
```

启动后回到 DSH，点「豆包」胶囊里的「连接」；连不上就跑一次工具 `doubao_doctor`，它会告诉你：豆包在不在跑、装在哪、9333 通不通、端口上有没有豆包页面。

> 豆包已经在跑但没带调试端口时，Chromium 单例会忽略新参数。插件不会自动杀进程，请自己完全退出后重开。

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

1. 在 DSH 里调用 `doubao_probe`；
2. 看 `counts`、`samples`、`input`、`send`、`testIds`；
3. 把对应的 CSS 选择器填进 `selectors`，重启 DSH。

## 工具

- `doubao_status`：连接状态、页面、消息条数、最近错误
- `doubao_attach({ port?, launch? })`：连接；Windows 下 `launch=true` 可在豆包未运行时带调试端口启动
- `doubao_probe`：DOM 探测，改版校准用
- `doubao_history({ limit? })`：读最近消息
- `doubao_send({ text, wait?, timeoutMs? })`：发消息并等回复
- `doubao_doctor({ port? })`：进程、安装路径、端口、target 诊断

## 面板

`conversation.composer.dock` 里的「豆包」胶囊是入口。打开后：

- 顶部状态：页面标题、消息数、最近同步时间
- 中间：用户消息靠右、豆包回复靠左，1 秒级刷新
- 底部：输入后 Enter 发送，Shift+Enter 换行
- 「重连」会重新 attach 并补注入（豆包内部换页后脚本丢了也能恢复）

## 安全与边界

- HTTP API 只注册在 loopback DSH 服务上，并要求插件启动时生成的一次性 token；token 通过 index 注入写进页面全局，请求走 header。SSE 受浏览器 `EventSource` 限制，token 放在本机查询串里，不落公网。
- 插件不会读取豆包账号密码、不会上传对话；消息只存在 DSH 进程内存与页面 DOM 里。
- `doubao_send` 会真实操作豆包窗口并发送内容，调用前请确认文本。
- 不支持：多账号隔离、附件上传、语音、豆包内部路由跳转后的历史回填（会重新注入并继续抓当前页）。

## 已验证

- 假豆包页面 + 真 Chromium + CDP：attach、初始消息、输入框/发送按钮、发送、流式回复、连续两条消息，全部通过。
- 真实豆包网页版（`https://www.doubao.com/chat/`，未登录态）：输入框 `.tiptap.ProseMirror`、填写、发送按钮 `#flow-end-msg-send`、提交后抽到用户消息，全部通过。
- DSH 0.2.2-rc.5 干净 profile：`dsh plugin add` 后自动并入 bundles，服务端工具/HTTP 路由注册，客户端胶囊在会话 composer 中挂载，面板能连假豆包并双向收发。
- 未验证：Windows 桌面客户端实机。桌面端与网页版共用 Chromium DOM，预期一致；差异只在启动参数与安装路径，`doubao_doctor` 会给出诊断。

## 开发

```bash
npm install
npm run build
node test/integration.mjs   # 真 Chromium + CDP + 假豆包页面
node test/real-probe.mjs    # 真实豆包网页版选择器自检（需要外网）
```
node test/real-probe.mjs    # 真豆包网页版选择器自检（需要外网）
```

测试覆盖：CDP 连接、注入、消息抽取、角色判定、填写、点击发送、等待回复、连续两轮。

## License

MIT
