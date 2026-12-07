/**
 * dsh-doubao-bridge — 浏览器半。
 *
 * 设置 → 豆包桌面权限：列出 DSH 的每个 workspace，分别选择
 *   - 允许全部桌面（all）
 *   - 只允许云电脑（cloud-only）
 *
 * 选项写入 <workspace>/.dsh/doubao-bridge.json，和 Agent 工具共用同一份权限。
 * 浏览器半不猜路径：列出/写入都走宿主 /_dsh-doubao-bridge/state|mode。
 */
window.__ModuleLoader__.load({
  id: 'dsh-doubao-bridge',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useCallback, useEffect, useState } = React

    const DICT = {
      zh: {
        section: '豆包桌面权限',
        title: '豆包桌面权限',
        desc: '按工作区决定豆包桥可以使用哪些桌面。云电脑始终可用；“只允许云电脑”会禁用连接、探测、读取历史、发送和诊断等本机桌面工具。',
        global: '全局默认',
        workspace: '工作区',
        all: '允许全部桌面',
        allDesc: '本机豆包 + 云电脑',
        cloud: '只允许云电脑',
        cloudDesc: '禁用本机桌面工具，保留云电脑任务',
        inherited: '跟随全局默认',
        override: '工作区已覆盖',
        empty: '还没有注册工作区。先在 DSH 里打开一个目录。',
        loading: '读取中…',
        refresh: '刷新',
        saved: '已保存',
        saveFailed: '保存失败',
        failed: '操作失败',
        noToken: '没有拿到设置页令牌，请重启 DSH 后再试。',
        file: '配置文件',
        count: '共 {count} 个工作区',
        hint: '设置立即生效；已连接的会话下次调用工具时读取新权限。',
      },
      en: {
        section: 'Doubao desktop',
        title: 'Doubao desktop access',
        desc: 'Choose which desktops the Doubao bridge may use, per workspace. Cloud computer is always available; “Cloud only” disables local attach, probe, history, send, and doctor.',
        global: 'Global default',
        workspace: 'Workspace',
        all: 'All desktops',
        allDesc: 'Local Doubao + cloud computer',
        cloud: 'Cloud only',
        cloudDesc: 'Disable local desktop tools; keep cloud tasks',
        inherited: 'Using global default',
        override: 'Workspace override',
        empty: 'No workspaces registered yet. Open a folder in DSH first.',
        loading: 'Loading…',
        refresh: 'Refresh',
        saved: 'Saved',
        saveFailed: 'Save failed',
        failed: 'Operation failed',
        noToken: 'Settings token missing. Restart DSH and try again.',
        file: 'Config file',
        count: '{count} workspaces',
        hint: 'Changes apply immediately; a connected session reads the new policy on its next tool call.',
      },
    }

    const lang = String(
      (typeof navigator !== 'undefined' && navigator.language) ||
        (typeof document !== 'undefined' && document.documentElement.lang) ||
        'en',
    ).toLowerCase()
    let t = (key) => (lang.indexOf('zh') === 0 ? DICT.zh : DICT.en)[key] || key

    function tr(key, vars) {
      let value = t(key)
      if (vars && typeof vars === 'object') {
        for (const [name, replacement] of Object.entries(vars)) {
          value = value.split(`{${name}}`).join(String(replacement))
        }
      }
      return value
    }

    function info() {
      const value = typeof window !== 'undefined' ? window.__DSH_DOUBAO_BRIDGE__ : undefined
      return value && typeof value === 'object' ? value : {}
    }

    function base() {
      return info().base || '/_dsh-doubao-bridge'
    }

    function token() {
      return info().token || ''
    }

    async function api(pathname, options) {
      const secret = token()
      if (secret === '') throw new Error(tr('noToken'))
      const response = await fetch(`${base()}${pathname}`, {
        ...(options || {}),
        headers: {
          'x-dsh-doubao-bridge-token': secret,
          ...((options && options.headers) || {}),
        },
        cache: 'no-store',
      })
      const text = await response.text()
      let body = {}
      try {
        body = text === '' ? {} : JSON.parse(text)
      } catch {
        body = { error: text }
      }
      if (!response.ok) throw new Error(body && body.error ? body.error : `HTTP ${response.status}`)
      return body
    }

    function basename(value) {
      const text = String(value || '').replace(/[\\/]+$/, '')
      const parts = text.split(/[\\/]/)
      return parts[parts.length - 1] || text
    }

    function useWorkspaceSnapshot(ctx) {
      const [snapshot, setSnapshot] = useState(() => ctx.workspaces.list.getSnapshot())
      useEffect(() => {
        const read = () => setSnapshot(ctx.workspaces.list.getSnapshot())
        read()
        return ctx.workspaces.list.subscribe(read)
      }, [ctx])
      return snapshot
    }

    function optionStyle(active, busy) {
      return {
        appearance: 'none',
        border: `1px solid ${active ? 'var(--dsw-alias-brand-primary, #4f46e5)' : 'var(--dsw-alias-border-l2, #e5e7eb)'}`,
        background: active ? 'var(--dsw-alias-brand-primary, #4f46e5)' : 'transparent',
        color: active ? '#fff' : 'var(--dsw-alias-label-primary, #111827)',
        borderRadius: '8px',
        padding: '7px 12px',
        font: 'inherit',
        fontSize: '13px',
        lineHeight: '18px',
        cursor: busy ? 'default' : 'pointer',
        opacity: busy ? 0.6 : 1,
        whiteSpace: 'nowrap',
      }
    }

    function WorkspaceRow({ item, busy, onChange }) {
      const selected = item.mode === 'cloud-only' ? 'cloud-only' : 'all'
      return h('div', {
        style: {
          display: 'flex',
          alignItems: 'flex-start',
          justifyContent: 'space-between',
          gap: '18px',
          padding: '16px 0',
          borderBottom: '1px solid var(--dsw-alias-border-l2, #e5e7eb)',
        },
      }, [
        h('div', { key: 'text', style: { minWidth: 0, flex: 1, display: 'flex', flexDirection: 'column', gap: '4px' } }, [
          h('div', { key: 'title', style: { fontSize: '14px', lineHeight: '22px', color: 'var(--dsw-alias-label-primary, #111827)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, item.title || basename(item.path)),
          h('div', { key: 'path', style: { fontSize: '12px', lineHeight: '18px', color: 'var(--dsw-alias-label-secondary, #6b7280)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, item.path),
          h('div', { key: 'meta', style: { fontSize: '12px', lineHeight: '18px', color: 'var(--dsw-alias-label-tertiary, #9ca3af)' } },
            item.source === 'workspace' ? `${tr('override')} · ${item.file}` : tr('inherited')),
        ]),
        h('div', { key: 'control', style: { display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap', justifyContent: 'flex-end' } }, [
          h('button', {
            key: 'all',
            type: 'button',
            'aria-pressed': selected === 'all',
            title: tr('allDesc'),
            disabled: busy,
            style: optionStyle(selected === 'all', busy),
            onClick: () => { if (!busy && selected !== 'all') onChange(item, 'all') },
          }, tr('all')),
          h('button', {
            key: 'cloud',
            type: 'button',
            'aria-pressed': selected === 'cloud-only',
            title: tr('cloudDesc'),
            disabled: busy,
            style: optionStyle(selected === 'cloud-only', busy),
            onClick: () => { if (!busy && selected !== 'cloud-only') onChange(item, 'cloud-only') },
          }, tr('cloud')),
        ]),
      ])
    }

    function PolicyPage({ ctx }) {
      const snapshot = useWorkspaceSnapshot(ctx)
      const [state, setState] = useState(null)
      const [phase, setPhase] = useState('loading')
      const [error, setError] = useState('')
      const [notice, setNotice] = useState('')
      const [busy, setBusy] = useState('')

      const load = useCallback(async () => {
        setPhase('loading')
        setError('')
        try {
          const value = await api('/state', { method: 'GET' })
          setState(value)
          setPhase('ready')
        } catch (failure) {
          setError(failure instanceof Error ? failure.message : String(failure))
          setPhase('error')
        }
      }, [])

      useEffect(() => { load() }, [load])

      const change = useCallback(async (item, mode) => {
        setBusy(item.workspaceId)
        setNotice('')
        setError('')
        try {
          const value = await api('/mode', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ workspaceId: item.workspaceId, mode }),
          })
          setState(value)
          setNotice(tr('saved'))
        } catch (failure) {
          setError(failure instanceof Error ? failure.message : String(failure))
        } finally {
          setBusy('')
        }
      }, [])

      const rows = state && Array.isArray(state.workspaces) ? state.workspaces : []
      const header = h('div', { key: 'header', style: { display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: '16px' } }, [
        h('div', { key: 'text', style: { display: 'flex', flexDirection: 'column', gap: '6px', minWidth: 0 } }, [
          h('div', { key: 'title', style: { fontSize: '18px', lineHeight: '26px', fontWeight: 600, color: 'var(--dsw-alias-label-primary, #111827)' } }, tr('title')),
          h('div', { key: 'desc', style: { fontSize: '13px', lineHeight: '20px', color: 'var(--dsw-alias-label-secondary, #6b7280)', maxWidth: '620px' } }, tr('desc')),
        ]),
        h('button', {
          key: 'refresh',
          type: 'button',
          disabled: phase === 'loading',
          onClick: load,
          style: {
            appearance: 'none',
            border: '1px solid var(--dsw-alias-border-l2, #e5e7eb)',
            background: 'transparent',
            color: 'var(--dsw-alias-label-primary, #111827)',
            borderRadius: '8px',
            padding: '6px 10px',
            font: 'inherit',
            fontSize: '12px',
            cursor: phase === 'loading' ? 'default' : 'pointer',
            whiteSpace: 'nowrap',
          },
        }, tr('refresh')),
      ])

      const meta = h('div', { key: 'meta', style: { display: 'flex', gap: '12px', flexWrap: 'wrap', fontSize: '12px', lineHeight: '18px', color: 'var(--dsw-alias-label-tertiary, #9ca3af)' } }, [
        state && state.globalMode ? `${tr('global')}: ${state.globalMode}` : '',
        state ? tr('count', { count: rows.length }) : '',
        notice ? `· ${notice}` : '',
      ])

      const body = phase === 'loading' && state === null
        ? h('div', { key: 'loading', style: { padding: '24px 0', fontSize: '13px', color: 'var(--dsw-alias-label-secondary, #6b7280)' } }, tr('loading'))
        : rows.length === 0
          ? h('div', { key: 'empty', style: { padding: '24px 0', fontSize: '13px', color: 'var(--dsw-alias-label-secondary, #6b7280)' } }, tr('empty'))
          : h('div', { key: 'rows', style: { borderTop: '1px solid var(--dsw-alias-border-l2, #e5e7eb)' } }, rows.map((item) =>
              h(WorkspaceRow, {
                key: item.workspaceId,
                item,
                busy: busy === item.workspaceId,
                onChange: change,
              })))

      const errorLine = error === ''
        ? null
        : h('div', { key: 'error', style: { fontSize: '12px', lineHeight: '18px', color: 'var(--dsw-alias-label-danger, #dc2626)' } }, `${tr('saveFailed')}：${error}`)

      return h('div', {
        style: {
          display: 'flex',
          flexDirection: 'column',
          gap: '12px',
          padding: '20px 24px 28px',
          maxWidth: '820px',
          boxSizing: 'border-box',
        },
      }, [header, meta, errorLine, body, h('div', { key: 'hint', style: { fontSize: '12px', lineHeight: '18px', color: 'var(--dsw-alias-label-tertiary, #9ca3af)', marginTop: '6px' } }, tr('hint'))])
    }

    return {
      inject: ['slots', 'locale', 'workspaces'],
      apply(ctx) {
        try {
          try {
            ctx.effect(() => ctx.locale.register('dsh-doubao-bridge', { zh: DICT.zh, en: DICT.en }))
          } catch (error) {
            console.warn('[dsh-doubao-bridge] locale register failed:', error)
          }
          try {
            const bound = ctx.locale.bind('dsh-doubao-bridge')
            t = (key) => bound(key)
          } catch (error) {
            console.warn('[dsh-doubao-bridge] locale bind failed:', error)
          }

          const Page = () => h(PolicyPage, { ctx })
          ctx.slots.inject('settings.section', () => {
            try {
              return ctx.slots.register({
                name: 'settings.section',
                id: 'dsh-doubao-bridge-desktop',
                order: 54,
                label: () => t('section'),
              }, Page)
            } catch (error) {
              console.warn('[dsh-doubao-bridge] settings section register failed:', error)
              return () => {}
            }
          })
        } catch (error) {
          console.warn('[dsh-doubao-bridge] client apply failed:', error)
        }
      },
    }
  },
})
