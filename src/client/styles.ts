/** 面板样式：不依赖主题变量，深色为底，跟随 DSH 的圆角与阴影习惯。 */
export const STYLE_ID = 'dsh-doubao-bridge-style'

export const CSS = `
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
`
