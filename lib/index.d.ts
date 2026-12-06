import { Context } from '@deepseek-ai/cordis';
import z from '@deepseek-ai/schemastery';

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
    private state;
    constructor(config: Config, log?: (message: string) => void);
    get status(): BridgeStatus;
    get connected(): boolean;
    /** 尝试连接并注入；已连接时直接返回当前状态。 */
    attach(port?: number): Promise<BridgeStatus>;
    detach(): Promise<void>;
    /** 拉一次页面快照并更新状态。 */
    refresh(): Promise<BridgeStatus>;
    probe(): Promise<ProbeResult>;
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
    }): Promise<SendResult>;
    /** 提供端口诊断，不建立连接。 */
    diagnosePort(port?: number): Promise<{
        ok: boolean;
        version?: Record<string, unknown>;
        targets?: CdpTarget[];
        error?: string;
    }>;
}

/**
 * dsh-doubao-bridge —— 把豆包客户端接进 DeepSeek Harness。
 *
 * 三个面：
 *   1. CDP 注入：连上豆包页面，注入桥接脚本，抓消息、填输入、点发送；
 *   2. 工具：doubao_status / attach / probe / history / send / doctor；
 *   3. Web 面板：SSE 实时镜像 + 输入框，和豆包双向同步。
 */

declare const name = "doubao-bridge";
declare const inject: string[];

declare function apply(ctx: Context, config: Config): void;

export { type BridgeStatus, Config, DoubaoBridge, type DoubaoMessage, type DoubaoSnapshot, type ProbeResult, type SendResult, apply, inject, name };
