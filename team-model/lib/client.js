// h-dsh-team-model —— client 半身：插件页里给「团队模型」这一行一张真设置页。
//
// 形态：手写 bundle（`window.__ModuleLoader__.load`，免构建、改完 dsh-client-hmr 原地换）。
// 槽位：`plugins.row.config`（keyed，key = `<包名>#<行 id>`）。
// 数据：`ctx.configForms.get('h-dsh-team-model')` —— 宿主设置镜像的**活控制器**
//   （`getSnapshot()` / `subscribe()` / `mutate(ops, revision)`），比页面拿到的
//   `form` 壳（一次性快照 `{state, mutate}`）多一个「别处改了也能刷新」的能力。
//   `form` 仍作交叉判据：`form === undefined` ⇒ 宿主没把本行纳入配置表单（见页内提示）。
// 候选：`ctx.remote.session.modelCatalog()`（模型/档位）+ `ctx.remote.agentPresets.list()`（套装）。
// 健康：读 host 半身经 `webserver/index-inject` 塞进来的 `globalThis.__local_team_model__`
//   （`plugins.row.config` 是 root scope，没有当前 session，走不了 workspaceFiles.read）。
//
// 纪律：不 require 任何 `@deepseek-ai/dsh-client-ui-*`（外壳基座，RC 间会变）；样式只用 `--dsw-*`；
//   文案只写中文（不注册 locale，所以不声明 locale、也没有 t）。

window.__ModuleLoader__.load({
  id: 'h-dsh-team-model',
  factory: (require) => {
    const module = { exports: {} }
    const exports = module.exports
    Object.defineProperty(exports, Symbol.toStringTag, { value: 'Module' })
    const react = require('react')
    const h = react.createElement

    /** 宿主插件行 id（= 配置命名空间 = configForms 的 key）。 */
    const NS = 'h-dsh-team-model'
    const SLOT = 'plugins.row.config'
    /** slot key = `<包名>#<行 id>`（两处都必须是 h-dsh-team-model）。 */
    const KEY = 'h-dsh-team-model#h-dsh-team-model'
    /** 健康行数据通道（host 半身 index-inject 的 global 名）。 */
    const HEALTH_GLOBAL = '__local_team_model__'

    // remote.<ns> 要逐条注入才拿得到；configForms 是宿主设置镜像。
    // `remote.settings` 单独列出来：控制器把宿主拒收折成 `false` 并吞掉原因，
    // 出问题时要能用同一 RPC 拿原始 `{ok,error}`（缺这条注入时直接取会抛/挂住）。
    const inject = ['slots', 'remote', 'remote.session', 'remote.agentPresets', 'remote.settings', 'configForms']

    // ── 样式（只用 --dsw-* 变量；每个都给 fallback，缺变量时也不至于瞎）────────
    const FAMILY = 'var(--dsw-font-family, system-ui, -apple-system, "Segoe UI", "Microsoft YaHei", sans-serif)'
    const C = {
      label: 'var(--dsw-alias-label-primary, inherit)',
      labelSoft: 'var(--dsw-alias-label-tertiary, rgba(127,127,127,.9))',
      border: 'var(--dsw-alias-border-l2, rgba(127,127,127,.35))',
      borderSoft: 'var(--dsw-alias-border-l1, rgba(127,127,127,.22))',
      bg: 'var(--dsw-alias-bg-layer-1, transparent)',
      hover: 'var(--dsw-alias-interactive-bg-hover, rgba(127,127,127,.12))',
      primary: 'var(--dsw-alias-state-business-primary, #3b6fe0)',
      danger: 'var(--dsw-alias-state-error-primary, #d3453f)',
      ok: 'var(--dsw-alias-state-success-primary, #2f9e57)',
      warn: 'var(--dsw-alias-state-warning-primary, #c98a1b)',
      radius: 'var(--dsw-alias-radius-md, 8px)',
      radiusSm: 'var(--dsw-alias-radius-sm, 6px)',
    }
    const ui = {
      root: { display: 'flex', flexDirection: 'column', gap: '12px', fontFamily: FAMILY, color: C.label, fontSize: '13px' },
      panel: { display: 'flex', gap: '18px', alignItems: 'flex-start', flexWrap: 'wrap' },
      col: { flex: '1 1 420px', minWidth: '360px', display: 'flex', flexDirection: 'column', gap: '6px' },
      colHead: { display: 'flex', alignItems: 'baseline', gap: '8px', fontWeight: 600, fontSize: '13px' },
      hint: { fontSize: '12px', color: C.labelSoft, fontWeight: 400 },
      table: { width: '100%', borderCollapse: 'collapse' },
      th: { textAlign: 'left', padding: '6px 6px', fontWeight: 500, color: C.labelSoft, borderBottom: `1px solid ${C.border}`, whiteSpace: 'nowrap' },
      td: { padding: '4px 6px', borderBottom: `1px solid ${C.borderSoft}`, verticalAlign: 'middle' },
      input: {
        font: 'inherit', fontFamily: FAMILY, padding: '3px 6px', minWidth: '0', width: '100%',
        color: 'inherit', background: C.bg, border: `1px solid ${C.border}`, borderRadius: C.radiusSm, boxSizing: 'border-box',
      },
      select: {
        font: 'inherit', fontFamily: FAMILY, padding: '3px 4px', width: '100%',
        color: 'inherit', background: C.bg, border: `1px solid ${C.border}`, borderRadius: C.radiusSm, boxSizing: 'border-box',
      },
      badge: { fontSize: '11px', padding: '1px 6px', borderRadius: '999px', border: `1px solid ${C.border}`, color: C.labelSoft },
      linkBtn: { font: 'inherit', fontFamily: FAMILY, padding: '2px 6px', border: 'none', background: 'transparent', color: C.labelSoft, cursor: 'pointer', borderRadius: C.radiusSm },
      add: {
        font: 'inherit', fontFamily: FAMILY, alignSelf: 'flex-start', padding: '3px 10px', cursor: 'pointer',
        color: C.label, background: 'transparent', border: `1px dashed ${C.border}`, borderRadius: C.radiusSm,
      },
      btn: {
        font: 'inherit', fontFamily: FAMILY, padding: '5px 14px', cursor: 'pointer', color: C.label,
        background: C.bg, border: `1px solid ${C.border}`, borderRadius: C.radiusSm,
      },
      btnPrimary: {
        font: 'inherit', fontFamily: FAMILY, padding: '5px 14px', cursor: 'pointer', color: '#fff',
        background: C.primary, border: `1px solid ${C.primary}`, borderRadius: C.radiusSm,
      },
      disabled: { opacity: 0.45, cursor: 'not-allowed' },
      foot: {
        position: 'sticky', bottom: 0, display: 'flex', justifyContent: 'flex-end', alignItems: 'center',
        gap: '10px', padding: '8px 0', borderTop: `1px solid ${C.border}`,
        background: 'var(--dsw-alias-bg-base, transparent)',
      },
      bad: { fontSize: '12px', color: C.danger },
      badRow: { background: 'color-mix(in srgb, var(--dsw-alias-state-error-primary, #d3453f) 10%, transparent)' },
      head: { display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap', fontSize: '13px' },
      dot: (color) => ({ width: '8px', height: '8px', borderRadius: '999px', background: color, flex: 'none' }),
      noteBox: { fontSize: '12px', color: C.labelSoft, padding: '6px 10px', border: `1px solid ${C.border}`, borderRadius: C.radius, background: C.bg },
    }

    // ── 纯函数：值域 / 比对 ────────────────────────────────────────────
    const ROOT = '\u0000'
    const routeKey = (provider, model) => `${provider}${ROOT}${model}`
    const routeOf = (value) => {
      const text = typeof value === 'string' ? value : ''
      const at = text.indexOf(ROOT)
      return at < 0 ? { provider: '', model: text } : { provider: text.slice(0, at), model: text.slice(at + 1) }
    }
    const clone = (value) => JSON.parse(JSON.stringify(value))
    const same = (left, right) => JSON.stringify(left) === JSON.stringify(right)

    /** catalog → 扁平路由表（含 model.reasoning.efforts 声明）。 */
    function routesOf(catalog) {
      const routes = []
      const groups = catalog && Array.isArray(catalog.groups) ? catalog.groups : []
      for (const group of groups) {
        const models = Array.isArray(group.models) ? group.models : []
        for (const model of models) {
          const reasoning = model.reasoning && Array.isArray(model.reasoning.efforts) ? model.reasoning.efforts : []
          routes.push({
            key: routeKey(group.id, model.id),
            provider: group.id,
            providerName: group.name || group.id,
            model: model.id,
            modelName: model.name || model.id,
            efforts: reasoning.map((effort) => ({ id: effort.id, name: effort.name || effort.id })),
            defaultEffort: model.reasoning ? model.reasoning.defaultEffort : undefined,
          })
        }
      }
      return routes
    }

    /** 页面里「当前档案」的草稿值 → 校验结论（值域非法就不许保存）。 */
    function validateDraft(draft, routes, presets) {
      const problems = []
      const ids = new Set()
      const profiles = Array.isArray(draft.profiles) ? draft.profiles : []
      const rules = Array.isArray(draft.rules) ? draft.rules : []
      if (profiles.length === 0) problems.push('至少留一个角色档案')
      if (rules.length === 0) problems.push('至少留一条匹配规则')
      for (const profile of profiles) {
        const id = String(profile.id || '').trim()
        if (id === '') problems.push('有档案还没填 id')
        else if (ids.has(id)) problems.push(`档案 id 重复：${id}`)
        ids.add(id)
        if (!String(profile.provider || '').trim() || !String(profile.model || '').trim()) problems.push(`档案 ${id || '（未命名）'} 缺 provider / model`)
        const declared = routes.some((route) => route.provider === profile.provider && route.model === profile.model)
        if (routes.length > 0 && !declared) problems.push(`档案 ${id || '（未命名）'} 的模型不在目录里`)
        const effort = String(profile.reasoningEffort || '').trim()
        if (effort !== '') {
          const route = routes.find((item) => item.provider === profile.provider && item.model === profile.model)
          const allowed = route === undefined || route.efforts.some((item) => item.id === effort)
          if (!allowed) problems.push(`档案 ${id || '（未命名）'} 的档位「${effort}」该模型没声明`)
        }
        const preset = String(profile.preset || '').trim()
        if (preset !== '' && presets !== null && !presets.some((item) => item.id === preset)) {
          problems.push(`档案 ${id || '（未命名）'} 的套装「${preset}」不存在`)
        }
      }
      for (const rule of rules) {
        const match = String(rule.match || '').trim()
        if (match === '') problems.push('有规则还没填 glob')
        if (!ids.has(String(rule.profile || '').trim())) problems.push(`规则「${match || '（空）'}」指向的档案不存在`)
      }
      return problems
    }

    /** 草稿 → 一次原子 mutate 的 ops（整数组替换，不按下标增删）。
     *  ★ 只送 schema 里有的字段：页面内部用的 `isNew` 之类标记必须剥掉，否则整份写会被 schema 拒。 */
    function opsOf(draft) {
      return [
        { op: 'set', path: ['enabled'], value: draft.enabled === true },
        {
          op: 'set',
          path: ['profiles'],
          value: (draft.profiles || []).map((profile) => ({
            id: String(profile.id || ''),
            provider: String(profile.provider || ''),
            model: String(profile.model || ''),
            reasoningEffort: String(profile.reasoningEffort || ''),
            preset: String(profile.preset || ''),
          })),
        },
        {
          op: 'set',
          path: ['rules'],
          value: (draft.rules || []).map((rule) => ({
            match: String(rule.match || ''),
            profile: String(rule.profile || ''),
          })),
        },
      ]
    }

    /** 配置值 → 页面草稿（补齐缺省字段，别把 undefined 写回去）。 */
    function draftOf(value) {
      return {
        enabled: value && value.enabled === true,
        profiles: (value && Array.isArray(value.profiles) ? value.profiles : []).map((profile) => ({
          id: String(profile.id || ''),
          provider: String(profile.provider || ''),
          model: String(profile.model || ''),
          reasoningEffort: String(profile.reasoningEffort || ''),
          preset: String(profile.preset || ''),
        })),
        rules: (value && Array.isArray(value.rules) ? value.rules : []).map((rule) => ({
          match: String(rule.match || ''),
          profile: String(rule.profile || ''),
        })),
      }
    }

    // ── 健康行 ────────────────────────────────────────────────────────
    function healthOf() {
      try {
        const snapshot = globalThis[HEALTH_GLOBAL]
        if (snapshot === null || snapshot === undefined) {
          return { state: 'unknown', detail: '读不到探针（本页加载时宿主没送健康快照）' }
        }
        return {
          state: snapshot.state === 'ok' ? 'ok' : snapshot.state === 'degraded' ? 'degraded' : 'unknown',
          detail: snapshot.detail || '',
          at: snapshot.at || null,
        }
      } catch {
        return { state: 'unknown', detail: '读不到探针' }
      }
    }
    const HEALTH_STYLE = {
      ok: { color: C.ok, text: '注入正常' },
      degraded: { color: C.warn, text: '降级' },
      unknown: { color: C.labelSoft, text: '未知' },
    }
    function clockText(iso) {
      if (typeof iso !== 'string' || iso === '') return ''
      const date = new Date(iso)
      if (Number.isNaN(date.getTime())) return iso
      const pad = (n) => String(n).padStart(2, '0')
      return `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
    }

    // ── 候选（模型目录 / 套装列表）─────────────────────────────────────
    /** 拉候选。任何一路失败只降级，不抛（页面不能因为目录挂了就白屏）。 */
    function loadCandidates(ctx, onDone) {
      const result = { routes: [], presets: null, errors: [] }
      const jobs = []
      try {
        const session = ctx.remote && ctx.remote.session
        if (session && typeof session.modelCatalog === 'function') {
          jobs.push(Promise.resolve(session.modelCatalog()).then((response) => {
            if (response && response.ok === true) result.routes = routesOf(response.value)
            else result.errors.push('模型目录读取失败')
          }, () => result.errors.push('模型目录读取失败')))
        } else {
          result.errors.push('宿主没有 remote.session.modelCatalog')
        }
      } catch {
        result.errors.push('宿主没有 remote.session.modelCatalog')
      }
      try {
        const registry = ctx.remote && ctx.remote.agentPresets
        if (registry && typeof registry.list === 'function') {
          jobs.push(Promise.resolve(registry.list()).then((response) => {
            if (response && response.ok === true) {
              // 宿主 `list()` 直接返回数组（registry:570-581，已按 order 排好）；
              // 兼容包一层 {presets:[…]} 的形态，免得宿主小改就白屏。
              const value = response.value || {}
              const list = Array.isArray(value) ? value : (Array.isArray(value.presets) ? value.presets : [])
              result.presets = list.filter((preset) => !preset.broken).map((preset) => ({
                id: preset.id,
                name: preset.name || preset.id,
                isDefault: preset.isDefault === true,
              }))
            } else result.errors.push('角色套装读取失败')
          }, () => result.errors.push('角色套装读取失败')))
        } else {
          result.errors.push('宿主没有 remote.agentPresets.list')
        }
      } catch {
        result.errors.push('宿主没有 remote.agentPresets.list')
      }
      Promise.all(jobs).then(() => onDone(result), () => onDone(result))
    }

    // ── 小组件 ────────────────────────────────────────────────────────
    function Select(props) {
      const style = Object.assign({}, ui.select, props.disabled ? ui.disabled : null, props.style || null)
      return h('select', {
        value: props.value,
        disabled: props.disabled === true,
        style,
        onChange: (event) => props.onChange(event.target.value),
        title: props.title,
      }, props.options.map((option) => h('option', { key: String(option.value), value: option.value }, option.label)))
    }

    // ── 页面 ──────────────────────────────────────────────────────────
    /**
     * @param props `{ controller, form }` —— controller 是 ctx.configForms 的活控制器，
     *   form 是宿主给的一次性壳（只用来判断「本行到底有没有被纳入配置表单」）。
     */
    function Page(props) {
      const controller = props.controller
      const subscribe = react.useCallback((listener) => controller.subscribe(listener), [controller])
      const snapshotOf = react.useCallback(() => controller.getSnapshot(), [controller])
      const snapshot = react.useSyncExternalStore(subscribe, snapshotOf)

      const candidatesBox = react.useState({ routes: [], presets: null, errors: [] })
      const candidates = candidatesBox[0]
      const setCandidates = candidatesBox[1]
      const draftBox = react.useState(null)
      const draft = draftBox[0]
      const setDraft = draftBox[1]
      const baseRevBox = react.useState(null)
      const baseRev = baseRevBox[0]
      const setBaseRev = baseRevBox[1]
      const savingBox = react.useState(false)
      const saving = savingBox[0]
      const setSaving = savingBox[1]
      const failedBox = react.useState('')
      const failed = failedBox[0]
      const setFailed = failedBox[1]
      const emptyRuleBox = react.useState('')
      const emptyRule = emptyRuleBox[0]
      const setEmptyRule = emptyRuleBox[1]

      react.useEffect(() => {
        let alive = true
        loadCandidates(props.ctx, (result) => { if (alive) setCandidates(result) })
        return () => { alive = false }
      }, [])

      const health = healthOf()
      const healthStyle = HEALTH_STYLE[health.state]
      const status = snapshot.status
      const ready = status === 'ready'
      const writable = snapshot.writable === true
      const current = ready ? draftOf(snapshot.value) : null
      const value = draft !== null ? draft : current
      const conflicted = draft !== null && baseRev !== null && snapshot.revision !== baseRev
      const dirty = draft !== null
      const routes = candidates.routes
      const presets = candidates.presets
      const problems = value === null ? [] : validateDraft(value, routes, presets)

      /** 第一次改就记下此刻的 revision（CAS 栅栏）。 */
      function begin(next) {
        if (baseRev === null) setBaseRev(snapshot.revision === undefined ? null : snapshot.revision)
        setDraft(next)
        setFailed('')
      }
      function edit(mutate) {
        if (value === null) return
        const next = clone(value)
        mutate(next)
        begin(next)
      }
      function discard() {
        setDraft(null)
        setBaseRev(null)
        setFailed('')
        setEmptyRule('')
      }
      /**
       * 保存：先按 CAS 提交（baseRev 是「第一次改」时的 revision）；被拒就不带 revision 再交一次。
       *
       * 三条都是真机上踩出来的：
       *   ① 宿主拒收时控制器 `mutate` 只返回 false、**原因被吞** ⇒ 失败后再用同一 RPC
       *      （`ctx.remote.settings.mutate`，已注入 `remote.settings`）取原始 `{ok,error}`，
       *      把宿主原话显示在页面上（这条也是排障入口）；
       *   ② 客户端镜像的 revision 可能与宿主不符（宿主每次重装都 bump），照着它提交必被拒
       *      ⇒ 失败后一律**不带 revision 重试一次**；
       *   ③ 8 秒超时兜底：宿主侧若挂住（settings.write 在等 HMR 独占锁等），界面必须自己恢复。
       */
      function save() {
        if (!ready || !writable || !dirty || conflicted || saving || problems.length > 0) return
        setSaving(true)
        setFailed('')
        const ops = opsOf(value)
        const expected = baseRev === null ? undefined : baseRev
        const remoteSettings = (() => {
          try { return props.ctx?.remote?.settings ?? null } catch { return null }
        })()
        const raw = async (revision) => {
          if (remoteSettings === null || typeof remoteSettings.mutate !== 'function') return null
          try {
            const response = await remoteSettings.mutate(NS, ops, revision)
            return response === null || response === undefined ? null : response
          } catch (error) {
            return { ok: false, error: { message: String((error && error.message) || error) } }
          }
        }
        const reasonOf = (response) => {
          if (response === null) return ''
          const error = response.error
          const text = error === null || error === undefined ? '' : String(error.message ?? error)
          return text === '' ? JSON.stringify(response).slice(0, 300) : text
        }
        const attempt = async (revision) => (await controller.mutate(ops, revision)) === true
        const work = (async () => {
          if (await attempt(expected)) return { ok: true }
          await new Promise((resolve) => { setTimeout(resolve, 0) })
          const latest = controller.getSnapshot()
          console.warn(`[h-dsh-team-model] 首次保存被拒：期望 revision ${String(expected)}，客户端快照 ${String(latest.revision)}；不带 revision 重试`)
          const retried = expected === undefined ? false : await attempt(undefined)
          if (retried) return { ok: true, healed: true }
          // 两次都不过：用同一 RPC 再问一次，拿宿主原话（可能顺带写成，按成功处理）
          const response = await raw(undefined)
          if (response !== null && response.ok === true) {
            console.warn('[h-dsh-team-model] 控制器两次拒收，但远端写入成功')
            return { ok: true }
          }
          return { ok: false, revision: latest.revision, status: latest.status, reason: reasonOf(response) }
        })()
        const timeout = new Promise((resolve) => { setTimeout(() => resolve({ timedOut: true }), 8000) })
        Promise.race([work, timeout]).then((result) => {
          setSaving(false)
          if (result.timedOut === true) {
            setFailed('保存超时：宿主 8 秒没有回 settings.mutate（写盘 / HMR 锁可能挂住，看 console）')
            return
          }
          if (result.ok === true) { discard(); return }
          setFailed(`保存没有落地（宿主拒绝）｜${result.reason || '宿主没给原因'}｜快照 revision ${result.revision}，status ${result.status}`)
        }, (error) => {
          setSaving(false)
          setFailed(`保存失败：${String((error && error.message) || error)}`)
        })
      }

      // ── 页头：健康行 + 总开关 ────────────────────────────────────────
      const head = h('div', { style: ui.head }, [
        h('span', { key: 'dot', style: ui.dot(healthStyle.color) }),
        h('span', { key: 'text', style: { color: healthStyle.color, fontWeight: 600 } }, healthStyle.text),
        h('span', { key: 'detail', style: ui.hint }, [health.detail, health.at ? ` · ${clockText(health.at)}` : ''].filter(Boolean).join('')),
        h('span', { key: 'gap', style: { flex: '1 1 auto' } }),
        h('span', { key: 'depth', style: ui.hint }, '队员递归：已封顶（全局 maxDepth=1）'),
        h('label', { key: 'enabled', style: { display: 'flex', alignItems: 'center', gap: '6px', cursor: 'pointer' } }, [
          h('input', {
            key: 'box', type: 'checkbox', checked: value !== null && value.enabled === true,
            disabled: value === null || !writable,
            onChange: (event) => edit((next) => { next.enabled = event.target.checked }),
          }),
          h('span', { key: 'label' }, '总开关'),
        ]),
      ])

      if (!ready) {
        const why = status === 'unavailable'
          ? '宿主没有把 h-dsh-team-model 这一行纳入配置表单（该命名空间不在 settings.describe 里）——检查插件行是否加载成功、是否声明了 volatile 配置字段。'
          : status === 'loading'
            ? '正在读配置…'
            : `配置状态：${String(status)}`
        return h('div', { style: ui.root }, [
          h('div', { key: 'head', style: ui.head }, [
            h('span', { key: 'dot', style: ui.dot(healthStyle.color) }),
            h('span', { key: 'text', style: { color: healthStyle.color, fontWeight: 600 } }, healthStyle.text),
            h('span', { key: 'detail', style: ui.hint }, health.detail),
          ]),
          h('div', { key: 'why', style: ui.noteBox }, why),
        ])
      }

      const routeOptions = routes.map((route) => ({
        value: route.key,
        label: `${route.providerName} / ${route.modelName}`,
      }))
      const presetOptions = [{ value: '', label: '继承队长' }].concat((presets === null ? [] : presets).map((preset) => ({
        value: preset.id,
        label: preset.isDefault ? `${preset.name}（默认）` : preset.name,
      })))
      const profileOptions = (value.profiles || []).map((profile) => ({
        value: profile.id,
        label: profile.id || '（未命名）',
      }))

      // ── 左栏：角色档案 ───────────────────────────────────────────────
      const profileRows = (value.profiles || []).map((profile, index) => {
        const route = routes.find((item) => item.provider === profile.provider && item.model === profile.model)
        const effortDeclared = route === undefined ? [] : route.efforts
        const known = route !== undefined || routes.length === 0
        const effortOptions = [{ value: '', label: '（模型默认）' }].concat(effortDeclared.map((effort) => ({ value: effort.id, label: effort.name })))
        const currentRouteKey = routeKey(profile.provider, profile.model)
        const options = routeOptions.slice()
        if (!routes.some((item) => item.key === currentRouteKey)) {
          options.unshift({ value: currentRouteKey, label: `${profile.provider || '?'} / ${profile.model || '?'}（目录里没有）` })
        }
        const presetKnown = profile.preset === '' || presets === null || presets.some((item) => item.id === profile.preset)
        return h('tr', { key: `profile-${index}`, style: known && presetKnown ? null : ui.badRow }, [
          h('td', { key: 'id', style: Object.assign({}, ui.td, { width: '22%' }) }, profile.id === '' && index === value.profiles.length - 1 && profile.isNew === true
            ? h('input', {
              style: ui.input, value: profile.id, placeholder: '如 exec',
              onChange: (event) => edit((next) => { next.profiles[index].id = event.target.value }),
            })
            : h('code', { style: { fontSize: '12px' } }, profile.id || '（待填）')),
          h('td', { key: 'route', style: Object.assign({}, ui.td, { width: '32%' }) }, h(Select, {
            value: currentRouteKey, options, disabled: !writable,
            onChange: (nextKey) => {
              const picked = routeOf(nextKey)
              edit((next) => {
                next.profiles[index].provider = picked.provider
                next.profiles[index].model = picked.model
                const declared = routes.find((item) => item.key === nextKey)
                const effort = String(next.profiles[index].reasoningEffort || '')
                if (effort !== '' && declared !== undefined && !declared.efforts.some((item) => item.id === effort)) next.profiles[index].reasoningEffort = ''
              })
            },
          })),
          h('td', { key: 'effort', style: Object.assign({}, ui.td, { width: '20%' }) }, h(Select, {
            value: String(profile.reasoningEffort || ''),
            options: effortOptions,
            disabled: !writable || effortDeclared.length === 0,
            title: effortDeclared.length === 0 ? '该模型未声明档位' : '思考强度',
            onChange: (nextEffort) => edit((next) => { next.profiles[index].reasoningEffort = nextEffort }),
          })),
          h('td', { key: 'preset', style: Object.assign({}, ui.td, { width: '22%' }) }, h(Select, {
            value: String(profile.preset || ''), options: presetOptions, disabled: !writable,
            onChange: (nextPreset) => edit((next) => { next.profiles[index].preset = nextPreset }),
          })),
          h('td', { key: 'del', style: Object.assign({}, ui.td, { width: '4%', textAlign: 'right' }) }, h('button', {
            style: Object.assign({}, ui.linkBtn, !writable ? ui.disabled : null),
            disabled: !writable,
            title: '删除这个档案（引用它的规则会变成非法态）',
            onClick: () => edit((next) => { next.profiles.splice(index, 1) }),
          }, '×')),
        ])
      })

      const profilesTable = h('table', { key: 'profiles', style: ui.table }, [
        h('thead', { key: 'head' }, h('tr', null, [
          h('th', { key: 'id', style: ui.th }, '档案 id'),
          h('th', { key: 'route', style: ui.th }, '模型'),
          h('th', { key: 'effort', style: ui.th }, '档位'),
          h('th', { key: 'preset', style: ui.th }, '角色套装'),
          h('th', { key: 'del', style: ui.th }, ''),
        ])),
        h('tbody', { key: 'body' }, profileRows),
      ])

      // ── 右栏：匹配规则 ───────────────────────────────────────────────
      function commitNewRule(glob) {
        const text = String(glob || '').trim()
        if (text === '') return
        edit((next) => {
          const first = next.profiles[0]
          next.rules.push({ match: text, profile: first === undefined ? '' : first.id })
        })
        setEmptyRule('')
      }
      const ruleRows = (value.rules || []).map((rule, index) => {
        const known = (value.profiles || []).some((profile) => profile.id === rule.profile)
        return h('tr', { key: `rule-${index}`, style: known ? null : ui.badRow }, [
          h('td', { key: 'n', style: Object.assign({}, ui.td, { width: '8%', color: C.labelSoft }) }, String(index + 1)),
          h('td', { key: 'glob', style: Object.assign({}, ui.td, { width: '40%' }) }, h('input', {
            style: ui.input, value: rule.match, placeholder: 'expert*', disabled: !writable,
            onChange: (event) => edit((next) => { next.rules[index].match = event.target.value }),
          })),
          h('td', { key: 'to', style: Object.assign({}, ui.td, { width: '6%', textAlign: 'center', color: C.labelSoft }) }, '→'),
          h('td', { key: 'profile', style: Object.assign({}, ui.td, { width: '34%' }) }, h(Select, {
            value: String(rule.profile || ''), options: [{ value: '', label: '（选择档案）' }].concat(profileOptions),
            disabled: !writable,
            onChange: (nextProfile) => edit((next) => { next.rules[index].profile = nextProfile }),
          })),
          h('td', { key: 'ops', style: Object.assign({}, ui.td, { width: '12%', textAlign: 'right', whiteSpace: 'nowrap' }) }, [
            h('button', {
              key: 'up', style: Object.assign({}, ui.linkBtn, index === 0 || !writable ? ui.disabled : null), disabled: index === 0 || !writable, title: '上移（更优先）',
              onClick: () => edit((next) => { if (index > 0) [next.rules[index - 1], next.rules[index]] = [next.rules[index], next.rules[index - 1]] }),
            }, '↑'),
            h('button', {
              key: 'down', style: Object.assign({}, ui.linkBtn, index === value.rules.length - 1 || !writable ? ui.disabled : null), disabled: index === value.rules.length - 1 || !writable, title: '下移',
              onClick: () => edit((next) => {
                if (index < next.rules.length - 1) [next.rules[index + 1], next.rules[index]] = [next.rules[index], next.rules[index + 1]]
              }),
            }, '↓'),
            h('button', {
              key: 'del', style: Object.assign({}, ui.linkBtn, !writable ? ui.disabled : null), disabled: !writable, title: '删除这条规则',
              onClick: () => edit((next) => { next.rules.splice(index, 1) }),
            }, '×'),
          ]),
        ])
      })
      const fallbackIndex = (value.rules || []).length - 1
      const hasFallback = fallbackIndex >= 0 && String(value.rules[fallbackIndex].match || '').trim() === '*'
      const fallbackTail = h('div', { key: 'fallback', style: { display: 'flex', alignItems: 'center', gap: '8px' } }, [
        h('label', { key: 'check', style: { display: 'flex', alignItems: 'center', gap: '6px', cursor: 'pointer' } }, [
          h('input', {
            key: 'box', type: 'checkbox', checked: hasFallback, disabled: !writable,
            onChange: (event) => {
              if (event.target.checked) {
                edit((next) => { next.rules.push({ match: '*', profile: next.profiles[0] === undefined ? '' : next.profiles[0].id }) })
              } else {
                edit((next) => { if (next.rules.length > 0 && String(next.rules[next.rules.length - 1].match || '').trim() === '*') next.rules.pop() })
              }
            },
          }),
          h('span', { key: 'label' }, '兜底 *'),
        ]),
        hasFallback ? h(Select, {
          key: 'profile', value: String(value.rules[fallbackIndex].profile || ''),
          options: [{ value: '', label: '（选择档案）' }].concat(profileOptions), disabled: !writable,
          style: { maxWidth: '200px' },
          onChange: (nextProfile) => edit((next) => { next.rules[fallbackIndex].profile = nextProfile }),
        }) : h('span', { key: 'note', style: ui.hint }, '勾选才写：没命中任何规则的队员走这条'),
      ])
      const rulesTable = h('table', { key: 'rules', style: ui.table }, [
        h('thead', { key: 'head' }, h('tr', null, [
          h('th', { key: 'n', style: ui.th }, '#'),
          h('th', { key: 'glob', style: ui.th }, '队员名 glob'),
          h('th', { key: 'arrow', style: ui.th }, ''),
          h('th', { key: 'profile', style: ui.th }, '档案'),
          h('th', { key: 'ops', style: ui.th }, ''),
        ])),
        h('tbody', { key: 'body' }, ruleRows.length > 0 ? ruleRows : [
          h('tr', { key: 'empty' }, h('td', { style: Object.assign({}, ui.td, { colSpan: 5, color: C.labelSoft }) },
            '还没有规则 → 所有队员都继承主会话的路由（点 ＋ 新规则，或勾上兜底 *）')),
        ]),
      ])
      const emptyRow = h('div', { key: 'newrule', style: { display: 'flex', gap: '8px', alignItems: 'center' } }, [
        h('input', {
          key: 'input', style: Object.assign({}, ui.input, { maxWidth: '220px' }),
          value: emptyRule, placeholder: '＋ 新规则：输入 glob 回车',
          disabled: !writable,
          onChange: (event) => setEmptyRule(event.target.value),
          onKeyDown: (event) => { if (event.key === 'Enter') commitNewRule(event.target.value) },
        }),
        h('button', {
          key: 'add', disabled: !writable, style: Object.assign({}, ui.add, !writable ? ui.disabled : null),
          onClick: () => commitNewRule(emptyRule),
        }, '添加'),
      ])

      // ── 页脚：未保存 / 冲突 / 保存 ───────────────────────────────────
      const conflictLine = conflicted
        ? h('div', { key: 'conflict', style: { display: 'flex', alignItems: 'center', gap: '8px' } }, [
          h('span', { style: ui.bad }, '设置已在别处更新，草稿还在（保存会覆盖别人的改动，默认不许覆盖）'),
          h('button', { key: 'reload', style: ui.btn, onClick: discard }, '放弃并重读'),
        ])
        : null
      const problemLines = problems.length > 0
        ? h('div', { key: 'problems', style: ui.bad }, problems.slice(0, 3).join('；') + (problems.length > 3 ? ` …等 ${problems.length} 项` : ''))
        : null
      const failedLine = failed !== '' ? h('div', { key: 'failed', style: ui.bad }, failed) : null

      const foot = h('div', { key: 'foot', style: ui.foot }, [
        h('span', { key: 'n', style: ui.hint }, dirty ? `${problems.length > 0 ? `${problems.length} 处待修 · ` : ''}未保存` : '没有改动'),
        h('button', { key: 'discard', style: Object.assign({}, ui.btn, !dirty || saving ? ui.disabled : null), disabled: !dirty || saving, onClick: discard }, '放弃'),
        h('button', {
          key: 'save',
          disabled: !dirty || conflicted || saving || problems.length > 0,
          style: Object.assign({}, ui.btnPrimary, !dirty || conflicted || saving || problems.length > 0 ? ui.disabled : null),
          onClick: save,
        }, saving ? '保存中…' : '保存'),
      ])

      return h('div', { style: ui.root }, [
        head,
        h('div', { key: 'panels', style: ui.panel }, [
          h('section', { key: 'profiles', style: ui.col }, [
            h('div', { key: 'head', style: ui.colHead }, ['角色档案', h('span', { key: 'hint', style: ui.hint }, 'id 不可改名，只能新建 / 删除')]),
            profilesTable,
            h('button', {
              key: 'add',
              disabled: !writable,
              style: Object.assign({}, ui.add, !writable ? ui.disabled : null),
              onClick: () => edit((next) => {
                next.profiles.push({ id: '', provider: '', model: '', reasoningEffort: '', preset: '', isNew: true })
              }),
            }, '＋ 新档案'),
            candidates.errors.length > 0
              ? h('div', { key: 'err', style: ui.bad }, candidates.errors.join('；') + '（候选缺失时只能沿用现有值）')
              : null,
          ]),
          h('section', { key: 'rules', style: ui.col }, [
            h('div', { key: 'head', style: ui.colHead }, ['匹配规则', h('span', { key: 'hint', style: ui.hint }, '自上而下，第一条命中即停')]),
            rulesTable,
            emptyRow,
            fallbackTail,
          ]),
        ]),
        conflictLine,
        problemLines,
        failedLine,
        foot,
      ])
    }

    /** slot owner：summary 只画一行字（行没有 description 时才渲染）；page 画整页。 */
    function Entry(props) {
      if (props.view === 'summary') return h('span', null, '团队模型')
      if (props.controller === null || props.controller === undefined) {
        // 两种「没有 form」要分开报，不然排障会跑错方向（见交接页排障表）。
        const why = props.hasConfigForms
          ? `宿主没有把 ${NS} 这一行纳入配置表单（configForms 里没有这个命名空间）。`
          : '宿主没有 configForms 服务：这一行拿不到配置通道，页面无法读写（检查宿主版本）。'
        return h('p', { style: ui.noteBox }, why + '　console 里搜 [h-dsh-team-model] 看细节。')
      }
      return h(Page, { controller: props.controller, form: props.form, ctx: props.ctx })
    }

    /**
     * 注册 slot 是「这一行有没有配置页」的唯一开关：apply 里任何一步抛错，slot 都会静默消失
     * （宿主不报错、页面也没有任何提示）。所以这里全程 try/catch，并且**先注册 slot 再取控制器**——
     * 即使拿不到 form，也要留下一块能自证的降级页面 + console 线索。
     */
    function apply(ctx) {
      let configForms
      try {
        configForms = ctx.configForms ?? (typeof ctx.get === 'function' ? ctx.get('configForms') : undefined)
      } catch (error) {
        console.error('[h-dsh-team-model] 读 configForms 服务失败', error)
      }
      const hasConfigForms = configForms !== undefined && configForms !== null
      let controller = null
      if (hasConfigForms && typeof configForms.get === 'function') {
        try {
          controller = configForms.get(NS) ?? null
        } catch (error) {
          console.error(`[h-dsh-team-model] configForms.get('${NS}') 抛错：该命名空间没被宿主 serve`, error)
        }
      }
      console.info(`[h-dsh-team-model] client apply：configForms=${hasConfigForms} controller=${controller !== null}`)
      const render = (props) => h(Entry, Object.assign({}, props, { controller, hasConfigForms, ctx }))
      ctx.slots.inject(SLOT, () => ctx.slots.register({ name: SLOT, key: KEY }, render))
      console.info(`[h-dsh-team-model] slot 已注册 ${SLOT} key=${KEY}`)
      // 卸载时把页面持有的控制器一并释放（controller.dispose 是 async，忽略返回）。
      if (controller !== null && typeof controller.dispose === 'function') {
        ctx.effect(() => () => { try { controller.dispose() } catch { /* 卸载期失败不上报 */ } }, 'h-dsh-team-model: config form')
      }
    }

    exports.apply = apply
    exports.inject = inject
    exports.KEY = KEY
    return module.exports
  },
})
