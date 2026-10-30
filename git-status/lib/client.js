/**
 * h-dsh-git-status · 客户端半边
 *
 * 会话头右侧工具组里的一枚 28×28 按钮（注册 order: -20，排在同组最小 ⇒ 应落在文件夹按钮左边）。
 *  - 点一下：查一次 `/api/gitstatus` ＋ 展开气泡（气泡内**唯一**一个「填入草稿」按钮）
 *  - 窗口切回（重新可见 / 重新获得焦点）：也查一次，**防抖 ≥2s、限并发**，**没有定时轮询**
 *  - 草稿只**填进输入框**，绝不自动发送；探测不到 setDraft 就退化为一键复制
 */
window.__ModuleLoader__.load({
  id: 'h-dsh-git-status',
  factory: (require) => {
    const module = { exports: {} }
    const exports = module.exports
    Object.defineProperty(exports, Symbol.toStringTag, { value: 'Module' })
    const react = require('react')

    // ---------- CSS ----------
    // 全部走**官方 dsw 主题 token**（2026-10-14 实测取值见 ui-theme/lib/client.js）：
    //   浮层底 = --dsw-menu-surface-fill（浅色 rgba(248,249,250,.58)／深色 rgba(67,69,74,.45)）＋ backdrop-filter，
    //   文字 = --dsw-alias-label-*，边框 = --dsw-alias-border-l1/l2，阴影 = --dsw-shadow-lv3。
    //   ⚠ 每个 var() 都带**浅色**兜底：上一版把兜底写成深色 rgba(32,32,36,.98)，一旦变量取不到就整块变黑（实测踩到）。
    const css = [
      '.gs-root { position: relative; display: inline-flex; }',
      '.gs-btn { width: 28px; height: 28px; display: inline-flex; align-items: center; justify-content: center;',
      '  border: 0; background: transparent; color: inherit; border-radius: var(--dsw-radius-sm, 8px); cursor: pointer;',
      '  padding: 0; position: relative; opacity: .85; }',
      '.gs-btn:hover { background: var(--dsw-alias-interactive-bg-hover, rgba(38,49,72,.06)); opacity: 1; }',
      '.gs-btn.gs-busy { opacity: .45; }',
      '.gs-ico { width: 15px; height: 15px; display: block; }',
      '.gs-badge { position: absolute; right: -1px; top: -1px; min-width: 14px; height: 14px; padding: 0 3px;',
      '  border-radius: 999px; background: #e11d48; color: #fff; font-size: 9px; line-height: 14px;',
      '  text-align: center; font-weight: 600; box-sizing: border-box; }',
      '.gs-badge.gs-badge-err { background: #b45309; }',
      // 浮层：外层只负责定位；.gs-surface 是官方 MenuSurface 的做法——独立背景层 + 内容层
      '.gs-pop { position: absolute; right: 0; left: auto; top: calc(100% + 6px); z-index: 60;',
      '  width: 380px; max-width: calc(100vw - 24px); }',
      '.gs-surface { position: relative; isolation: isolate; border-radius: var(--dsw-radius-lg, 16px); }',
      '.gs-surface::before { content: ""; position: absolute; inset: 0; z-index: -1; border-radius: inherit;',
      '  background: var(--dsw-menu-surface-fill, rgba(248,249,250,.58));',
      '  backdrop-filter: var(--dsw-menu-backdrop-filter, blur(40px) saturate(150%));',
      '  box-shadow: var(--dsw-shadow-lv3, 0 0 1px 0 rgba(0,0,0,.2), 0 12px 32px 0 rgba(0,0,0,.08)); }',
      '.gs-card { padding: 10px 14px 12px; max-height: min(60vh, 460px); overflow: auto;',
      '  color: var(--dsw-alias-label-primary, #0f1115);',
      '  font-size: 12px; line-height: 1.6; font-family: var(--dsw-font-family, inherit); }',
      '.gs-pop-title { font-weight: 600; margin-bottom: 8px; color: var(--dsw-alias-label-primary, #0f1115); }',
      '.gs-repo { margin: 8px 0; }',
      '.gs-repo + .gs-repo { border-top: 1px solid var(--dsw-alias-border-l1, rgba(0,0,0,.04)); padding-top: 8px; }',
      '.gs-repo-head { display: flex; align-items: baseline; gap: 6px; flex-wrap: wrap; }',
      '.gs-repo-name { font-weight: 600; }',
      '.gs-repo-meta { color: var(--dsw-alias-label-tertiary, #566173); }',
      '.gs-clean { color: var(--dsw-alias-label-tertiary, #566173); }',
      '.gs-files { margin: 5px 0 0; padding: 0; list-style: none; font-family: var(--ds-font-family-code, ui-monospace, Consolas, monospace);',
      '  white-space: pre-wrap; word-break: break-all; color: var(--dsw-alias-label-secondary, #414760);',
      '  max-height: 200px; overflow: auto; }',
      '.gs-err { color: var(--dsw-alias-state-warn-primary, #c98a00); }',
      '.gs-foot { display: flex; gap: 8px; margin-top: 12px; align-items: center; flex-wrap: wrap; }',
      '.gs-act { cursor: pointer; border: 1px solid var(--dsw-alias-border-l2, rgba(0,0,0,.1));',
      '  background: var(--dsw-alias-bg-layer-1, #fff); color: var(--dsw-alias-label-primary, #0f1115);',
      '  border-radius: var(--dsw-radius-sm, 8px); padding: 3px 12px; font-size: 12px; }',
      '.gs-act:hover { background: var(--dsw-alias-interactive-bg-hover, rgba(38,49,72,.06)); }',
      '.gs-act.primary { background: var(--dsw-alias-state-business-primary, #4d6bfe);',
      '  border-color: var(--dsw-alias-state-business-primary, #4d6bfe); color: #fff; }',
      '.gs-note { margin-top: 8px; color: var(--dsw-alias-label-tertiary, #566173); font-size: 11px; }',
    ].join('\n')
    if (typeof document !== 'undefined' && document.querySelector('style[data-plugin-css="h-dsh-git-status"]') === null) {
      const tag = document.createElement('style')
      tag.dataset.plugin = 'h-dsh-git-status'
      tag.dataset.pluginCss = 'h-dsh-git-status'
      tag.textContent = css
      document.head.appendChild(tag)
    }

    // ---------- 跨实例共享状态（多会话头共用同一份快照，避免每个会话各查一次） ----------
    const DUMP_KEY = '__dshGitStatus'
    const shared = (typeof window !== 'undefined')
      ? (window[DUMP_KEY] || (window[DUMP_KEY] = {
        snap: null, error: '', inflight: null, lastAt: 0, popOpen: false,
        listeners: [], watching: false, copyNote: '',
      }))
      : { snap: null, error: '', inflight: null, lastAt: 0, popOpen: false, listeners: [], watching: false, copyNote: '' }

    const DEBOUNCE_MS = 2000
    const TIMEOUT_MS = 3000

    // 限并发：同一时刻只允许一次查询在飞，后来的触发**复用**同一次结果（不并发跑 git）
    function refresh(force) {
      if (shared.inflight) return shared.inflight
      const now = Date.now()
      if (!force && shared.lastAt && now - shared.lastAt < DEBOUNCE_MS) return Promise.resolve(shared.snap)
      shared.lastAt = now
      let ctl = null
      let timer = null
      try {
        ctl = typeof AbortController === 'function' ? new AbortController() : null
        if (ctl) timer = setTimeout(() => { try { ctl.abort() } catch (e) { /* ignore */ } }, TIMEOUT_MS)
      } catch (e) { /* ignore */ }
      shared.inflight = fetch('/api/gitstatus?t=' + now, ctl ? { signal: ctl.signal } : undefined)
        .then((r) => {
          if (!r.ok) throw new Error('HTTP ' + r.status)
          return r.json()
        })
        .then((json) => {
          shared.snap = json
          shared.error = json && json.error ? String(json.error) : ''
          return json
        })
        .catch((err) => {
          shared.error = (err && err.name === 'AbortError')
            ? ('检测超时（>' + TIMEOUT_MS + 'ms）')
            : ('检测失败：' + String((err && err.message) || err))
          return shared.snap
        })
        .then((v) => {
          if (timer) clearTimeout(timer)
          shared.inflight = null
          notify()
          return v
        })
      return shared.inflight
    }

    const notify = () => { for (const fn of shared.listeners) { try { fn() } catch (e) { /* ignore */ } } }

    // ---------- 窗口级事件（切回窗口 = 重新可见 / 重新获得焦点），**不做定时轮询** ----------
    function ensureWindowWatch() {
      if (shared.watching || typeof window === 'undefined') return
      shared.watching = true
      const onEvent = () => {
        if (typeof document !== 'undefined' && document.hidden) return
        refresh(false)
      }
      try { document.addEventListener('visibilitychange', onEvent) } catch (e) { /* ignore */ }
      try { window.addEventListener('focus', onEvent) } catch (e) { /* ignore */ }
      shared.watchTeardown = () => {
        try { document.removeEventListener('visibilitychange', onEvent) } catch (e) { /* ignore */ }
        try { window.removeEventListener('focus', onEvent) } catch (e) { /* ignore */ }
        shared.watching = false
      }
    }
    function stopWindowWatch() {
      if (typeof shared.watchTeardown === 'function') { try { shared.watchTeardown() } catch (e) { /* ignore */ } }
    }

    // ---------- 草稿通道：官方形态 + 兜底 ----------
    // 官方形态（ui-conversation 的 queue dock，`queueDockEntry.inject = ["slots","conversation","sessions",…]`）：
    //   ① 插件级 inject 必须声明 `sessions` / `conversation`，否则 ctx.sessions 根本不存在；
    //   ② 描述符的 `inject: (sessionId) => …` 由渲染器调（`runInject`：args = [binding.key, actions]）；
    //   ③ const actx = ctx.sessions.scope(sessionId); const conv = actx.get('conversation');
    //      conv.input.for(actx).setDraft(text)
    // 2026-10-14 实测踩坑：第一版 inject 只写了 `['slots']`，ctx.sessions 拿不到 ⇒ 每次都静默退化成复制。
    function draftFromConversation(conversation, actx) {
      if (!conversation) return null
      const input = conversation.input
      if (!input || typeof input.for !== 'function') return null
      const facade = input.for(actx)
      if (!facade || typeof facade.setDraft !== 'function') return null
      return (text) => facade.setDraft(text)
    }
    let sharedCtx = null
    let draftProbe = '尚未探测'
    function resolveDraftFactory(sessionId) {
      const ctx0 = sharedCtx
      if (!sessionId) { draftProbe = '没有 sessionId'; return null }
      if (!ctx0) { draftProbe = '插件未 apply'; return null }
      try {
        const sessions = (ctx0.sessions !== undefined) ? ctx0.sessions
          : (typeof ctx0.get === 'function' ? ctx0.get('sessions') : undefined)
        if (sessions === undefined || typeof sessions.scope !== 'function') { draftProbe = 'sessions 服务不可用'; return null }
        const actx = sessions.scope(sessionId)
        if (actx === undefined) { draftProbe = '会话作用域未就绪（' + sessionId + '）'; return null }
        const conversation = typeof actx.get === 'function' ? actx.get('conversation') : undefined
        if (conversation === undefined) { draftProbe = 'conversation 服务不可用'; return null }
        const put = draftFromConversation(conversation, actx)
        if (!put) { draftProbe = 'setDraft 不可用'; return null }
        draftProbe = 'ok'
        return put
      } catch (e) { draftProbe = '解析失败：' + String((e && e.message) || e); return null }
    }

    // ---------- 图标 ----------
    const ico = react.createElement(
      'svg',
      { className: 'gs-ico', viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor', strokeWidth: 1.3, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': 'true' },
      react.createElement('path', { d: 'M13.4 8a5.4 5.4 0 1 1-1.6-3.8' }),
      react.createElement('path', { d: 'M13.4 1.8v2.9h-2.9' }),
    )

    // ---------- 草稿文本 ----------
    const isDirty = (r) => r && typeof r.dirty === 'number' && r.dirty > 0
    function draftText(snap) {
      const lines = ['帮我提交。刚检测到未提交：']
      for (const r of (snap && snap.repos) || []) {
        if (isDirty(r)) {
          lines.push('- ' + r.label + '（' + r.root + '）：' + r.dirty + ' 个')
          for (const f of (r.files || []).slice(0, 60)) lines.push('    ' + f)
          if (r.truncated) lines.push('    …（已截断）')
        } else if (r.dirty < 0) {
          lines.push('- ' + r.label + '（' + r.root + '）：检测失败 —— ' + (r.error || ''))
        } else {
          lines.push('- ' + r.label + '：干净')
        }
      }
      lines.push('提交前请显式 `git add` 具体文件（不要用 `git add -A`），提交后跑你自己的检查脚本。')
      return lines.join('\n')
    }

    // ---------- 按钮组件 ----------
    function GitStatusButton(props) {
      const sessionId = props && props.sessionId
      const conv = props && props.convApi
      const [, bump] = react.useState(0)
      const [copied, setCopied] = react.useState('')
      react.useEffect(() => {
        const fn = () => bump((n) => n + 1)
        shared.listeners.push(fn)
        ensureWindowWatch()
        refresh(false)
        return () => {
          const i = shared.listeners.indexOf(fn)
          if (i >= 0) shared.listeners.splice(i, 1)
        }
      }, [])

      const snap = shared.snap
      const total = snap && typeof snap.total === 'number' ? snap.total : 0
      const failed = snap && typeof snap.failed === 'number' ? snap.failed : 0
      const busy = shared.inflight !== null && shared.inflight !== undefined
      const errText = shared.error || ''
      const dirty = total > 0

      const onClick = () => {
        shared.popOpen = !shared.popOpen
        shared.copyNote = ''
        bump((n) => n + 1)
        refresh(true)
      }

      function draftChannel() {
        if (typeof props.putDraft === 'function') return props.putDraft
        return resolveDraftFactory(sessionId)
      }
      function fillDraft() {
        const text = draftText(snap)
        // 能力探测（E1）：存在才调；不存在或抛错 ⇒ 退化为一键复制，**绝不自动发送**
        try {
          const put = draftChannel()
          if (typeof put === 'function') {
            put(text)
            shared.popOpen = false
            shared.copyNote = '已填入输入框 —— 按回车才会发送'
            bump((n) => n + 1)
            return
          }
        } catch (e) { /* 落入复制退路 */ }
        copyDraft(text)
      }
      function copyDraft(text) {
        const t = text === undefined ? draftText(snap) : text
        try {
          if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(t).then(
              () => { shared.copyNote = '草稿已复制到剪贴板 —— 粘进输入框即可'; bump((n) => n + 1) },
              () => fallbackCopy(t),
            )
            return
          }
        } catch (e) { /* 落入老式复制 */ }
        fallbackCopy(t)
      }
      function fallbackCopy(t) {
        try {
          const ta = document.createElement('textarea')
          ta.value = t
          ta.style.position = 'fixed'
          ta.style.opacity = '0'
          document.body.appendChild(ta)
          ta.select()
          const ok = document.execCommand && document.execCommand('copy')
          document.body.removeChild(ta)
          shared.copyNote = ok ? '草稿已复制到剪贴板 —— 粘进输入框即可' : '复制失败：请手动选中草稿文本'
        } catch (e) {
          shared.copyNote = '复制失败：' + String((e && e.message) || e)
        }
        bump((n) => n + 1)
      }

      const tip = errText ? ('未提交检测失败：' + errText)
        : (dirty ? ('未提交 ' + total + ' 个 —— 点开看是哪几个') : '未提交检测：干净（点击重新检查）')

      const children = [
        react.createElement('button', {
          key: 'btn',
          type: 'button',
          className: 'gs-btn' + (busy ? ' gs-busy' : ''),
          title: tip,
          'aria-label': '未提交检测',
          onClick,
        }, [
          ico,
          dirty ? react.createElement('span', { key: 'b', className: 'gs-badge' }, total > 99 ? '99+' : String(total)) : null,
          (!dirty && errText) ? react.createElement('span', { key: 'be', className: 'gs-badge gs-badge-err' }, '!') : null,
        ]),
      ]

      if (shared.popOpen) {
        const rows = []
        rows.push(react.createElement('div', { className: 'gs-pop-title', key: 't' }, '未提交检查（整仓事实，不按会话归因）'))
        for (const r of (snap && snap.repos) || []) {
          if (isDirty(r)) {
            rows.push(react.createElement('div', { className: 'gs-repo', key: 'r-' + r.id }, [
              react.createElement('div', { className: 'gs-repo-head', key: 'h' }, [
                react.createElement('span', { className: 'gs-repo-name', key: 'n' }, r.label),
                react.createElement('span', { className: 'gs-repo-meta', key: 'm' }, r.dirty + ' 个未提交'),
              ]),
              react.createElement('ul', { className: 'gs-files', key: 'f' },
                (r.files || []).map((f, i) => react.createElement('li', { key: 'f' + i }, f))),
              r.truncated ? react.createElement('div', { className: 'gs-note', key: 'tr' }, '（列表已截断）') : null,
            ]))
          } else if (r && r.dirty < 0) {
            rows.push(react.createElement('div', { className: 'gs-repo', key: 'r-' + r.id }, [
              react.createElement('div', { className: 'gs-repo-head', key: 'h' }, [
                react.createElement('span', { className: 'gs-repo-name', key: 'n' }, r.label),
                react.createElement('span', { className: 'gs-err', key: 'e' }, '检测失败：' + (r.error || '')),
              ]),
            ]))
          } else {
            rows.push(react.createElement('div', { className: 'gs-repo gs-clean', key: 'r-' + r.id }, (r && r.label ? r.label : '仓') + '：干净'))
          }
        }
        if (!snap || !snap.repos || snap.repos.length === 0) {
          rows.push(react.createElement('div', { className: 'gs-clean', key: 'empty' }, errText ? ('检测失败：' + errText) : '尚未取到状态'))
        }
        if (failed > 0) rows.push(react.createElement('div', { className: 'gs-note', key: 'f' }, failed + ' 个仓检测失败（不影响其它仓）'))
        const acts = []
        const canDraft = typeof draftChannel() === 'function'
        if (dirty) {
          acts.push(react.createElement('button', { key: 'fill', type: 'button', className: 'gs-act primary', onClick: fillDraft },
            canDraft ? '填入草稿' : '复制草稿'))
          acts.push(react.createElement('button', { key: 'copy', type: 'button', className: 'gs-act', onClick: () => copyDraft() }, '复制草稿'))
        } else {
          acts.push(react.createElement('button', { key: 're', type: 'button', className: 'gs-act', onClick: () => refresh(true) }, '重新检查'))
        }
        rows.push(react.createElement('div', { className: 'gs-foot', key: 'foot' }, acts))
        rows.push(react.createElement('div', { className: 'gs-note', key: 'note' },
          shared.copyNote || (canDraft
            ? '草稿只填进输入框，按回车才发送；查询走本机 HTTP，不进模型。'
            : '本会话拿不到草稿接口（' + draftProbe + '）⇒ 退化为复制，请手动粘进输入框。')))
        children.push(react.createElement('div', { key: 'pop', className: 'gs-pop' },
          react.createElement('div', { className: 'gs-surface' },
            react.createElement('div', { className: 'gs-card' }, rows))))
      }

      return react.createElement('div', { className: 'gs-root' }, children)
    }

    // ---------- 注册 ----------
    // ⚠ `sessions` / `conversation` 必须在这里声明，否则 ctx.sessions 根本不存在（2026-10-14 实测踩到，
    //   表现为「填入草稿」永远退化成复制）。官方同类插件（ui-conversation 的 queue dock）就是这么写的。
    const inject = ['slots', 'sessions', 'conversation']
    function apply(ctx) {
      sharedCtx = ctx          // 供 resolveDraftFactory 在点击时兜底解析
      const slots = ctx.slots
      slots.inject('conversation.session.header.utilities', function () {
        return slots.register(
          {
            name: 'conversation.session.header.utilities',
            id: 'git-status',
            order: -20,
            inject: (sessionId) => {
              // 描述符 inject 由渲染器调用（runInject：args = [binding.key, actions]）。
              // 这里只试一次；取不到也不抛（抛会被槽的错误边界吃掉）——组件会在点击时再解析一次，
              // 仍失败才走复制退路，并把 draftProbe 的原因显示在气泡里。
              let putDraft = null
              try {
                const sessions = (ctx.sessions !== undefined) ? ctx.sessions : ctx.get('sessions')
                const actx = sessions && typeof sessions.scope === 'function' ? sessions.scope(sessionId) : undefined
                if (actx !== undefined) {
                  const conversation = typeof actx.get === 'function' ? actx.get('conversation') : undefined
                  putDraft = draftFromConversation(conversation, actx)
                }
              } catch (e) {
                if (typeof console !== 'undefined') console.warn('[git-status] 描述符 inject 解析失败：' + String((e && e.message) || e))
              }
              return { putDraft }
            },
          },
          function (props) { return react.createElement(GitStatusButton, props) },
        )
      })
      // 插件卸载时移除窗口监听
      if (typeof ctx.effect === 'function') ctx.effect(() => stopWindowWatch, 'git-status: window watch')
    }

    exports.apply = apply
    exports.inject = inject
    return module.exports
  },
})
