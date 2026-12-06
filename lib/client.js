window.__ModuleLoader__.load({id:`dsh-doubao-bridge`,factory:require=>{var module={exports:{}};var exports=module.exports;Object.defineProperty(exports,Symbol.toStringTag,{value:`Module`});
"use strict";
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

// src/client/index.tsx
var client_exports = {};
__export(client_exports, {
  apply: () => apply,
  inject: () => inject
});
module.exports = __toCommonJS(client_exports);

// src/client/Panel.tsx
var import_react = require("react");
var import_react_dom = require("react-dom");

// src/client/styles.ts
var STYLE_ID = "dsh-doubao-bridge-style";
var CSS = `
.dsh-doubao-toggle {
  display: inline-flex; align-items: center; gap: 6px;
  height: 26px; padding: 0 10px; margin: 0 2px;
  border: 1px solid rgba(255,255,255,.14); border-radius: 999px;
  background: rgba(255,255,255,.04); color: #d8d8dc;
  font-size: 12px; line-height: 1; cursor: pointer; user-select: none;
  transition: background .15s ease, border-color .15s ease;
}
.dsh-doubao-toggle:hover { background: rgba(255,255,255,.09); border-color: rgba(255,255,255,.24); }
.dsh-doubao-dot { width: 7px; height: 7px; border-radius: 50%; background: #6b6b73; box-shadow: 0 0 0 2px rgba(107,107,115,.18); }
.dsh-doubao-dot.on { background: #3ddc97; box-shadow: 0 0 0 2px rgba(61,220,151,.18); }

.dsh-doubao-drawer {
  position: fixed; top: 0; right: 0; bottom: 0; width: min(430px, 94vw);
  z-index: 2147483000; display: flex; flex-direction: column;
  background: #0f1013; color: #e6e6ea;
  border-left: 1px solid rgba(255,255,255,.10);
  box-shadow: -24px 0 60px rgba(0,0,0,.45);
  font: 13px/1.55 -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif;
}
.dsh-doubao-head {
  display: flex; align-items: center; gap: 10px;
  padding: 14px 16px; border-bottom: 1px solid rgba(255,255,255,.08);
  background: linear-gradient(180deg, rgba(255,255,255,.05), rgba(255,255,255,0));
}
.dsh-doubao-title { font-size: 14px; font-weight: 600; letter-spacing: .2px; }
.dsh-doubao-sub { font-size: 11px; color: #8b8b94; margin-top: 2px; }
.dsh-doubao-head .grow { flex: 1; min-width: 0; }
.dsh-doubao-icon-btn {
  border: 1px solid rgba(255,255,255,.12); background: rgba(255,255,255,.04);
  color: #cfcfd6; border-radius: 8px; height: 28px; padding: 0 9px;
  font-size: 12px; cursor: pointer;
}
.dsh-doubao-icon-btn:hover { background: rgba(255,255,255,.10); }

.dsh-doubao-list { flex: 1; overflow-y: auto; padding: 14px 14px 20px; display: flex; flex-direction: column; gap: 10px; }
.dsh-doubao-empty { margin: auto; text-align: center; color: #7d7d86; font-size: 12px; line-height: 1.8; }
.dsh-doubao-row { display: flex; flex-direction: column; max-width: 88%; }
.dsh-doubao-row.user { align-self: flex-end; align-items: flex-end; }
.dsh-doubao-row.assistant { align-self: flex-start; align-items: flex-start; }
.dsh-doubao-who { font-size: 10px; color: #7d7d86; margin: 0 6px 3px; }
.dsh-doubao-bubble {
  white-space: pre-wrap; word-break: break-word;
  padding: 9px 12px; border-radius: 12px; font-size: 13px;
}
.dsh-doubao-row.user .dsh-doubao-bubble { background: #2b5cff; color: #fff; border-bottom-right-radius: 4px; }
.dsh-doubao-row.assistant .dsh-doubao-bubble { background: #1c1d22; border: 1px solid rgba(255,255,255,.07); border-bottom-left-radius: 4px; }

.dsh-doubao-compose { border-top: 1px solid rgba(255,255,255,.08); padding: 10px 12px 12px; background: #121318; }
.dsh-doubao-input {
  width: 100%; box-sizing: border-box; resize: none; min-height: 62px; max-height: 160px;
  background: #0b0c0f; color: #eaeaf0; border: 1px solid rgba(255,255,255,.12);
  border-radius: 10px; padding: 9px 10px; font: inherit; outline: none;
}
.dsh-doubao-input:focus { border-color: rgba(43,92,255,.65); box-shadow: 0 0 0 3px rgba(43,92,255,.12); }
.dsh-doubao-actions { display: flex; align-items: center; gap: 8px; margin-top: 8px; }
.dsh-doubao-actions .hint { flex: 1; font-size: 10px; color: #777781; }
.dsh-doubao-send {
  border: 0; border-radius: 8px; height: 30px; padding: 0 14px;
  background: #2b5cff; color: #fff; font-size: 12px; cursor: pointer;
}
.dsh-doubao-send:disabled { opacity: .45; cursor: default; }
.dsh-doubao-error { margin: 0 12px 8px; padding: 8px 10px; border-radius: 8px; background: rgba(255,80,80,.10); color: #ff9a9a; font-size: 11px; word-break: break-word; }
.dsh-doubao-ok { color: #6fdb9f; }
`;

// src/client/Panel.tsx
var import_jsx_runtime = require("react/jsx-runtime");
function apiConfig() {
  return window.__DSH_DOUBAO_BRIDGE__;
}
async function call(path, init = {}) {
  const config = apiConfig();
  if (config === void 0) throw new Error("\u9762\u677F API \u672A\u6CE8\u5165\uFF1A\u786E\u8BA4\u4F7F\u7528 web profile \u5E76\u91CD\u542F DSH");
  const headers = new Headers(init.headers);
  headers.set("x-doubao-token", config.token);
  if (init.body !== void 0 && !headers.has("content-type")) headers.set("content-type", "application/json");
  return await fetch(`${config.base}${path}`, { ...init, headers });
}
var sleep = async (ms) => await new Promise((resolve) => setTimeout(resolve, ms));
async function callRetry(path, init = {}, attempts = 4) {
  let last;
  for (let index = 0; index < attempts; index += 1) {
    try {
      return await call(path, init);
    } catch (cause) {
      last = cause;
      if (index < attempts - 1) await sleep(350 * (index + 1));
    }
  }
  throw last instanceof Error ? last : new Error(String(last));
}
function useStyles() {
  (0, import_react.useEffect)(() => {
    if (document.getElementById(STYLE_ID) !== null) return;
    const style = document.createElement("style");
    style.id = STYLE_ID;
    style.textContent = CSS;
    document.head.append(style);
  }, []);
}
function relativeTime(timestamp) {
  if (timestamp <= 0) return "\u5C1A\u672A\u540C\u6B65";
  const delta = Math.max(0, Date.now() - timestamp);
  if (delta < 2e3) return "\u521A\u521A";
  if (delta < 6e4) return `${String(Math.round(delta / 1e3))} \u79D2\u524D`;
  return `${String(Math.round(delta / 6e4))} \u5206\u949F\u524D`;
}
function DoubaoBridgeDock() {
  useStyles();
  const [open, setOpen] = (0, import_react.useState)(false);
  const [status, setStatus] = (0, import_react.useState)(null);
  const [error, setError] = (0, import_react.useState)("");
  const [draft, setDraft] = (0, import_react.useState)("");
  const [busy, setBusy] = (0, import_react.useState)(false);
  const listRef = (0, import_react.useRef)(null);
  const connected = status?.connected === true;
  (0, import_react.useEffect)(() => {
    if (!open) return;
    let alive = true;
    let source;
    const load = async () => {
      try {
        const response = await callRetry("/state");
        if (!response.ok) throw new Error(`HTTP ${String(response.status)}`);
        const next = await response.json();
        if (alive) {
          setStatus(next);
          if (next.connected) setError(next.lastError === "" ? "" : next.lastError);
        }
      } catch (cause) {
        if (alive) setError(cause instanceof Error ? cause.message : String(cause));
      }
    };
    void load();
    const config = apiConfig();
    if (config !== void 0 && typeof EventSource !== "undefined") {
      try {
        source = new EventSource(`${config.base}/events?token=${encodeURIComponent(config.token)}`);
        source.addEventListener("state", (event) => {
          try {
            const next = JSON.parse(event.data);
            if (alive) {
              setStatus(next);
              if (next.connected) setError(next.lastError === "" ? "" : next.lastError);
            }
          } catch {
          }
        });
        source.addEventListener("error", () => {
        });
      } catch {
        source = void 0;
      }
    }
    const timer = window.setInterval(() => {
      void load();
    }, 2500);
    return () => {
      alive = false;
      window.clearInterval(timer);
      source?.close();
    };
  }, [open]);
  (0, import_react.useEffect)(() => {
    if (!open) return;
    const list = listRef.current;
    if (list !== null) list.scrollTop = list.scrollHeight;
  }, [open, status?.messages.length, status?.rev]);
  const attach = async () => {
    setBusy(true);
    setError("");
    try {
      const response = await callRetry("/attach", { method: "POST", body: JSON.stringify({}) });
      const result = await response.json();
      setStatus(result);
      if (result.connected !== true) setError(result.lastError !== "" ? result.lastError : "\u8FDE\u63A5\u5931\u8D25");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
    }
  };
  const send = async () => {
    const text = draft.trim();
    if (text === "" || busy) return;
    setBusy(true);
    setError("");
    try {
      const response = await callRetry("/send", { method: "POST", body: JSON.stringify({ text }) });
      const result = await response.json();
      if (result.ok !== true) throw new Error(result.error ?? "\u53D1\u9001\u5931\u8D25");
      setDraft("");
      window.setTimeout(() => {
        void call("/state").then(async (res) => setStatus(await res.json())).catch(() => {
        });
      }, 500);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
    }
  };
  const messages = status?.messages ?? [];
  return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)(import_jsx_runtime.Fragment, { children: [
    /* @__PURE__ */ (0, import_jsx_runtime.jsxs)(
      "button",
      {
        type: "button",
        className: "dsh-doubao-toggle",
        title: "\u8C46\u5305\u6865\uFF1A\u5B9E\u65F6\u955C\u50CF\u4E0E\u53D1\u9001",
        onClick: () => setOpen(true),
        children: [
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: `dsh-doubao-dot${connected ? " on" : ""}` }),
          "\u8C46\u5305",
          connected ? ` ${String(messages.length)}` : ""
        ]
      }
    ),
    open && (0, import_react_dom.createPortal)(
      /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "dsh-doubao-drawer", role: "dialog", "aria-label": "\u8C46\u5305\u6865", children: [
        /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "dsh-doubao-head", children: [
          /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "grow", children: [
            /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { className: "dsh-doubao-title", children: "\u8C46\u5305\u6865" }),
            /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "dsh-doubao-sub", children: [
              connected ? `${status?.pageTitle ?? "\u5DF2\u8FDE\u63A5"} \xB7 ${String(messages.length)} \u6761` : "\u672A\u8FDE\u63A5",
              " \xB7 ",
              relativeTime(status?.updatedAt ?? 0)
            ] })
          ] }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", { type: "button", className: "dsh-doubao-icon-btn", disabled: busy, onClick: () => {
            void attach();
          }, children: connected ? "\u91CD\u8FDE" : "\u8FDE\u63A5" }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", { type: "button", className: "dsh-doubao-icon-btn", onClick: () => setOpen(false), children: "\u5173\u95ED" })
        ] }),
        error !== "" && /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { className: "dsh-doubao-error", children: error }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "dsh-doubao-list", ref: listRef, children: [
          messages.length === 0 && /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "dsh-doubao-empty", children: [
            "\u8FD8\u6CA1\u6709\u540C\u6B65\u5230\u6D88\u606F\u3002",
            /* @__PURE__ */ (0, import_jsx_runtime.jsx)("br", {}),
            "\u5148\u70B9\u300C\u8FDE\u63A5\u300D\uFF0C\u786E\u4FDD\u8C46\u5305\u5F00\u7740\u5BF9\u8BDD\u9875\uFF1B",
            /* @__PURE__ */ (0, import_jsx_runtime.jsx)("br", {}),
            "\u82E5\u8FDE\u4E0D\u4E0A\uFF0C\u8FD0\u884C doubao_doctor \u67E5\u770B\u7AEF\u53E3\u3002"
          ] }),
          messages.map((message, index) => /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: `dsh-doubao-row ${message.role}`, children: [
            /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { className: "dsh-doubao-who", children: message.role === "user" ? "\u6211" : "\u8C46\u5305" }),
            /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { className: "dsh-doubao-bubble", children: message.text })
          ] }, `${message.id}-${String(index)}`))
        ] }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "dsh-doubao-compose", children: [
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
            "textarea",
            {
              className: "dsh-doubao-input",
              value: draft,
              placeholder: connected ? "\u53D1\u5230\u8C46\u5305\u2026\uFF08Enter \u53D1\u9001\uFF0CShift+Enter \u6362\u884C\uFF09" : "\u5148\u8FDE\u63A5\u8C46\u5305",
              onChange: (event) => setDraft(event.target.value),
              onKeyDown: (event) => {
                if (event.key === "Enter" && !event.shiftKey) {
                  event.preventDefault();
                  void send();
                }
              }
            }
          ),
          /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "dsh-doubao-actions", children: [
            /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: "hint", children: status?.streaming === true ? "\u8C46\u5305\u6B63\u5728\u751F\u6210\u2026" : connected ? "\u5DF2\u8FDE\u63A5 \xB7 \u53CC\u5411\u540C\u6B65" : "\u672A\u8FDE\u63A5" }),
            /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", { type: "button", className: "dsh-doubao-send", disabled: busy || draft.trim() === "", onClick: () => {
              void send();
            }, children: busy ? "\u2026" : "\u53D1\u9001" })
          ] })
        ] })
      ] }),
      document.body
    )
  ] });
}

// src/client/index.tsx
var inject = ["slots"];
function apply(ctx) {
  ctx.slots.inject("conversation.composer.dock", () => ctx.slots.register({
    name: "conversation.composer.dock",
    id: "doubao-bridge",
    order: 16
  }, DoubaoBridgeDock));
}
return module.exports}})
//# sourceMappingURL=client.js.map