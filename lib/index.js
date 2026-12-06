// src/config.ts
import z from "@deepseek-ai/schemastery";
var Config = z.object({
  enabled: z.boolean().default(true).description("\u603B\u5F00\u5173\uFF1A\u5173\u95ED\u540E\u4E0D\u6CE8\u518C\u6A21\u578B\u5206\u652F\u4E0E\u5DE5\u5177"),
  cdpPort: z.number().default(9333).min(1024).max(65535).description("\u8C46\u5305\u5BA2\u6237\u7AEF\u7684 Chrome DevTools \u8C03\u8BD5\u7AEF\u53E3"),
  autoAttach: z.boolean().default(true).description("\u63D2\u4EF6\u542F\u52A8\u65F6\u81EA\u52A8\u5C1D\u8BD5\u8FDE\u63A5\u8C46\u5305\u9875\u9762"),
  pollMs: z.number().default(1e3).min(200).max(1e4).description("\u9875\u9762\u5FEB\u7167\u8F6E\u8BE2\u95F4\u9694\uFF08\u6BEB\u79D2\uFF09"),
  maxMessages: z.number().default(200).min(20).max(2e3).description("\u5185\u5B58\u4E2D\u4FDD\u7559\u7684\u6700\u5927\u6D88\u606F\u6761\u6570"),
  waitTimeoutMs: z.number().default(12e4).min(5e3).max(6e5).description("doubao_send \u7B49\u5F85\u56DE\u590D\u7684\u9ED8\u8BA4\u8D85\u65F6\uFF08\u6BEB\u79D2\uFF09"),
  selectors: z.object({
    message: z.string().default("").description("\u6D88\u606F\u6B63\u6587\u8282\u70B9\u9009\u62E9\u5668\uFF0C\u7559\u7A7A\u81EA\u52A8\u63A2\u6D4B"),
    userMessage: z.string().default("").description("\u7528\u6237\u6D88\u606F\u5BB9\u5668\u9009\u62E9\u5668\uFF0C\u7559\u7A7A\u6309\u89D2\u8272/\u4F4D\u7F6E\u5224\u65AD"),
    input: z.string().default("").description("\u8F93\u5165\u6846\u9009\u62E9\u5668\uFF0C\u7559\u7A7A\u81EA\u52A8\u63A2\u6D4B"),
    send: z.string().default("").description("\u53D1\u9001\u6309\u94AE\u9009\u62E9\u5668\uFF0C\u7559\u7A7A\u81EA\u52A8\u63A2\u6D4B")
  }).default({ message: "", userMessage: "", input: "", send: "" }),
  debug: z.boolean().default(false).description("\u8F93\u51FA\u8FDE\u63A5\u4E0E\u89E3\u6790\u8BCA\u65AD\u65E5\u5FD7")
});

// src/adapter.ts
import {
  LlmAdapter,
  LlmError
} from "@deepseek-ai/dsh-llm";
var PROVIDER = "doubao";
var MODEL = "doubao-web";
var sleep = async (ms) => await new Promise((resolve) => setTimeout(resolve, ms));
function latestUserText(messages, onlyRealUser = true) {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (message === void 0 || message.role !== "user") continue;
    const source = "source" in message ? message.source : void 0;
    if (onlyRealUser && source !== void 0 && source.kind !== "user") continue;
    const text2 = message.content.filter((block) => block.type === "text").map((block) => block.text).join("\n").trim();
    if (text2 !== "") return text2;
  }
  return "";
}
function estimateTokens(text2) {
  return Math.max(1, Math.ceil(text2.length / 2));
}
function titleFromPrompt(prompt) {
  const json = prompt.match(/\[[\s\S]*\]/);
  if (json !== null) {
    try {
      const parsed = JSON.parse(json[0]);
      const first = parsed.find((item) => typeof item.text === "string");
      if (first !== void 0 && typeof first.text === "string" && first.text.trim() !== "") {
        return first.text.trim().replace(/\s+/g, " ").slice(0, 24);
      }
    } catch {
    }
  }
  const compact = prompt.replace(/\s+/g, " ").trim();
  return compact === "" ? "\u8C46\u5305\u5BF9\u8BDD" : compact.slice(-24);
}
async function* titleStream(options) {
  const title = titleFromPrompt(latestUserText(options.messages, false));
  yield { type: "block-start", index: 0, blockType: "text" };
  yield { type: "text-delta", index: 0, text: title };
  yield { type: "block-end", index: 0, block: { type: "text", text: title } };
  yield { type: "usage", usage: { inputTokens: 1, outputTokens: estimateTokens(title) } };
  yield { type: "finish", reason: { kind: "stop" } };
}
var DoubaoAdapter = class extends LlmAdapter {
  constructor(bridge) {
    super();
    this.bridge = bridge;
  }
  bridge;
  providerInfo(provider) {
    return { id: provider, name: "\u8C46\u5305" };
  }
  async listModels(provider) {
    return [{
      provider,
      id: MODEL,
      name: "\u672C\u673A\u8C46\u5305",
      description: "CDP \u6865\u63A5\u5F53\u524D\u8C46\u5305\u4F1A\u8BDD\uFF1B\u7EAF\u6587\u672C\u5BF9\u8BDD\uFF0C\u4E0D\u652F\u6301\u5DE5\u5177\u8C03\u7528",
      inputModalities: ["text"],
      badge: { text: "\u672C\u673A", tone: "info" }
    }];
  }
  async resolveModel(provider, model) {
    return {
      provider,
      id: model,
      name: model === MODEL ? "\u672C\u673A\u8C46\u5305" : model,
      description: "CDP \u6865\u63A5\u5F53\u524D\u8C46\u5305\u4F1A\u8BDD\uFF1B\u7EAF\u6587\u672C\u5BF9\u8BDD\uFF0C\u4E0D\u652F\u6301\u5DE5\u5177\u8C03\u7528",
      inputModalities: ["text"],
      context: { contextWindow: 32e3 }
    };
  }
  async *stream(options) {
    if (options.provider !== PROVIDER) {
      throw new LlmError(`\u8C46\u5305\u9002\u914D\u5668\u53EA\u63A5\u53D7 provider=${PROVIDER}`, "INVALID_REQUEST");
    }
    if (options.purpose === "session-title") {
      yield* titleStream(options);
      return;
    }
    if (options.purpose !== void 0) {
      throw new LlmError(`\u8C46\u5305\u6A21\u578B\u5206\u652F\u4E0D\u652F\u6301 ${options.purpose} \u8F85\u52A9\u8BF7\u6C42\uFF1B\u8BF7\u5207\u56DE\u539F\u751F\u6A21\u578B`, "MODEL_UNSUPPORTED");
    }
    const text2 = latestUserText(options.messages);
    if (text2 === "") {
      throw new LlmError("\u8C46\u5305\u5206\u652F\u9700\u8981\u81F3\u5C11\u4E00\u6761\u6587\u672C\u7528\u6237\u6D88\u606F", "INVALID_REQUEST");
    }
    const status = this.bridge.connected ? this.bridge.status : await this.bridge.attach();
    if (!status.connected) {
      throw new LlmError(`\u8C46\u5305\u672A\u8FDE\u63A5\uFF1A${status.lastError === "" ? "\u8BF7\u5148\u7528\u8C03\u8BD5\u7AEF\u53E3\u542F\u52A8\u8C46\u5305" : status.lastError}`, "SERVER");
    }
    let emitted = "";
    let final = "";
    let failure;
    let done = false;
    const pending = [];
    const sending = this.bridge.send(text2, {
      wait: true,
      onUpdate: (reply) => {
        pending.push(reply);
      }
    }).then((result) => {
      final = result.reply;
      if (!result.ok && result.reply === "") {
        failure = new LlmError((result.error ?? "") === "" ? "\u8C46\u5305\u6CA1\u6709\u8FD4\u56DE\u5185\u5BB9" : result.error, "SERVER");
      }
    }).catch((error) => {
      failure = error;
    }).finally(() => {
      done = true;
    });
    yield { type: "block-start", index: 0, blockType: "text" };
    while (!done || pending.length > 0) {
      if (options.signal?.aborted === true) {
        failure = new LlmError("\u8C46\u5305\u8BF7\u6C42\u5DF2\u53D6\u6D88", "ABORTED");
        break;
      }
      if (pending.length === 0) {
        await sleep(100);
        continue;
      }
      const reply = pending.shift();
      if (reply.length > emitted.length) {
        const delta = reply.slice(emitted.length);
        emitted = reply;
        yield { type: "text-delta", index: 0, text: delta };
      }
    }
    if (failure === void 0) await sending;
    if (options.signal?.aborted === true) {
      throw new LlmError("\u8C46\u5305\u8BF7\u6C42\u5DF2\u53D6\u6D88", "ABORTED");
    }
    if (failure !== void 0) throw failure;
    if (final.length > emitted.length) {
      yield { type: "text-delta", index: 0, text: final.slice(emitted.length) };
      emitted = final;
    }
    if (emitted === "") {
      throw new LlmError("\u8C46\u5305\u6CA1\u6709\u8FD4\u56DE\u5185\u5BB9", "EMPTY_RESPONSE");
    }
    yield { type: "block-end", index: 0, block: { type: "text", text: emitted } };
    yield { type: "usage", usage: { inputTokens: estimateTokens(text2), outputTokens: estimateTokens(emitted) } };
    yield { type: "finish", reason: { kind: "stop" } };
  }
};

// src/bridge/injected.ts
function buildBridgeScript(cfg) {
  return `(${bridgeMain.toString()})(${JSON.stringify(cfg)});`;
}
function bridgeMain(CFG) {
  const VERSION = 2;
  const w = window;
  if (w.__DSH_DOUBAO__ !== void 0 && w.__DSH_DOUBAO__.version === VERSION) {
    w.__DSH_DOUBAO__.configure(CFG);
    return;
  }
  let cfg = CFG;
  let revision = 1;
  const norm = (value) => String(value ?? "").replace(/\u200b/g, "").replace(/\r\n?/g, "\n").replace(/\n{3,}/g, "\n\n").replace(/[ \t]+\n/g, "\n").trim();
  const qsa = (sel) => {
    if (sel === "") return [];
    try {
      return Array.from(document.querySelectorAll(sel));
    } catch {
      return [];
    }
  };
  const visible = (el) => {
    if (el === null || !el.isConnected) return false;
    const rect = el.getBoundingClientRect();
    if (rect.width < 2 || rect.height < 2) return false;
    const style = window.getComputedStyle(el);
    return style.display !== "none" && style.visibility !== "hidden" && Number(style.opacity) !== 0;
  };
  const blobOf = (el) => {
    let cls = "";
    try {
      cls = typeof el.className === "string" ? el.className : String(el.className?.baseVal ?? "");
    } catch {
      cls = "";
    }
    const tid = el.getAttribute?.("data-testid") ?? "";
    const role = el.getAttribute?.("data-role") ?? "";
    return `${cls} ${el.id} ${tid} ${role}`.toLowerCase();
  };
  const USER_RE = /(send[\s_-]?message|message[\s_-]?send|user[\s_-]?message|message[\s_-]?user|chat[\s_-]?user|user[\s_-]?bubble|human[\s_-]?message|question[\s_-]?content)/;
  const AI_RE = /(assistant|answer[\s_-]?content|receive[\s_-]?message|message[\s_-]?receive|ai[\s_-]?message|message[\s_-]?ai|bot[\s_-]?message|markdown[\s_-]?body|response[\s_-]?content)/;
  const roleOf = (el) => {
    let node = el;
    let depth = 0;
    while (node !== null && depth < 14) {
      const blob = blobOf(node);
      if (cfg.userMessage !== "") {
        try {
          if (node.matches(cfg.userMessage)) return "user";
        } catch {
        }
      }
      if (USER_RE.test(blob)) return "user";
      if (AI_RE.test(blob)) return "assistant";
      node = node.parentElement;
      depth += 1;
    }
    const rect = el.getBoundingClientRect();
    const vw = window.innerWidth || document.documentElement.clientWidth || 0;
    if (rect.width > 0 && rect.width < vw * 0.72 && rect.left > vw * 0.26) return "user";
    return "assistant";
  };
  const messageNodes = () => {
    const pick = (sel) => qsa(sel).filter(visible);
    let list = [];
    if (cfg.message !== "") list = pick(cfg.message);
    if (list.length === 0) list = pick('[data-testid="message_text_content"]');
    if (list.length === 0) list = pick('[data-testid*="message_text" i]');
    if (list.length === 0) list = pick('[data-testid*="message-content" i]');
    if (list.length === 0) {
      const main = document.querySelector('[data-testid="chat_route_layout"] main') ?? document.querySelector("main");
      if (main !== null) list = Array.from(main.querySelectorAll('[class*="markdown" i]'));
      list = list.filter(visible);
    }
    const set = new Set(list);
    return list.filter((el) => {
      let p = el.parentElement;
      while (p !== null) {
        if (set.has(p)) return false;
        p = p.parentElement;
      }
      return true;
    });
  };
  const isStreaming = () => {
    const selectors = [
      '[data-testid="stop-button"]',
      'button[aria-label*="\u505C\u6B62"]',
      'button[aria-label*="Stop" i]',
      '[class*="stop-generat" i]'
    ];
    for (const sel of selectors) {
      if (qsa(sel).some(visible)) return true;
    }
    return false;
  };
  const findInput = () => {
    const selectors = [
      cfg.input,
      '[data-testid="chat_input_input"] .tiptap.ProseMirror',
      ".tiptap.ProseMirror",
      '[data-testid="chat_input"] [contenteditable="true"]',
      '[contenteditable="true"][role="textbox"]',
      '[contenteditable="true"]',
      "textarea"
    ];
    for (const sel of selectors) {
      if (sel === "") continue;
      const el = qsa(sel).find(visible);
      if (el !== void 0) return el;
    }
    return null;
  };
  const findSend = () => {
    const selectors = [
      cfg.send,
      "#flow-end-msg-send",
      "#flow-end-msg-send *",
      '[data-testid="send-button"]',
      'button[aria-label*="\u53D1\u9001"]',
      'button[aria-label*="Send" i]',
      'button[type="submit"]'
    ];
    for (const sel of selectors) {
      if (sel === "") continue;
      const list = qsa(sel).filter((el) => {
        if (!visible(el)) return false;
        if (el instanceof HTMLButtonElement && el.disabled) return false;
        if (el.getAttribute("aria-disabled") === "true") return false;
        return true;
      });
      if (list.length > 0) return list[list.length - 1] ?? null;
    }
    return null;
  };
  const focusInput = () => {
    const el = findInput();
    if (el === null) return { ok: false, error: "INPUT_NOT_FOUND" };
    el.scrollIntoView({ block: "center" });
    el.focus();
    try {
      el.click();
    } catch {
    }
    if (el instanceof HTMLTextAreaElement || el instanceof HTMLInputElement) {
      el.select();
    } else {
      const selection = window.getSelection();
      if (selection !== null) {
        const range = document.createRange();
        range.selectNodeContents(el);
        selection.removeAllRanges();
        selection.addRange(range);
        document.execCommand("delete");
      }
    }
    return { ok: true, tag: el.tagName, cls: blobOf(el).slice(0, 160) };
  };
  const inputText = () => {
    const el = findInput();
    if (el === null) return "";
    if (el instanceof HTMLTextAreaElement || el instanceof HTMLInputElement) return norm(el.value);
    return norm(el.innerText);
  };
  const fill = async (text2) => {
    const focused = focusInput();
    if (focused.ok !== true) return focused;
    const el = findInput();
    if (el === null) return { ok: false, error: "INPUT_NOT_FOUND" };
    await new Promise((resolve) => setTimeout(resolve, 60));
    if (el instanceof HTMLTextAreaElement || el instanceof HTMLInputElement) {
      const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
      setter?.call(el, text2);
      el.dispatchEvent(new Event("input", { bubbles: true }));
      el.dispatchEvent(new Event("change", { bubbles: true }));
    } else {
      const ok = document.execCommand("insertText", false, text2);
      if (ok !== true || norm(el.innerText) === "") {
        el.textContent = text2;
        el.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: text2 }));
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 80));
    return { ok: inputText() !== "", text: inputText().slice(0, 200), tag: el.tagName };
  };
  const submit = () => {
    const btn = findSend();
    if (btn !== null) {
      btn.click();
      return { ok: true, via: "button", cls: blobOf(btn).slice(0, 120) };
    }
    const el = findInput();
    if (el !== null) {
      const options = { key: "Enter", code: "Enter", keyCode: 13, which: 13, bubbles: true, cancelable: true };
      el.dispatchEvent(new KeyboardEvent("keydown", options));
      el.dispatchEvent(new KeyboardEvent("keypress", options));
      el.dispatchEvent(new KeyboardEvent("keyup", options));
      return { ok: true, via: "enter" };
    }
    return { ok: false, error: "SEND_NOT_FOUND" };
  };
  const snapshot = () => {
    const nodes = messageNodes();
    const messages = [];
    nodes.forEach((el, index) => {
      const text2 = norm(el.innerText ?? el.textContent ?? "");
      if (text2 === "") return;
      messages.push({ id: `m${index}`, role: roleOf(el), text: text2 });
    });
    return {
      ok: true,
      url: location.href,
      title: document.title,
      messages,
      streaming: isStreaming(),
      inputReady: findInput() !== null,
      sendReady: findSend() !== null,
      revision
    };
  };
  const probe = () => {
    const count = (sel) => {
      try {
        return document.querySelectorAll(sel).length;
      } catch {
        return -1;
      }
    };
    const describe = (el) => {
      if (el === null) return null;
      const rect = el.getBoundingClientRect();
      return {
        tag: el.tagName,
        id: el.id,
        cls: String(el.className).slice(0, 200),
        testid: el.getAttribute("data-testid"),
        aria: el.getAttribute("aria-label"),
        text: norm(el.innerText).slice(0, 120),
        rect: { x: Math.round(rect.x), y: Math.round(rect.y), w: Math.round(rect.width), h: Math.round(rect.height) }
      };
    };
    const nodes = messageNodes();
    const samples = nodes.slice(-5).map((el) => ({
      role: roleOf(el),
      ...describe(el)
    }));
    const buttons = Array.from(document.querySelectorAll("button"));
    const sendCandidates = buttons.filter((btn) => visible(btn)).filter((btn) => /send|发送/i.test(`${btn.getAttribute("aria-label") ?? ""} ${btn.id} ${String(btn.className)}`)).slice(0, 8).map((btn) => describe(btn));
    return {
      ok: true,
      url: location.href,
      title: document.title,
      input: describe(findInput()),
      send: describe(findSend()),
      sendCandidates,
      counts: {
        message_nodes: nodes.length,
        message_text_content: count('[data-testid="message_text_content"]'),
        message_testid_any: count('[data-testid*="message" i]'),
        message_class_any: count('[class*="message" i]'),
        markdown_class_any: count('[class*="markdown" i]'),
        contenteditable: count('[contenteditable="true"]'),
        textarea: count("textarea"),
        buttons: count("button")
      },
      testIds: Array.from(new Set(Array.from(document.querySelectorAll("[data-testid]")).map((el) => el.getAttribute("data-testid") ?? ""))).filter((id) => /message|chat|input|send/i.test(id)).slice(0, 60),
      samples
    };
  };
  const configure = (next) => {
    cfg = next;
    revision += 1;
  };
  const observer = new MutationObserver(() => {
    revision += 1;
  });
  const start = () => {
    if (document.body !== null) {
      observer.observe(document.body, { childList: true, subtree: true, characterData: true });
    } else {
      window.setTimeout(start, 300);
    }
  };
  start();
  w.__DSH_DOUBAO__ = {
    version: VERSION,
    configure,
    snapshot,
    probe,
    focusInput,
    fill,
    submit,
    inputText
  };
}

// src/bridge/cdp.ts
var CdpClient = class _CdpClient {
  ws;
  nextId = 1;
  pending = /* @__PURE__ */ new Map();
  closed = false;
  constructor(ws) {
    this.ws = ws;
    ws.addEventListener("message", (event) => {
      const raw = typeof event.data === "string" ? event.data : Buffer.from(event.data).toString("utf8");
      let frame;
      try {
        frame = JSON.parse(raw);
      } catch {
        return;
      }
      if (typeof frame.id !== "number") return;
      const call = this.pending.get(frame.id);
      if (call === void 0) return;
      this.pending.delete(frame.id);
      clearTimeout(call.timer);
      if (frame.error !== void 0) {
        call.reject(new Error(`CDP ${String(frame.error.message ?? "error")}${frame.error.data === void 0 ? "" : `: ${frame.error.data}`}`));
      } else {
        call.resolve(frame.result);
      }
    });
    ws.addEventListener("close", () => {
      this.closed = true;
      for (const [, call] of this.pending) {
        clearTimeout(call.timer);
        call.reject(new Error("CDP connection closed"));
      }
      this.pending.clear();
    });
    ws.addEventListener("error", () => {
    });
  }
  static async connect(wsUrl, timeoutMs = 1e4) {
    const ws = new WebSocket(wsUrl);
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        try {
          ws.close();
        } catch {
        }
        reject(new Error(`CDP WebSocket \u8FDE\u63A5\u8D85\u65F6\uFF08${timeoutMs}ms\uFF09`));
      }, timeoutMs);
      ws.addEventListener("open", () => {
        clearTimeout(timer);
        resolve();
      }, { once: true });
      ws.addEventListener("error", () => {
        clearTimeout(timer);
        reject(new Error("CDP WebSocket \u8FDE\u63A5\u5931\u8D25"));
      }, { once: true });
    });
    return new _CdpClient(ws);
  }
  get isClosed() {
    return this.closed;
  }
  async send(method, params = {}, timeoutMs = 2e4) {
    if (this.closed) throw new Error("CDP \u8FDE\u63A5\u5DF2\u5173\u95ED");
    const id = this.nextId++;
    const payload = JSON.stringify({ id, method, params });
    return await new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`CDP ${method} \u8D85\u65F6\uFF08${timeoutMs}ms\uFF09`));
      }, timeoutMs);
      this.pending.set(id, {
        resolve: (value) => {
          resolve(value);
        },
        reject,
        timer
      });
      try {
        this.ws.send(payload);
      } catch (error) {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(error instanceof Error ? error : new Error(String(error)));
      }
    });
  }
  /** 在页面主世界求值，按值返回；异常会变成 rejection。 */
  async evaluate(expression, timeoutMs = 2e4) {
    const result = await this.send("Runtime.evaluate", {
      expression,
      awaitPromise: true,
      returnByValue: true,
      userGesture: true
    }, timeoutMs);
    if (result.exceptionDetails !== void 0) {
      const detail = result.exceptionDetails.exception?.description ?? result.exceptionDetails.text ?? "\u9875\u9762\u811A\u672C\u5F02\u5E38";
      throw new Error(detail.slice(0, 600));
    }
    return result.result?.value;
  }
  close() {
    this.closed = true;
    try {
      this.ws.close();
    } catch {
    }
  }
};
async function listCdpTargets(port, timeoutMs = 2500) {
  const response = await fetch(`http://127.0.0.1:${String(port)}/json/list`, {
    signal: AbortSignal.timeout(timeoutMs)
  });
  if (!response.ok) throw new Error(`CDP /json/list \u8FD4\u56DE HTTP ${String(response.status)}`);
  const data = await response.json();
  return Array.isArray(data) ? data : [];
}
async function cdpVersion(port, timeoutMs = 1500) {
  try {
    const response = await fetch(`http://127.0.0.1:${String(port)}/json/version`, {
      signal: AbortSignal.timeout(timeoutMs)
    });
    if (!response.ok) return void 0;
    return await response.json();
  } catch {
    return void 0;
  }
}
function pickDoubaoTarget(targets) {
  const pages = targets.filter((target) => target.type === "page" && typeof target.webSocketDebuggerUrl === "string");
  const score = (target) => {
    const text2 = `${target.url} ${target.title}`.toLowerCase();
    let value = 0;
    if (text2.includes("doubao")) value += 10;
    if (text2.includes("\u8C46\u5305")) value += 10;
    if (text2.includes("flow")) value += 3;
    if (text2.startsWith("devtools://")) value -= 100;
    if (text2.includes("chrome://")) value -= 50;
    return value;
  };
  return pages.sort((a, b) => score(b) - score(a))[0];
}

// src/bridge/manager.ts
var DoubaoBridge = class {
  cdp = null;
  target = null;
  config;
  log;
  state = {
    connected: false,
    port: 0,
    pageUrl: "",
    pageTitle: "",
    rev: 0,
    updatedAt: 0,
    streaming: false,
    inputReady: false,
    sendReady: false,
    messages: [],
    lastError: "",
    attachedAt: 0
  };
  constructor(config, log = () => {
  }) {
    this.config = config;
    this.log = log;
  }
  get status() {
    return { ...this.state, messages: [...this.state.messages] };
  }
  get connected() {
    return this.state.connected && this.cdp !== null && !this.cdp.isClosed;
  }
  /** 尝试连接并注入；已连接时直接返回当前状态。 */
  async attach(port = this.config.cdpPort) {
    if (this.connected && this.state.port === port) return this.status;
    await this.detach();
    try {
      let targets = await listCdpTargets(port);
      let target = pickDoubaoTarget(targets);
      const deadline = Date.now() + 1e4;
      while (Date.now() < deadline) {
        const looksDoubao = target !== void 0 && /doubao|豆包/i.test(`${target.url} ${target.title}`);
        if (looksDoubao) break;
        this.log(`[doubao-bridge] waiting target: ${targets.filter((item) => item.type === "page").map((item) => item.url).join(" | ")}`);
        await new Promise((resolve) => setTimeout(resolve, 400));
        targets = await listCdpTargets(port);
        target = pickDoubaoTarget(targets);
      }
      if (target === void 0 || target.webSocketDebuggerUrl === void 0) {
        throw new Error(`\u7AEF\u53E3 ${String(port)} \u4E0A\u6CA1\u6709\u627E\u5230\u8C46\u5305\u9875\u9762\uFF1B\u5F53\u524D ${String(targets.length)} \u4E2A target`);
      }
      const cdp = await CdpClient.connect(target.webSocketDebuggerUrl);
      await cdp.send("Runtime.enable");
      const waitDeadline = Date.now() + 15e3;
      while (Date.now() < waitDeadline) {
        const doc = await cdp.evaluate("({ href: location.href, ready: document.readyState })").catch(() => void 0);
        if (doc?.href !== void 0 && doc.href !== "about:blank" && doc.ready !== "loading") break;
        await new Promise((resolve) => setTimeout(resolve, 350));
      }
      const script = buildBridgeScript(this.config.selectors);
      await cdp.evaluate(script);
      let version = await cdp.evaluate("window.__DSH_DOUBAO__ && window.__DSH_DOUBAO__.version");
      if (version === void 0) {
        await new Promise((resolve) => setTimeout(resolve, 600));
        await cdp.evaluate(script);
        version = await cdp.evaluate("window.__DSH_DOUBAO__ && window.__DSH_DOUBAO__.version");
      }
      if (version === void 0) throw new Error("\u6CE8\u5165\u811A\u672C\u672A\u751F\u6548\uFF1A\u9875\u9762\u91CC\u627E\u4E0D\u5230 __DSH_DOUBAO__");
      const inputDeadline = Date.now() + 25e3;
      while (Date.now() < inputDeadline) {
        const mounted = await cdp.evaluate('!!document.querySelector(".tiptap.ProseMirror, textarea, [contenteditable="true"]")').catch(() => false);
        if (mounted) break;
        await new Promise((resolve) => setTimeout(resolve, 500));
      }
      const liveUrl = await cdp.evaluate("location.href").catch(() => target.url);
      const liveTitle = await cdp.evaluate("document.title").catch(() => target.title);
      this.cdp = cdp;
      this.target = target;
      this.state = {
        ...this.state,
        connected: true,
        port,
        pageUrl: liveUrl,
        pageTitle: liveTitle,
        lastError: "",
        attachedAt: Date.now()
      };
      this.log(`[doubao-bridge] attached ${liveUrl} via :${String(port)} (bridge v${String(version)})`);
      await this.refresh();
      return this.status;
    } catch (error) {
      this.state = {
        ...this.state,
        connected: false,
        port,
        lastError: error instanceof Error ? error.message : String(error)
      };
      return this.status;
    }
  }
  async detach() {
    if (this.cdp !== null) {
      try {
        await this.cdp.evaluate("window.__DSH_DOUBAO__ && (window.__DSH_DOUBAO__.version = 0)");
      } catch {
      }
      this.cdp.close();
    }
    this.cdp = null;
    this.target = null;
    this.state = { ...this.state, connected: false, attachedAt: 0 };
  }
  /** 拉一次页面快照并更新状态。 */
  async refresh() {
    if (this.cdp === null) return this.status;
    try {
      let raw;
      try {
        raw = await this.cdp.evaluate("window.__DSH_DOUBAO__.snapshot()");
      } catch (error) {
        const version = await this.cdp.evaluate("window.__DSH_DOUBAO__ && window.__DSH_DOUBAO__.version").catch(() => void 0);
        if (version !== void 0) throw error;
        await this.cdp.evaluate(buildBridgeScript(this.config.selectors));
        raw = await this.cdp.evaluate("window.__DSH_DOUBAO__.snapshot()");
      }
      const messages = Array.isArray(raw.messages) ? raw.messages.slice(-this.config.maxMessages) : [];
      const changed = messages.length !== this.state.messages.length || messages.some((message, index) => {
        const previous = this.state.messages[index];
        return previous === void 0 || previous.text !== message.text || previous.role !== message.role;
      });
      this.state = {
        ...this.state,
        connected: true,
        pageUrl: typeof raw.url === "string" ? raw.url : this.state.pageUrl,
        pageTitle: typeof raw.title === "string" ? raw.title : this.state.pageTitle,
        streaming: raw.streaming === true,
        inputReady: raw.inputReady === true,
        sendReady: raw.sendReady === true,
        messages,
        rev: changed ? this.state.rev + 1 : this.state.rev,
        updatedAt: Date.now(),
        lastError: raw.ok === false ? String(raw.error ?? "snapshot failed") : ""
      };
    } catch (error) {
      this.state = {
        ...this.state,
        connected: false,
        lastError: error instanceof Error ? error.message : String(error)
      };
    }
    return this.status;
  }
  async probe() {
    if (this.cdp === null) {
      const status = await this.attach();
      if (!status.connected) return { ok: false, error: status.lastError };
    }
    try {
      return await this.cdp.evaluate("window.__DSH_DOUBAO__.probe()");
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) };
    }
  }
  /** 填写输入框；先走页面内 execCommand，失败再用 CDP Input.insertText。 */
  async fill(text2) {
    if (this.cdp === null) return { ok: false, method: "none", error: "\u672A\u8FDE\u63A5\u8C46\u5305\u9875\u9762" };
    try {
      const result = await this.cdp.evaluate(
        `window.__DSH_DOUBAO__.fill(${JSON.stringify(text2)})`
      );
      if (result?.ok === true) return { ok: true, method: "execCommand" };
      const focus = await this.cdp.evaluate("window.__DSH_DOUBAO__.focusInput()");
      if (focus?.ok !== true) return { ok: false, method: "none", error: focus?.error ?? result?.error ?? "INPUT_NOT_FOUND" };
      await this.cdp.send("Input.insertText", { text: text2 });
      const current = await this.cdp.evaluate("window.__DSH_DOUBAO__.inputText()");
      if (current.trim() === "") return { ok: false, method: "insertText", error: "\u8F93\u5165\u6846\u4ECD\u4E3A\u7A7A" };
      return { ok: true, method: "insertText" };
    } catch (error) {
      return { ok: false, method: "none", error: error instanceof Error ? error.message : String(error) };
    }
  }
  /** 提交当前输入（发送按钮优先，回退 Enter）。 */
  async submit() {
    if (this.cdp === null) return { ok: false, error: "\u672A\u8FDE\u63A5\u8C46\u5305\u9875\u9762" };
    try {
      const result = await this.cdp.evaluate("window.__DSH_DOUBAO__.submit()");
      if (result?.ok === true) return { ok: true, via: result.via };
      return { ok: false, error: result?.error ?? "SEND_NOT_FOUND" };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) };
    }
  }
  /**
   * 发一条消息并等待豆包回复。
   * 以“发送前的消息条数”为基线，等新的 assistant 消息出现且连续两次不变。
   */
  async send(text2, options = {}) {
    const wait = options.wait !== false;
    const timeoutMs = options.timeoutMs ?? this.config.waitTimeoutMs;
    if (!this.connected) {
      const status = await this.attach();
      if (!status.connected) {
        return { ok: false, sent: false, reply: "", waitedMs: 0, error: status.lastError };
      }
    }
    const before = await this.refresh();
    const baseline = before.messages.length;
    const filled = await this.fill(text2);
    if (!filled.ok) return { ok: false, sent: false, reply: "", waitedMs: 0, error: filled.error ?? "\u586B\u5199\u5931\u8D25" };
    await new Promise((resolve) => setTimeout(resolve, 120));
    const submitted = await this.submit();
    if (!submitted.ok) return { ok: false, sent: false, reply: "", waitedMs: 0, error: submitted.error ?? "\u53D1\u9001\u5931\u8D25" };
    if (!wait) return { ok: true, sent: true, reply: "", waitedMs: 0, via: submitted.via };
    const started = Date.now();
    let lastText = "";
    let stable = 0;
    let sawNew = false;
    while (Date.now() - started < timeoutMs) {
      await new Promise((resolve) => setTimeout(resolve, 700));
      const snapshot = await this.refresh();
      if (!snapshot.connected) break;
      const newMessages = snapshot.messages.slice(baseline);
      const assistant = [...newMessages].reverse().find((message) => message.role === "assistant");
      if (assistant !== void 0 && assistant.text !== "") {
        sawNew = true;
        if (assistant.text === lastText && snapshot.streaming === false) {
          stable += 1;
        } else {
          stable = 0;
          if (assistant.text !== lastText) options.onUpdate?.(assistant.text, snapshot.streaming);
          lastText = assistant.text;
        }
        if (stable >= 2) {
          options.onUpdate?.(assistant.text, false);
          return { ok: true, sent: true, reply: assistant.text, waitedMs: Date.now() - started, via: submitted.via };
        }
      }
    }
    options.onUpdate?.(lastText, false);
    return {
      ok: sawNew,
      sent: true,
      reply: lastText,
      waitedMs: Date.now() - started,
      via: submitted.via,
      error: sawNew ? "\u7B49\u5F85\u56DE\u590D\u8D85\u65F6\uFF0C\u5DF2\u8FD4\u56DE\u5F53\u524D\u6700\u540E\u4E00\u6BB5\u5185\u5BB9" : "\u7B49\u5F85\u56DE\u590D\u8D85\u65F6\uFF0C\u6CA1\u6709\u68C0\u6D4B\u5230\u65B0\u7684\u56DE\u590D"
    };
  }
  /** 提供端口诊断，不建立连接。 */
  async diagnosePort(port = this.config.cdpPort) {
    const version = await cdpVersion(port);
    if (version === void 0) return { ok: false, error: `127.0.0.1:${String(port)} \u4E0D\u662F\u53EF\u7528\u7684 CDP \u7AEF\u53E3` };
    try {
      const targets = await listCdpTargets(port);
      return { ok: true, version, targets };
    } catch (error) {
      return { ok: false, version, error: error instanceof Error ? error.message : String(error) };
    }
  }
};

// src/tools.ts
import { defineTool } from "@deepseek-ai/dsh-tools";

// src/system.ts
import { execFile } from "child_process";
import { existsSync, readdirSync } from "fs";
import { join } from "path";
import { promisify } from "util";
var execFileAsync = promisify(execFile);
async function listDoubaoProcesses() {
  if (process.platform === "win32") {
    try {
      const { stdout } = await execFileAsync("tasklist", ["/FO", "CSV", "/NH"], { maxBuffer: 8 * 1024 * 1024 });
      return stdout.split(/\r?\n/).map((line) => line.trim()).filter((line) => line !== "").map((line) => {
        const cells = line.split('","').map((cell) => cell.replace(/^"|"$/g, ""));
        return { pid: Number(cells[1] ?? 0), name: cells[0] ?? "", command: "" };
      }).filter((item) => /doubao/i.test(item.name));
    } catch {
      return [];
    }
  }
  try {
    const { stdout } = await execFileAsync("ps", ["-eo", "pid=,comm=,args="], { maxBuffer: 8 * 1024 * 1024 });
    return stdout.split(/\r?\n/).map((line) => line.trim()).filter((line) => /doubao/i.test(line)).map((line) => {
      const match = /^(\d+)\s+(\S+)\s+(.*)$/.exec(line);
      return {
        pid: Number(match?.[1] ?? 0),
        name: match?.[2] ?? "",
        command: match?.[3] ?? ""
      };
    });
  } catch {
    return [];
  }
}
function findDoubaoExe() {
  if (process.platform !== "win32") return "";
  const local = process.env.LOCALAPPDATA ?? "";
  const candidates = [
    join(local, "Doubao", "Application", "Doubao.exe"),
    join(local, "DoubaoWork", "Application", "DoubaoWork.exe"),
    join(local, "Programs", "Doubao", "Doubao.exe"),
    join(process.env.PROGRAMFILES ?? "C:\\Program Files", "Doubao", "Doubao.exe"),
    join(process.env["PROGRAMFILES(X86)"] ?? "C:\\Program Files (x86)", "Doubao", "Doubao.exe")
  ];
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }
  const appDir = join(local, "Doubao", "Application");
  if (existsSync(appDir)) {
    try {
      const versions = readdirSync(appDir, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort().reverse();
      for (const version of versions) {
        const exe = join(appDir, version, "Doubao.exe");
        if (existsSync(exe)) return exe;
      }
    } catch {
    }
  }
  return "";
}
async function launchDoubao(port, waitMs = 25e3) {
  if (process.platform !== "win32") {
    return { ok: false, exe: "", port, error: "\u81EA\u52A8\u542F\u52A8\u53EA\u652F\u6301 Windows\uFF1B\u5176\u4ED6\u7CFB\u7EDF\u8BF7\u624B\u52A8\u4EE5\u8C03\u8BD5\u7AEF\u53E3\u542F\u52A8\u8C46\u5305" };
  }
  const existing = await listDoubaoProcesses();
  if (existing.length > 0) {
    return {
      ok: false,
      exe: findDoubaoExe(),
      port,
      error: "\u8C46\u5305\u5DF2\u7ECF\u5728\u8FD0\u884C\uFF1B\u8BF7\u5148\u5B8C\u5168\u9000\u51FA\u8C46\u5305\uFF08\u6258\u76D8\u4E5F\u9000\u51FA\uFF09\uFF0C\u518D\u8C03\u7528 doubao_attach \u7684 launch=true\uFF0C\u6216\u624B\u52A8\u5E26 --remote-debugging-port \u542F\u52A8"
    };
  }
  const exe = findDoubaoExe();
  if (exe === "") return { ok: false, exe, port, error: "\u6CA1\u6709\u627E\u5230 Doubao.exe\uFF0C\u8BF7\u5728\u914D\u7F6E\u91CC\u624B\u52A8\u6307\u5B9A\u542F\u52A8\u547D\u4EE4" };
  const { spawn } = await import("child_process");
  const child = spawn(exe, [`--remote-debugging-port=${String(port)}`, "--remote-allow-origins=*"], {
    detached: true,
    stdio: "ignore",
    windowsHide: false
  });
  child.unref();
  const started = Date.now();
  while (Date.now() - started < waitMs) {
    const version = await cdpVersion(port, 1e3);
    if (version !== void 0) return { ok: true, exe, port };
    await new Promise((resolve) => setTimeout(resolve, 800));
  }
  return { ok: false, exe, port, error: `\u5DF2\u542F\u52A8 ${exe}\uFF0C\u4F46 ${String(Math.round(waitMs / 1e3))} \u79D2\u5185\u8C03\u8BD5\u7AEF\u53E3\u6CA1\u6709\u8D77\u6765\uFF1B\u5BA2\u6237\u7AEF\u53EF\u80FD\u7981\u7528\u4E86 DevTools` };
}
async function doctor(port) {
  const processes = await listDoubaoProcesses();
  const version = await cdpVersion(port);
  let targets = [];
  if (version !== void 0) {
    try {
      targets = await listCdpTargets(port);
    } catch {
      targets = [];
    }
  }
  const portOpen = version !== void 0;
  const exePath = findDoubaoExe();
  let hint;
  if (portOpen) {
    hint = targets.some((target) => /doubao|豆包/i.test(`${target.url} ${target.title}`)) ? "\u8C03\u8BD5\u7AEF\u53E3\u53EF\u7528\uFF0C\u4E14\u627E\u5230\u4E86\u8C46\u5305\u9875\u9762\uFF1B\u53EF\u4EE5\u76F4\u63A5 doubao_attach" : "\u8C03\u8BD5\u7AEF\u53E3\u53EF\u7528\uFF0C\u4F46\u6CA1\u6709\u627E\u5230\u8C46\u5305\u9875\u9762\uFF1B\u8BF7\u786E\u8BA4\u8C46\u5305\u5DF2\u6253\u5F00\u5BF9\u8BDD\u9875";
  } else if (processes.length > 0) {
    hint = "\u8C46\u5305\u5728\u8FD0\u884C\uFF0C\u4F46\u6CA1\u6709\u5F00\u8C03\u8BD5\u7AEF\u53E3\u3002\u9700\u8981\u5B8C\u5168\u9000\u51FA\u540E\u7528 --remote-debugging-port \u91CD\u542F\uFF1B\u63D2\u4EF6\u4E0D\u4F1A\u81EA\u52A8\u6740\u8FDB\u7A0B";
  } else {
    hint = "\u8C46\u5305\u6CA1\u6709\u8FD0\u884C\uFF1B\u53EF\u4EE5\u8C03\u7528 doubao_attach\uFF08launch=true\uFF09\u5C1D\u8BD5\u5E26\u8C03\u8BD5\u7AEF\u53E3\u542F\u52A8";
  }
  return { os: process.platform, processes, exePath, portOpen, targets, hint };
}

// src/tools.ts
function text(value) {
  return [{ type: "text", text: value }];
}
function statusText(status) {
  const lines = [
    `\u8FDE\u63A5\uFF1A${status.connected ? "\u5DF2\u8FDE\u63A5" : "\u672A\u8FDE\u63A5"}`,
    `\u7AEF\u53E3\uFF1A${status.port === 0 ? "(\u672A\u8BBE\u7F6E)" : String(status.port)}`,
    `\u9875\u9762\uFF1A${status.pageTitle === "" ? "(\u672A\u77E5)" : status.pageTitle}`,
    `URL\uFF1A${status.pageUrl === "" ? "(\u672A\u77E5)" : status.pageUrl}`,
    `\u6D88\u606F\uFF1A${String(status.messages.length)} \u6761\uFF0Crev ${String(status.rev)}`,
    `\u8F93\u5165\u6846\uFF1A${status.inputReady ? "\u53EF\u7528" : "\u672A\u627E\u5230"}\uFF1B\u53D1\u9001\u6309\u94AE\uFF1A${status.sendReady ? "\u53EF\u7528" : "\u56DE\u9000 Enter"}`
  ];
  if (status.lastError !== "") lines.push(`\u6700\u8FD1\u9519\u8BEF\uFF1A${status.lastError}`);
  return lines.join("\n");
}
function messagesText(status, limit) {
  const list = status.messages.slice(-limit);
  if (list.length === 0) return "\u5F53\u524D\u9875\u9762\u6CA1\u6709\u6293\u5230\u6D88\u606F\u3002\u5148\u8FD0\u884C doubao_probe \u770B\u9009\u62E9\u5668\u3002";
  return list.map((message, index) => {
    const who = message.role === "user" ? "\u6211" : "\u8C46\u5305";
    return `[${String(index + 1)}] ${who}\uFF1A${message.text}`;
  }).join("\n\n");
}
function createTools(bridge) {
  return [
    defineTool({
      name: "doubao_status",
      description: "\u67E5\u770B\u8C46\u5305\u6865\u7684\u8FDE\u63A5\u72B6\u6001\u3001\u5F53\u524D\u9875\u9762\u3001\u6293\u5230\u7684\u6D88\u606F\u6761\u6570\u4E0E\u6700\u8FD1\u9519\u8BEF\u3002\u53EA\u8BFB\uFF0C\u4E0D\u4F1A\u64CD\u4F5C\u8C46\u5305\u3002",
      parameters: {},
      output: {
        schema: {
          type: "object",
          additionalProperties: true,
          properties: {
            connected: { type: "boolean" },
            port: { type: "number" },
            messageCount: { type: "number" },
            lastError: { type: "string" }
          }
        },
        render: (_args, value) => text(statusText(value))
      },
      presentCall: () => ({ card: "generic", title: "\u{1F50C} \u67E5\u770B\u8C46\u5305\u6865\u72B6\u6001" }),
      async execute() {
        const status = bridge.connected ? await bridge.refresh() : bridge.status;
        return {
          connected: status.connected,
          port: status.port,
          messageCount: status.messages.length,
          lastError: status.lastError,
          pageUrl: status.pageUrl,
          pageTitle: status.pageTitle,
          inputReady: status.inputReady,
          sendReady: status.sendReady,
          messages: status.messages,
          rev: status.rev,
          updatedAt: status.updatedAt,
          streaming: status.streaming,
          attachedAt: status.attachedAt
        };
      }
    }),
    defineTool({
      name: "doubao_attach",
      description: "\u8FDE\u63A5\u8C46\u5305\u5BA2\u6237\u7AEF/\u7F51\u9875\u7684 CDP \u8C03\u8BD5\u7AEF\u53E3\u5E76\u6CE8\u5165\u6865\u63A5\u811A\u672C\u3002\u53EF\u9009 launch=true\uFF0C\u5728 Windows \u4E0A\u5E26\u8C03\u8BD5\u7AEF\u53E3\u542F\u52A8\u8C46\u5305\uFF08\u8C46\u5305\u672A\u8FD0\u884C\u65F6\u624D\u6709\u6548\uFF09\u3002",
      parameters: {
        port: { type: "number", description: "CDP \u7AEF\u53E3\uFF0C\u9ED8\u8BA4\u7528\u63D2\u4EF6\u914D\u7F6E\u7684 9333" },
        launch: { type: "boolean", description: "\u662F\u5426\u5C1D\u8BD5\u542F\u52A8\u8C46\u5305\uFF1B\u5DF2\u6709\u5B9E\u4F8B\u65F6\u4E0D\u4F1A\u6740\u8FDB\u7A0B\uFF0C\u53EA\u4F1A\u62A5\u9519" }
      },
      output: {
        schema: {
          type: "object",
          additionalProperties: true,
          properties: {
            connected: { type: "boolean" },
            port: { type: "number" },
            messageCount: { type: "number" },
            lastError: { type: "string" },
            launchError: { type: "string" }
          }
        },
        render: (_args, value) => {
          const result = value;
          const head = statusText(result);
          return text(result.launchError === void 0 ? head : `${head}
\u542F\u52A8\uFF1A${result.launchError}`);
        }
      },
      presentCall: () => ({ card: "generic", title: "\u{1F517} \u8FDE\u63A5\u8C46\u5305" }),
      async execute(args) {
        const input = args;
        const port = input.port ?? bridge.status.port ?? 9333;
        let launchError;
        let status = await bridge.attach(port);
        if (!status.connected && input.launch === true) {
          const launched = await launchDoubao(port);
          if (!launched.ok) {
            launchError = launched.error;
          } else {
            status = await bridge.attach(port);
          }
        }
        if (!status.connected && launchError === void 0) {
          const info = await doctor(port);
          launchError = info.hint;
        }
        return {
          connected: status.connected,
          port: status.port,
          messageCount: status.messages.length,
          lastError: status.lastError,
          pageUrl: status.pageUrl,
          pageTitle: status.pageTitle,
          inputReady: status.inputReady,
          sendReady: status.sendReady,
          messages: status.messages,
          rev: status.rev,
          updatedAt: status.updatedAt,
          streaming: status.streaming,
          attachedAt: status.attachedAt,
          ...launchError === void 0 ? {} : { launchError }
        };
      }
    }),
    defineTool({
      name: "doubao_probe",
      description: "\u63A2\u6D4B\u8C46\u5305\u9875\u9762\u7684 DOM\uFF1A\u8F93\u5165\u6846\u3001\u53D1\u9001\u6309\u94AE\u3001\u6D88\u606F\u8282\u70B9\u6570\u91CF\u4E0E\u524D\u51E0\u6761\u6837\u672C\u3002\u8C46\u5305\u6539\u7248\u540E\u5148\u7528\u5B83\u5B9A\u4F4D\u65B0\u9009\u62E9\u5668\u3002",
      parameters: {},
      output: {
        schema: {
          type: "object",
          additionalProperties: true,
          properties: {
            ok: { type: "boolean" },
            url: { type: "string" },
            title: { type: "string" },
            error: { type: "string" }
          }
        },
        render: (_args, value) => {
          const result = value;
          if (result.ok !== true) return text(`\u63A2\u6D4B\u5931\u8D25\uFF1A${result.error ?? "\u672A\u77E5\u9519\u8BEF"}`);
          return text([
            `\u9875\u9762\uFF1A${result.title ?? ""} ${result.url ?? ""}`,
            `\u8F93\u5165\u6846\uFF1A${JSON.stringify(result.input ?? null)}`,
            `\u53D1\u9001\u6309\u94AE\uFF1A${JSON.stringify(result.send ?? null)}`,
            `\u8BA1\u6570\uFF1A${JSON.stringify(result.counts ?? {})}`,
            `\u6837\u672C\uFF1A${JSON.stringify(result.samples ?? [], null, 2).slice(0, 1800)}`
          ].join("\n"));
        }
      },
      presentCall: () => ({ card: "generic", title: "\u{1F50D} \u63A2\u6D4B\u8C46\u5305\u9875\u9762" }),
      async execute() {
        return await bridge.probe();
      }
    }),
    defineTool({
      name: "doubao_history",
      description: "\u8BFB\u53D6\u8C46\u5305\u5F53\u524D\u5BF9\u8BDD\u9875\u6700\u8FD1\u7684\u6D88\u606F\uFF08\u9ED8\u8BA4 20 \u6761\uFF0C\u6700\u591A 200 \u6761\uFF09\u3002\u53EA\u8BFB\u3002",
      parameters: {
        limit: { type: "number", description: "\u8FD4\u56DE\u6700\u8FD1\u591A\u5C11\u6761\uFF0C\u9ED8\u8BA4 20" }
      },
      output: {
        schema: {
          type: "object",
          additionalProperties: true,
          properties: {
            ok: { type: "boolean" },
            count: { type: "number" },
            messages: { type: "array", items: { type: "object", additionalProperties: true } }
          }
        },
        render: (_args, value) => {
          const result = value;
          if (result.ok !== true || result.status === void 0) return text(`\u8BFB\u53D6\u5931\u8D25\uFF1A${result.error ?? "\u672A\u8FDE\u63A5"}`);
          return text(messagesText(result.status, result.limit ?? 20));
        }
      },
      presentCall: () => ({ card: "generic", title: "\u{1F4DC} \u8BFB\u53D6\u8C46\u5305\u5BF9\u8BDD" }),
      async execute(args) {
        const input = args;
        const limit = Math.max(1, Math.min(input.limit ?? 20, 200));
        if (!bridge.connected) {
          const attached = await bridge.attach();
          if (!attached.connected) return { ok: false, error: attached.lastError, count: 0, messages: [] };
        }
        const status = await bridge.refresh();
        return {
          ok: true,
          count: status.messages.length,
          messages: status.messages.slice(-limit),
          status,
          limit
        };
      }
    }),
    defineTool({
      name: "doubao_send",
      description: "\u628A\u4E00\u6761\u6D88\u606F\u53D1\u5230\u8C46\u5305\u5F53\u524D\u5BF9\u8BDD\u9875\uFF0C\u5E76\u7B49\u5F85\u8C46\u5305\u56DE\u590D\u3002\u4F1A\u771F\u5B9E\u64CD\u4F5C\u8C46\u5305\u7A97\u53E3\uFF1A\u53D1\u9001\u524D\u786E\u8BA4\u5185\u5BB9\uFF0C\u907F\u514D\u8BEF\u53D1\u3002",
      parameters: {
        text: { type: "string", description: "\u8981\u53D1\u9001\u5230\u8C46\u5305\u7684\u5B8C\u6574\u6587\u672C", required: true },
        wait: { type: "boolean", description: "\u662F\u5426\u7B49\u5F85\u56DE\u590D\uFF0C\u9ED8\u8BA4 true" },
        timeoutMs: { type: "number", description: "\u7B49\u5F85\u56DE\u590D\u8D85\u65F6\uFF08\u6BEB\u79D2\uFF09\uFF0C\u9ED8\u8BA4 120000" }
      },
      output: {
        schema: {
          type: "object",
          additionalProperties: true,
          properties: {
            ok: { type: "boolean" },
            sent: { type: "boolean" },
            reply: { type: "string" },
            waitedMs: { type: "number" },
            error: { type: "string" }
          }
        },
        render: (_args, value) => {
          const result = value;
          if (result.sent !== true) return text(`\u53D1\u9001\u5931\u8D25\uFF1A${result.error ?? "\u672A\u77E5\u9519\u8BEF"}`);
          const lines = [`\u5DF2\u53D1\u9001\u5230\u8C46\u5305\uFF0C\u7B49\u5F85 ${String(Math.round((result.waitedMs ?? 0) / 1e3))} \u79D2\u3002`];
          if (result.reply !== void 0 && result.reply !== "") lines.push("", "\u8C46\u5305\u56DE\u590D\uFF1A", result.reply);
          if (result.ok !== true && result.error !== void 0) lines.push("", `\u6CE8\u610F\uFF1A${result.error}`);
          return text(lines.join("\n"));
        }
      },
      presentCall: (args) => {
        const input = args;
        const preview = (input.text ?? "").slice(0, 60);
        return { card: "generic", title: `\u{1F4E8} \u53D1\u9001\u5230\u8C46\u5305${preview === "" ? "" : `\uFF1A${preview}`}` };
      },
      async execute(args) {
        const input = args;
        const content = (input.text ?? "").trim();
        if (content === "") return { ok: false, sent: false, reply: "", waitedMs: 0, error: "text \u4E3A\u7A7A" };
        return await bridge.send(content, { wait: input.wait, timeoutMs: input.timeoutMs });
      }
    }),
    defineTool({
      name: "doubao_doctor",
      description: "\u8BCA\u65AD\u8C46\u5305\u6865\uFF1A\u5217\u51FA\u8C46\u5305\u8FDB\u7A0B\u3001\u5B89\u88C5\u8DEF\u5F84\u3001CDP \u7AEF\u53E3\u662F\u5426\u53EF\u7528\u3001\u7AEF\u53E3\u4E0A\u7684\u9875\u9762 target\uFF0C\u5E76\u7ED9\u51FA\u4E0B\u4E00\u6B65\u5EFA\u8BAE\u3002\u4E0D\u4F1A\u6740\u8FDB\u7A0B\u3002",
      parameters: {
        port: { type: "number", description: "\u8981\u68C0\u67E5\u7684 CDP \u7AEF\u53E3\uFF0C\u9ED8\u8BA4\u7528\u63D2\u4EF6\u914D\u7F6E" }
      },
      output: {
        schema: {
          type: "object",
          additionalProperties: true,
          properties: {
            os: { type: "string" },
            portOpen: { type: "boolean" },
            hint: { type: "string" }
          }
        },
        render: (_args, value) => {
          const result = value;
          return text([
            `\u7CFB\u7EDF\uFF1A${result.os ?? ""}`,
            `\u8FDB\u7A0B\uFF1A${(result.processes ?? []).map((item) => `${item.name}(${String(item.pid)})`).join(", ") || "\u672A\u53D1\u73B0"}`,
            `\u5B89\u88C5\uFF1A${result.exePath === "" ? "\u672A\u627E\u5230" : result.exePath ?? "\u672A\u627E\u5230"}`,
            `\u7AEF\u53E3\uFF1A${result.portOpen === true ? "\u5F00\u653E" : "\u672A\u5F00\u653E"}`,
            `\u9875\u9762\uFF1A${(result.targets ?? []).map((target) => `${target.title} ${target.url}`).join(" | ") || "\u65E0"}`,
            `\u5EFA\u8BAE\uFF1A${result.hint ?? ""}`
          ].join("\n"));
        }
      },
      presentCall: () => ({ card: "generic", title: "\u{1FA7A} \u8BCA\u65AD\u8C46\u5305\u6865" }),
      async execute(args) {
        const input = args;
        const port = input.port ?? bridge.status.port ?? 9333;
        return await doctor(port);
      }
    })
  ];
}

// src/index.ts
var name = "doubao-bridge";
var inject = ["tools", "llm"];
function apply(ctx, config) {
  if (!config.enabled) {
    console.log("[doubao-bridge] \u672A\u542F\u7528\uFF1Aenabled=false");
    return;
  }
  const log = config.debug ? (message) => {
    console.log(message);
  } : () => {
  };
  const bridge = new DoubaoBridge(config, log);
  ctx.llm.registerAdapter(["doubao"], new DoubaoAdapter(bridge));
  for (const tool of createTools(bridge)) {
    ctx.tools.register(tool);
  }
  const poll = setInterval(() => {
    if (!bridge.connected) return;
    void bridge.refresh().catch(() => {
    });
  }, config.pollMs);
  poll.unref?.();
  ctx.effect(() => () => {
    clearInterval(poll);
  }, "doubao-bridge: poll");
  let retry;
  if (config.autoAttach) {
    void bridge.attach().then((status) => {
      if (!status.connected) log(`[doubao-bridge] \u81EA\u52A8\u8FDE\u63A5\u5931\u8D25\uFF1A${status.lastError}`);
    });
    retry = setInterval(() => {
      if (!bridge.connected) void bridge.attach();
    }, 15e3);
    retry.unref?.();
  }
  ctx.effect(() => () => {
    if (retry !== void 0) clearInterval(retry);
  }, "doubao-bridge: retry");
  ctx.effect(() => () => {
    void bridge.detach();
  }, "doubao-bridge: detach");
  console.log(`[doubao-bridge] \u5DF2\u6CE8\u518C\u6A21\u578B\u5206\u652F\uFF1Adoubao / \u672C\u673A\u8C46\u5305\uFF08CDP \u7AEF\u53E3 ${String(config.cdpPort)}\uFF0C\u81EA\u52A8\u8FDE\u63A5=${config.autoAttach ? "\u5F00" : "\u5173"}\uFF09`);
}
export {
  Config,
  DoubaoAdapter,
  DoubaoBridge,
  apply,
  inject,
  name
};
//# sourceMappingURL=index.js.map