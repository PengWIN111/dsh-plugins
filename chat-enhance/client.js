/**
 * h-dsh-chat-enhance — 插件页配置（Slot: plugins.bundle.config）
 *
 * 干什么：在本 bundle 的插件详情页里画出「人格风格」这一行——就在「包含的组件」下面那一区。
 * 座位 `plugins.bundle.config` 是 keyed slot，**key 必须是包名**，且只在 `view: 'page'` 时渲染。
 *
 * 为什么自己写控件、不用宿主原生表单：
 *   本机插件目录解析不到 `@deepseek-ai/schemastery`（实测 MODULE_NOT_FOUND），
 *   造不出宿主自动生成的 ConfigPageForm。这里只依赖 currentColor 与 `--dsw-alias-*` token，
 *   浅色/深色与换肤都自动跟随（做法照本机 progress-tick 的 client 半边）。
 *
 * 读写路径与官方设置页一致（形状照 progress-tick 实测）：
 *   读 `ctx.remote.settings.describe()` → `reply.value.namespaces[]`，行按 `ns` 匹配；
 *   写 `ctx.remote.settings.mutate(ns, ops, revision)`，op 形如 `{ op:'set', path:[key], value }`。
 *   命名空间 = profile 行 id = `h-dsh-chat-enhance`（三者必须逐字相同）。
 */
window.__ModuleLoader__.load({
  id: 'h-dsh-chat-enhance',
  factory: (require) => {
    const React = require('react')
    const h = React.createElement

    /** 设置命名空间 = profile 行 id = patch 里的 insert.id。 */
    const NS = 'h-dsh-chat-enhance'
    /** 本 bundle 的包名 = `plugins.bundle.config` 的 key。 */
    const PACKAGE = 'h-dsh-chat-enhance'
    const STYLE_ID = 'hce-chat-enhance-style'
    const STYLE_REV = '0.2.0'

    const STYLES = [
      { id: 'off', title: '关闭', hint: '保持 DeepSeek Harness 原样人格' },
      { id: 'fish', title: '大肥鱼', hint: '随便但靠谱：短句、少量 emoji、不客套；技术判断不打折' },
      { id: 'custom', title: '自定义', hint: '用你自己写的正文替换人格' },
    ]

    function ensureStyle() {
      if (typeof document === 'undefined') return
      const current = document.getElementById(STYLE_ID)
      if (current && current.getAttribute('data-rev') === STYLE_REV) return
      if (current) current.remove()
      const el = document.createElement('style')
      el.id = STYLE_ID
      el.setAttribute('data-rev', STYLE_REV)
      el.textContent = `
      .hce-wrap{display:flex;flex-direction:column;gap:10px;padding:14px 16px;border-radius:10px;
        border:1px solid color-mix(in oklab,currentColor 14%,transparent);
        background:color-mix(in oklab,currentColor 3%,transparent);font-size:13px;color:inherit}
      .hce-head{display:flex;align-items:baseline;justify-content:space-between;gap:12px;flex-wrap:wrap}
      .hce-title{font-weight:650}
      .hce-sub{font-size:12px;opacity:.62;line-height:1.5;margin-top:2px}
      .hce-rows{display:flex;flex-direction:column;gap:6px}
      .hce-row{display:flex;align-items:flex-start;gap:10px;padding:8px 10px;border-radius:8px;cursor:pointer;
        border:1px solid transparent}
      .hce-row:hover{background:color-mix(in oklab,currentColor 5%,transparent)}
      .hce-row[data-on="1"]{border-color:color-mix(in oklab,currentColor 28%,transparent);
        background:color-mix(in oklab,currentColor 7%,transparent)}
      .hce-row input{margin-top:2px;accent-color:currentColor}
      .hce-row-body{display:flex;flex-direction:column;gap:2px;min-width:0}
      .hce-row-title{font-weight:600}
      .hce-row-hint{font-size:12px;opacity:.6;line-height:1.45}
      .hce-area{width:100%;box-sizing:border-box;min-height:88px;resize:vertical;padding:8px 10px;border-radius:8px;
        border:1px solid color-mix(in oklab,currentColor 18%,transparent);
        background:color-mix(in oklab,currentColor 4%,transparent);color:inherit;font:inherit;font-size:12px;line-height:1.5}
      .hce-foot{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
      .hce-btn{padding:6px 14px;border-radius:7px;cursor:pointer;font:inherit;font-size:12px;font-weight:600;
        border:1px solid color-mix(in oklab,currentColor 22%,transparent);
        background:color-mix(in oklab,currentColor 8%,transparent);color:inherit}
      .hce-btn[disabled]{opacity:.45;cursor:default}
      .hce-btn[data-primary="1"]{border-color:transparent;background:currentColor;color:var(--dsw-alias-bg-layer-1,#fff)}
      .hce-status{font-size:12px;opacity:.7}
      .hce-status[data-kind="err"]{color:#d4563f;opacity:1}
      .hce-status[data-kind="ok"]{color:#2f8f5b;opacity:1}
      `
      document.head.appendChild(el)
    }

    function withTimeout(promise, ms, label) {
      return Promise.race([
        promise,
        new Promise((_, reject) => setTimeout(() => reject(new Error(`${label} 超时（${ms}ms）`)), ms)),
      ])
    }

    function makeForm(ctx) {
      const Component = () => {
        const [phase, setPhase] = React.useState('loading')
        const [error, setError] = React.useState('')
        const [saved, setSaved] = React.useState({ style: 'off', customText: '' })
        const [draft, setDraft] = React.useState({ style: 'off', customText: '' })
        const [revision, setRevision] = React.useState(undefined)
        const [saving, setSaving] = React.useState(false)
        const [notice, setNotice] = React.useState(null)

        const load = React.useCallback(async () => {
          setPhase('loading')
          try {
            const reply = await withTimeout(ctx.remote.settings.describe(), 8000, '读取配置')
            if (!reply || reply.ok !== true) {
              setPhase('error')
              setError((reply && reply.error && reply.error.message) || '读取配置失败')
              return
            }
            const row = (reply.value.namespaces || []).find((item) => item.ns === NS)
            if (!row) {
              setPhase('missing')
              return
            }
            const value = row.value || {}
            const next = {
              style: typeof value.style === 'string' && value.style ? value.style : 'off',
              customText: typeof value.customText === 'string' ? value.customText : '',
            }
            setSaved(next)
            setDraft(next)
            setRevision(row.revision)
            setPhase('ready')
          } catch (caught) {
            setPhase('error')
            setError(String((caught && caught.message) || caught))
          }
        }, [])

        React.useEffect(() => {
          ensureStyle()
          load()
        }, [load])

        const dirty = draft.style !== saved.style || draft.customText !== saved.customText

        async function save() {
          const ops = []
          if (draft.style !== saved.style) ops.push({ op: 'set', path: ['style'], value: draft.style })
          if (draft.customText !== saved.customText) {
            ops.push({ op: 'set', path: ['customText'], value: draft.customText })
          }
          if (ops.length === 0) {
            setNotice({ kind: 'ok', text: '没有改动' })
            return
          }
          setSaving(true)
          setNotice(null)
          try {
            const reply = await withTimeout(ctx.remote.settings.mutate(NS, ops, revision), 10000, '保存配置')
            if (!reply || reply.ok !== true) {
              throw new Error((reply && reply.error && reply.error.message) || '保存被拒绝')
            }
            setSaved(draft)
            setNotice({ kind: 'ok', text: '已保存 · 新开会话生效' })
            await load()
          } catch (caught) {
            setNotice({ kind: 'err', text: `保存失败：${String((caught && caught.message) || caught)}` })
          } finally {
            setSaving(false)
          }
        }

        if (phase === 'loading') {
          return h('div', { className: 'hce-wrap' }, h('div', { className: 'hce-sub' }, '读取配置…'))
        }
        if (phase === 'missing') {
          return h('div', { className: 'hce-wrap' },
            h('div', { className: 'hce-title' }, '人格风格'),
            h('div', { className: 'hce-status', 'data-kind': 'err' },
              `找不到设置项 ${NS}：请确认插件行 id 与包名一致，并重启一次桌面端。`))
        }
        if (phase === 'error') {
          return h('div', { className: 'hce-wrap' },
            h('div', { className: 'hce-title' }, '人格风格'),
            h('div', { className: 'hce-status', 'data-kind': 'err' }, error || '读取失败'),
            h('button', { className: 'hce-btn', onClick: load }, '重试'))
        }

        return h('div', { className: 'hce-wrap' },
          h('div', { className: 'hce-head' },
            h('div', null,
              h('div', { className: 'hce-title' }, '人格风格'),
              h('div', { className: 'hce-sub' },
                '替换会话的人格前缀。工具、权限与行为规则不受影响；已在跑的会话保留旧人格，新开会话才切换。'))),
          h('div', { className: 'hce-rows' },
            STYLES.map((style) => h('label', {
              key: style.id,
              className: 'hce-row',
              'data-on': draft.style === style.id ? '1' : '0',
            },
              h('input', {
                type: 'radio',
                name: 'hce-style',
                checked: draft.style === style.id,
                onChange: () => setDraft((current) => ({ ...current, style: style.id })),
              }),
              h('span', { className: 'hce-row-body' },
                h('span', { className: 'hce-row-title' }, style.title),
                h('span', { className: 'hce-row-hint' }, style.hint))))),
          draft.style === 'custom'
            ? h('textarea', {
                className: 'hce-area',
                value: draft.customText,
                placeholder: '人格正文（建议用英文：系统提示以英文为主）。留空等于关闭。',
                onChange: (event) => setDraft((current) => ({ ...current, customText: event.target.value })),
              })
            : null,
          h('div', { className: 'hce-foot' },
            h('button', {
              className: 'hce-btn',
              'data-primary': '1',
              disabled: saving || !dirty,
              onClick: save,
            }, saving ? '保存中…' : '保存'),
            dirty ? h('span', { className: 'hce-status' }, '有未保存的改动') : null,
            notice ? h('span', { className: 'hce-status', 'data-kind': notice.kind }, notice.text) : null))
      }
      return Component
    }

    return {
      apply(ctx) {
        try {
          // ctx.slots 是代理上的服务：未 inject 时会抛 `cannot get property "slots" without inject`，
          // 抛了会让整个 client entry 激活失败，所以必须自己兜住。
          ctx.slots.inject('plugins.bundle.config', () => ctx.slots.register(
            { name: 'plugins.bundle.config', key: PACKAGE },
            makeForm(ctx),
          ))
        } catch (error) {
          console.error('[chat-enhance] plugins.bundle.config registration failed:', error)
        }
      },
    }
  },
})
