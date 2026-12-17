import { Context } from '@deepseek-ai/cordis';
import z from '@deepseek-ai/schemastery';
import { LlmAdapter, ContentBlock, LlmModelInfo, LlmResolvedModelInfo, GenerateOptions, StreamChunk } from '@deepseek-ai/dsh-llm';

/**
 * 插件配置：CDP 端口、轮询节奏与可覆盖的 DOM 选择器。
 *
 * 默认选择器来自豆包网页版/客户端当前版本（Tiptap ProseMirror 输入框、
 * `[data-testid="message_text_content"]` 消息正文）。豆包改版时可在这里
 * 覆盖，不需要改代码。
 */

interface SelectorConfig {
    /** 消息正文节点选择器；留空使用内置的 message_text_content 探测。 */
    message: string;
    /** 用户消息容器选择器；留空用角色/几何启发式判断。 */
    userMessage: string;
    /** 输入框选择器；留空按 Tiptap / textarea 顺序探测。 */
    input: string;
    /** 发送按钮选择器；留空按 #flow-end-msg-send 等候选探测。 */
    send: string;
}
interface Config {
    /** 总开关。 */
    enabled: boolean;
    /** 豆包客户端/浏览器打开的 CDP 调试端口。 */
    cdpPort: number;
    /** 可选：显式指定 Doubao.exe / DoubaoWork.exe 的完整路径；留空自动探测。 */
    doubaoExe: string;
    /** 启动时自动尝试连接；关闭后需显式调用 doubao_attach。 */
    autoAttach: boolean;
    /** 页面快照轮询间隔（毫秒）。 */
    pollMs: number;
    /** 内存中保留的最大消息条数。 */
    maxMessages: number;
    /** doubao_send 等待回复的默认超时（毫秒）。 */
    waitTimeoutMs: number;
    /** DOM 选择器覆盖。 */
    selectors: SelectorConfig;
    /** 全局桌面权限；workspace 的 .dsh/doubao-bridge.json 可覆盖。 */
    desktopMode: 'all' | 'cloud-only';
    /** 输出诊断日志。 */
    debug: boolean;
}
declare const Config: z<Config>;

/**
 * 极简 Chrome DevTools Protocol 客户端。
 *
 * 只依赖 Node 22+ 自带的 fetch / WebSocket：列 target、连 page、Runtime.evaluate、
 * Input.insertText。不引入 chrome-remote-interface 之类的依赖，插件安装更轻。
 */
interface CdpTarget {
    id: string;
    title: string;
    url: string;
    type: string;
    webSocketDebuggerUrl?: string;
}

/** 消息角色。 */
type MessageRole = 'user' | 'assistant';
/** 页面里的一条消息。 */
interface DoubaoMessage {
    id: string;
    role: MessageRole;
    text: string;
}
/** 一次页面快照。 */
interface DoubaoSnapshot {
    ok: boolean;
    url: string;
    title: string;
    messages: DoubaoMessage[];
    streaming: boolean;
    inputReady: boolean;
    sendReady: boolean;
    revision: number;
    error?: string;
}
/** 桥接状态，供工具、HTTP 与面板共用。 */
interface BridgeStatus {
    connected: boolean;
    port: number;
    pageUrl: string;
    pageTitle: string;
    rev: number;
    updatedAt: number;
    streaming: boolean;
    inputReady: boolean;
    sendReady: boolean;
    messages: DoubaoMessage[];
    lastError: string;
    attachedAt: number;
    /** 豆包当前页面上识别到的模型/工作区/运行环境（可能为空字符串）。 */
    model: string;
    workspace: string;
    runtime: string;
    workspaceKind: WorkspaceKind;
}
/** doubao_probe 的返回。 */
interface ProbeResult {
    ok: boolean;
    url?: string;
    title?: string;
    input?: Record<string, unknown> | null;
    send?: Record<string, unknown> | null;
    counts?: Record<string, number>;
    testIds?: string[];
    samples?: Array<Record<string, unknown>>;
    error?: string;
}
/** doubao_send 的返回。 */
interface SendResult {
    ok: boolean;
    sent: boolean;
    reply: string;
    waitedMs: number;
    via?: string;
    error?: string;
}
/** 豆包工作的运行环境状态。 */
interface CloudStatus {
    ok: boolean;
    mode: 'local' | 'cloud' | 'unknown';
    runtimeText?: string;
    inputReady: boolean;
    sendReady: boolean;
    url: string;
    title: string;
    body: string;
    changed?: boolean;
    error?: string;
}
/** 运行环境：本地电脑 / 云电脑 / 未识别。 */
type WorkspaceKind = 'local' | 'cloud' | 'unknown';
/** 页面上一个可交互控件的摘要。 */
interface UiTrigger {
    text: string;
    aria?: string;
    testid?: string;
    tag?: string;
}
/** 一个开关/模式按钮（如“深度思考”“联网搜索”）。 */
interface UiMode {
    text: string;
    pressed?: string | null;
    checked?: string | null;
    disabled?: boolean;
}
/** 页面上一个可见的按钮/菜单项/选项。 */
interface UiControl {
    text: string;
    aria?: string;
    role?: string;
    tag?: string;
    testid?: string;
    selected?: string | null;
    checked?: string | null;
    pressed?: string | null;
    disabled?: boolean;
}
/** 当前 UI 状态：模型、工作区、运行环境与可见控件。 */
interface UiState {
    ok: boolean;
    url?: string;
    title?: string;
    model: string;
    workspace: string;
    runtime: string;
    workspaceKind: WorkspaceKind;
    modes: UiMode[];
    triggers?: Record<string, UiTrigger | null>;
    controls?: UiControl[];
    error?: string;
}
/** 展开某个下拉菜单后看到的选项。 */
interface UiOption {
    text: string;
    aria?: string;
    selected?: boolean;
    disabled?: boolean;
    testid?: string;
}
interface OpenOptionsResult {
    ok: boolean;
    target: string;
    triggerText?: string;
    options: UiOption[];
    toggled?: boolean;
    pressed?: string | null;
    checked?: string | null;
    error?: string;
}
interface ChooseOptionResult {
    ok: boolean;
    target: string;
    chosen?: string;
    changed?: boolean;
    triggerText?: string;
    before?: {
        model?: string;
        workspace?: string;
        runtime?: string;
        workspaceKind?: string;
    };
    after?: {
        model?: string;
        workspace?: string;
        runtime?: string;
        workspaceKind?: string;
    };
    options?: string[];
    error?: string;
}
interface ClickControlResult {
    ok: boolean;
    clicked?: boolean;
    text?: string;
    toggled?: boolean;
    pressed?: string | null;
    checked?: string | null;
    before?: string;
    after?: string;
    error?: string;
}
interface NewChatResult {
    ok: boolean;
    clicked?: boolean;
    text?: string;
    url?: string;
    error?: string;
}

/**
 * 豆包桥核心：连接 → 注入 → 快照 → 填写/提交 → 等回复。
 *
 * 连接失败不抛给调用方，而是写进 status.lastError，让工具和面板都能展示
 * “为什么没连上”，避免一次失败就把插件打挂。
 */

declare class DoubaoBridge {
    private cdp;
    private target;
    private config;
    private log;
    private lastSent;
    private lastUploads;
    private lastUiRevision;
    private lastUiAt;
    private state;
    constructor(config: Config, log?: (message: string) => void);
    get status(): BridgeStatus;
    /** 配置里显式指定的豆包可执行文件路径（可能为空）。 */
    get doubaoExe(): string;
    /** 最近一次真正填进豆包输入框的完整文本，供诊断/测试使用。 */
    get lastSentText(): string;
    /** 最近一次成功塞进豆包 file input 的附件路径。 */
    get lastUploadedFiles(): readonly string[];
    get connected(): boolean;
    /** 尝试连接并注入；已连接时直接返回当前状态。 */
    attach(port?: number): Promise<BridgeStatus>;
    detach(): Promise<void>;
    /** 拉一次页面快照并更新状态。 */
    refresh(): Promise<BridgeStatus>;
    /** 只刷新 UI 状态（模型/工作区/运行环境），不重建消息快照。 */
    private refreshUi;
    private ensureUiReady;
    /** 读取当前模型、工作区、运行环境、模式开关与可见控件。 */
    uiState(options?: {
        controls?: boolean;
    }): Promise<UiState>;
    /** 展开一个下拉菜单（model / workspace / runtime / mode / 任意可见文本或 CSS 选择器）并返回选项。 */
    openOptions(target: string): Promise<OpenOptionsResult>;
    /** 在指定下拉菜单中选择一个选项（按文本/别名匹配）。 */
    chooseOption(target: string, value: string): Promise<ChooseOptionResult>;
    /** 按可见文本、aria-label、data-testid 或 CSS 选择器点击任意控件（按钮/开关/菜单项）。 */
    clickControl(needle: string): Promise<ClickControlResult>;
    /** 关闭当前打开的菜单/弹层（Esc）。 */
    closeMenus(): Promise<void>;
    /** 点击“新对话/新建对话”。 */
    newChat(): Promise<NewChatResult>;
    probe(): Promise<ProbeResult>;
    /** 读取豆包工作当前运行环境（本地电脑/云电脑）。 */
    cloudStatus(): Promise<CloudStatus>;
    /** 切到豆包工作 → 工作任务 → 云电脑。已经处于云电脑时直接返回。 */
    ensureCloudRuntime(): Promise<CloudStatus>;
    /** 填写输入框；先走页面内 execCommand，失败再用 CDP Input.insertText。 */
    fill(text: string): Promise<{
        ok: boolean;
        method: string;
        error?: string;
    }>;
    /** 提交当前输入（发送按钮优先，回退 Enter）。 */
    submit(): Promise<{
        ok: boolean;
        via?: string;
        error?: string;
    }>;
    /**
     * 发一条消息并等待豆包回复。
     * 以“发送前的消息条数”为基线，等新的 assistant 消息出现且连续两次不变。
     */
    send(text: string, options?: {
        wait?: boolean;
        timeoutMs?: number;
        /** 每次抓到新的回复文本时回调，用于把豆包的流式输出转给 DSH。 */
        onUpdate?: (reply: string, streaming: boolean) => void;
        /** DSH 取消信号。 */
        signal?: AbortSignal;
    }): Promise<SendResult>;
    /**
     * 把本机绝对路径的附件塞进豆包页面的 file input。
     *
     * DSH 和豆包必须在同一台机器上（或路径在豆包机器上可见）；否则
     * `DOM.setFileInputFiles` 会失败，适配器会退化为把路径写进提示词。
     */
    uploadFiles(paths: string[]): Promise<{
        ok: boolean;
        count: number;
        error?: string;
    }>;
    private findFileInputNode;
    /** 提供端口诊断，不建立连接。 */
    diagnosePort(port?: number): Promise<{
        ok: boolean;
        version?: Record<string, unknown>;
        targets?: CdpTarget[];
        error?: string;
    }>;
}

/**
 * DSH 模型分支：把本机豆包注册成一个普通 provider。
 *
 * 豆包网页本身没有 function calling，也没有 system 角色。适配器在这里做三件事：
 *   1. 把 DSH 原生 system prompt（含 working-directory/workspace）、完整历史、
 *      工具 schema 和附件句柄投影成豆包可读的文本；
 *   2. 把豆包的文本回复按 DSH 官方流协议转回 text / tool-call 分片；
 *   3. 对 session-title 本地生成，对 compaction 直接把压缩 prompt 注入豆包会话。
 *
 * 工具执行仍由 DSH 的 tool 流水线完成，豆包侧只是“文本协议模拟 function calling”。
 */

interface DoubaoAdapterOptions {
    /** 把 DSH 的 image attachment 解析成豆包机器可读的绝对路径。 */
    resolveImagePath?: (ref: Extract<ContentBlock, {
        type: 'image';
    }>['attachment']) => string | undefined;
    /** 诊断日志。 */
    log?: (message: string) => void;
    /** 技能名 → 超短触发词，用于最省 token 的 skill manifest。 */
    skillHints?: Readonly<Record<string, string>>;
}
declare class DoubaoAdapter extends LlmAdapter {
    private readonly bridge;
    private readonly options;
    private readonly states;
    constructor(bridge: DoubaoBridge, options?: DoubaoAdapterOptions);
    providerInfo(provider: string): {
        id: string;
        name: string;
    };
    listModels(provider: string): Promise<readonly LlmModelInfo[]>;
    resolveModel(provider: string, model: string): Promise<LlmResolvedModelInfo>;
    stream(options: GenerateOptions): AsyncIterable<StreamChunk>;
    private streamCompaction;
    private streamConversation;
    private prepareWire;
    private startSend;
    private sendWire;
    private emitToolCalls;
}

/**
 * Workspace 桌面权限：`all` 允许本机桌面 + 云电脑；`cloud-only` 只允许云电脑。
 *
 * 全局默认在插件 config 里；单个 workspace 可在
 * `<workspace>/.dsh/doubao-bridge.json` 里覆盖：
 *   { "desktopMode": "cloud-only" }
 *
 * 工具执行时按当前 agent 的 working directory 解析 workspace 根，再读覆盖文件。
 * 模型分支的传输本身不受影响；受限的是会读写本机豆包页面的工具。
 */
type DesktopMode = 'all' | 'cloud-only';
declare const DESKTOP_POLICY_FILE = ".dsh/doubao-bridge.json";
interface DesktopPolicyState {
    mode: DesktopMode;
    source: 'global' | 'workspace';
    workspacePath?: string;
    file?: string;
}
interface DesktopPolicyHost {
    globalMode: DesktopMode;
    workingDirectory?: {
        ensure(agent: unknown, signal?: AbortSignal): Promise<string>;
    };
    workspaceRegistry?: {
        list(): Array<{
            path: string;
        }>;
    };
}
interface DesktopPolicy {
    resolve(agent: unknown, signal?: AbortSignal): Promise<DesktopPolicyState>;
    set(agent: unknown, mode: DesktopMode, signal?: AbortSignal): Promise<DesktopPolicyState>;
}
declare function isDesktopMode(value: unknown): value is DesktopMode;
/** 读取某个 workspace 的有效权限；文件不存在时返回全局默认（只读，不写文件）。 */
declare function readWorkspacePolicy(workspacePath: string, globalMode: DesktopMode): DesktopPolicyState;
/** 写入某个 workspace 的覆盖文件；供设置页与工具共用。 */
declare function writeWorkspacePolicy(workspacePath: string, mode: DesktopMode): DesktopPolicyState;
declare function createDesktopPolicy(host: DesktopPolicyHost): DesktopPolicy;

/**
 * 面向 Agent 的工具面：状态、连接、诊断、读历史、发消息。
 *
 * 工具结果统一用文本渲染（JSON 太吵），方便模型直接读懂“连没连上、为什么没连上”。
 */

declare function createTools(bridge: DoubaoBridge, policy: DesktopPolicy): any[];

/**
 * 跨平台进程/端口诊断，以及 Windows 下“一键启动豆包并开放调试端口”。
 *
 * 查找安装路径的顺序：配置覆盖 → 正在运行的进程路径 → 注册表
 * HKCU\Software\Doubao 的 InstallDir → 常见安装目录。
 *
 * `launchDoubao` 默认允许重启：豆包在跑但没带调试端口时，Chromium 单例会忽略
 * 新参数，所以会先请求关闭窗口、再强制结束残留进程，然后带参数重新启动。
 * 需要保留当前豆包会话时传 `restart: false`。
 */

interface ProcessInfo {
    pid: number;
    name: string;
    command: string;
}
interface DoctorResult {
    os: string;
    processes: ProcessInfo[];
    exePath: string;
    portOpen: boolean;
    targets: CdpTarget[];
    hint: string;
}
/** 列出名字里带 doubao 的进程。 */
declare function listDoubaoProcesses(): Promise<ProcessInfo[]>;
/** 在配置覆盖、运行进程、注册表和常见安装位置里找主程序。 */
declare function findDoubaoExe(override?: string): string;
interface QuitResult {
    ok: boolean;
    stopped: number;
    error?: string;
}
/** Windows：关闭所有豆包进程。先请求主窗口正常关闭，残留进程再强制结束。 */
declare function quitDoubao(waitMs?: number): Promise<QuitResult>;
interface LaunchOptions {
    /** 显式指定 Doubao.exe 路径，覆盖自动探测。 */
    exe?: string;
    /** 豆包已在运行但没开调试端口时，是否先关闭再重启。默认 true。 */
    restart?: boolean;
    /** 等待调试端口就绪的最长时间（毫秒）。 */
    waitMs?: number;
    log?: (message: string) => void;
}
interface LaunchResult {
    ok: boolean;
    exe: string;
    port: number;
    /** 端口本来就已经是调试端口，无需启动。 */
    alreadyOpen?: boolean;
    /** 本次关闭的旧豆包进程数。 */
    stopped?: number;
    error?: string;
}
/**
 * 一键启动豆包并开放 CDP 调试端口。
 *
 * - 调试端口已经可用：直接成功返回（`alreadyOpen: true`）；
 * - 豆包在运行但没开端口：`restart !== false` 时自动关闭旧进程后重启；
 * - 启动后等待 `/json/version` 就绪。
 */
declare function launchDoubao(port: number, options?: LaunchOptions | number): Promise<LaunchResult>;
/** 汇总进程、端口与 target。 */
declare function doctor(port: number): Promise<DoctorResult>;

/**
 * 无头豆包：用本机 Chromium/Chrome/Edge 的无头模式跑一个本地豆包页面，
 * 通过 CDP 暴露给 dsh-doubao-bridge，当成“豆包”来用。
 *
 * 它是本地模拟页面（不是真实豆包模型）：支持同样的 DOM 协议——
 * 消息节点 / Tiptap 输入框 / 发送按钮 / 模型选择 / 工作区选择 /
 * 本地电脑与云电脑切换 / 深度思考与联网搜索开关 / 新对话 / 文件上传 /
 * 流式回复与工具调用文本协议——因此桥接层、DSH 模型分支和所有 UI 工具
 * 都可以原样作用在它上面。
 */
interface HeadlessStatus {
    running: boolean;
    port: number;
    httpPort: number;
    pid: number;
    pageUrl: string;
    chromium: string;
    startedAt: number;
    error?: string;
}
interface StartHeadlessOptions {
    /** CDP 调试端口，默认 9333（与插件 cdpPort 一致）。 */
    port?: number;
    /** 本地页面 HTTP 端口，默认 0（随机空闲端口）。 */
    httpPort?: number;
    /** 显式指定 Chromium/Chrome/Edge 可执行文件。 */
    chromium?: string;
    /** 等待调试端口就绪的最长时间（毫秒）。 */
    waitMs?: number;
    /** 页面标题（默认“豆包 - 无头版”）。 */
    title?: string;
}
/** 找一个可用的 Chromium 内核浏览器。 */
declare function findChromium(): string;
/** 查询当前无头豆包状态。 */
declare function headlessStatus(): HeadlessStatus;
/** 启动无头豆包（若已在同一端口运行则复用）。 */
declare function startHeadlessDoubao(options?: StartHeadlessOptions): Promise<HeadlessStatus & {
    reused?: boolean;
}>;
/** 停止无头豆包，释放端口和临时用户目录。 */
declare function stopHeadlessDoubao(): Promise<HeadlessStatus>;
/** 别名，便于外部调用。 */
declare const getHeadlessStatus: typeof headlessStatus;

/**
 * 设置页宿主半：把 workspace 权限列表暴露给浏览器，并写入当前进程的随机令牌。
 *
 * 浏览器半（client.js）只负责画界面；读/写仍由这里走 workspaceRegistry，
 * 避免客户端直接猜文件路径。路由和 splash-video 一样只挂在 loopback 的
 * DSH webServer 上，并要求 x-dsh-doubao-bridge-token。
 */

declare const POLICY_UI_PATH = "/_dsh-doubao-bridge";

/**
 * dsh-doubao-bridge —— 把本机豆包接成 DSH 的一个模型分支。
 *
 * 三个面：
 *   1. 模型分支：`doubao / 本机豆包` 注册进 ctx.llm，支持 DSH 官方
 *      tool-call 流、附件、workspace/历史注入与 compaction；
 *   2. 工具：status / attach / probe / history / send / cloud_status /
 *      cloud_task / desktop_policy / doctor；
 *   3. 技能：注册 `doubao-cloud-computer`，让模型知道怎么用豆包云电脑。
 *
 * 不挂独立面板，也不注册客户端 bundle；模型选择本身由 DSH 原生
 * model catalog 和 dsh-composer-model-controls 共用。
 */

declare const name = "doubao-bridge";
declare const inject: string[];

declare function apply(ctx: Context, config: Config): void;

export { type BridgeStatus, type ChooseOptionResult, type ClickControlResult, type CloudStatus, Config, DESKTOP_POLICY_FILE, type DesktopMode, type DesktopPolicy, type DesktopPolicyState, DoubaoAdapter, DoubaoBridge, type DoubaoMessage, type DoubaoSnapshot, type HeadlessStatus, type NewChatResult, type OpenOptionsResult, POLICY_UI_PATH, type ProbeResult, type SendResult, type StartHeadlessOptions, type UiControl, type UiMode, type UiOption, type UiState, type UiTrigger, type WorkspaceKind, apply, createDesktopPolicy, createTools, doctor, findChromium, findDoubaoExe, getHeadlessStatus, headlessStatus, inject, isDesktopMode, launchDoubao, listDoubaoProcesses, name, quitDoubao, readWorkspacePolicy, startHeadlessDoubao, stopHeadlessDoubao, writeWorkspacePolicy };
