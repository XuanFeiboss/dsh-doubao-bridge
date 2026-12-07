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
    private state;
    constructor(config: Config, log?: (message: string) => void);
    get status(): BridgeStatus;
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

export { type BridgeStatus, type CloudStatus, Config, DESKTOP_POLICY_FILE, type DesktopMode, type DesktopPolicy, type DesktopPolicyState, DoubaoAdapter, DoubaoBridge, type DoubaoMessage, type DoubaoSnapshot, POLICY_UI_PATH, type ProbeResult, type SendResult, apply, createDesktopPolicy, createTools, inject, isDesktopMode, name, readWorkspacePolicy, writeWorkspacePolicy };
