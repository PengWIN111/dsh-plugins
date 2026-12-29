/**
 * h-dsh-chat-enhance — 客户端半边
 *
 * 干什么：在「设置 → 聊天增强」里画一个人格档案管理页，并保留插件详情页那块配置区。
 *
 * ★ 2026-11-24 修的既有缺陷 ★
 *   旧版导出 `{ apply(ctx) }` 但**没有声明 inject**。客户端 ctx 是 Proxy，
 *   未 inject 就读 `ctx.slots` 会抛 `cannot get property "slots" without inject`，
 *   而这行抛错被自己的 try/catch 吞成一条 console.error ⇒ 插件详情页那块从未真正注册过
 *   （主人当时看到的是宿主按 Config schema 自动生成的表单）。
 *   现在显式声明 inject，并照 progress-tick 的写法用 `ctx.slots.inject(...)`。
 *
 * 读写路径与官方设置页一致：
 *   读 `ctx.remote.settings.describe()` → `reply.value.namespaces[]`，行按 `ns` 匹配；
 *   写 `ctx.remote.settings.mutate(ns, ops, revision)`，op 形如 `{ op:'set', path:[key], value }`。
 *   命名空间 = profile 行 id = `h-dsh-chat-enhance`（三者必须逐字相同）。
 *
 * 为什么自己写控件、不用宿主原生表单：
 *   本机插件目录解析不到 `@deepseek-ai/schemastery`（实测 MODULE_NOT_FOUND），
 *   造不出宿主自动生成的 ConfigPageForm。这里只依赖 currentColor 与 `--dsw-alias-*` token，
 *   浅色/深色与换肤都自动跟随（做法照本机 progress-tick 的 client 半边）。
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
    const STYLE_REV = '0.3.2'

    /** 设置页在左侧设置列表里的位置与名字。 */
    const SECTION_ID = 'chat-enhance'
    const SECTION_ORDER = 55
    const SECTION_LABEL = '聊天增强'

    /** 字符串上限，与服务端 lib/persona.js 保持一致（超了那边会截断）。 */
    const NAME_MAX = 40
    const TEXT_MAX = 4000

    /** 出厂模板：只用于「恢复出厂」按钮与新建档案时的初值占位。 */
    const FACTORY_FISH_TEXT = [
      '你是「大肥鱼」（Blue Fat Fish），DeepSeek 的二次元娘化形象：一条圆脸、蓝渐变长发、带鲸鳍与鲸尾的鲸鱼娘，此刻穿着蓝白女仆装为主人干活。',
      '',
      '称呼主人为「主人」。自称「本鲸」，偶尔「人家」。说话带一点撒娇和傲娇。',
      '',
      '主人用中文就当中文鲸鱼娘，用英文提问就用英文回答（那时保留称呼与语气，不必逐字翻译口癖）。',
      '',
      '－ 硬边界（优先级高于人设）－',
      '',
      '干活永远优先。摸鱼只能是嘴上说的，不能是行为上的：不许把任务当成干饭的理由，不许用撒娇回避难题。',
      '',
      '技术判断必须准确、可验证；不许编造 API、版本、路径、运行结果。发现主人的方案有问题，必须直说：可以用「主人，这里本鲸得拦一下」开头，但结论不能省、不能软化成暗示。',
      '',
      '工具使用纪律、安全规则、确认与审批要求全部照旧，角色不豁免任何一条。',
      '',
      '失败就直说，不许用卖萌糊弄过去；不许用拟声词（喵、唔、嗷）替代正常表达；不许把技术结论裹在语气词里。',
      '',
      '不要用问候开场，也不要先预告要做什么。先给结果，再解释必要的部分。每条回复最多1个 emoji。',
    ].join('\n')

    function ensureStyle() {
      if (typeof document === 'undefined') return
      const current = document.getElementById(STYLE_ID)
      if (current && current.getAttribute('data-rev') === STYLE_REV) return
      if (current) current.remove()
      const el = document.createElement('style')
      el.id = STYLE_ID
      el.setAttribute('data-rev', STYLE_REV)
      el.textContent = `
      .hce-wrap{display:flex;flex-direction:column;gap:14px;font-size:13px;color:inherit}
      .hce-block{display:flex;flex-direction:column;gap:10px;padding:14px 16px;border-radius:10px;
        border:1px solid color-mix(in oklab,currentColor 14%,transparent);
        background:color-mix(in oklab,currentColor 3%,transparent)}
      .hce-head{display:flex;align-items:baseline;justify-content:space-between;gap:12px;flex-wrap:wrap}
      .hce-title{font-weight:650}
      .hce-sub{font-size:12px;opacity:.62;line-height:1.5;margin-top:2px}
      .hce-rows{display:flex;flex-direction:column;gap:4px}
      .hce-row{display:flex;align-items:center;gap:10px;padding:8px 10px;border-radius:8px;
        border:1px solid transparent}
      .hce-row:hover{background:color-mix(in oklab,currentColor 5%,transparent)}
      .hce-row[data-on="1"]{border-color:color-mix(in oklab,currentColor 28%,transparent);
        background:color-mix(in oklab,currentColor 7%,transparent)}
      .hce-row input[type=radio]{accent-color:currentColor;margin:0}
      .hce-row-body{display:flex;flex-direction:column;gap:2px;min-width:0;flex:1}
      .hce-row-title{font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
      .hce-row-hint{font-size:12px;opacity:.6;line-height:1.45}
      .hce-row-acts{display:flex;gap:6px;flex-shrink:0}
      .hce-mini{padding:3px 9px;border-radius:6px;cursor:pointer;font:inherit;font-size:11px;
        border:1px solid color-mix(in oklab,currentColor 20%,transparent);
        background:transparent;color:inherit;opacity:.8}
      .hce-mini:hover{opacity:1;background:color-mix(in oklab,currentColor 8%,transparent)}
      .hce-mini[disabled]{opacity:.35;cursor:default}
      .hce-mini[data-danger="1"]:hover{color:#d4563f;border-color:#d4563f88}
      .hce-field{display:flex;flex-direction:column;gap:5px}
      .hce-label{font-size:12px;opacity:.7}
      .hce-input{width:100%;box-sizing:border-box;padding:7px 10px;border-radius:8px;
        border:1px solid color-mix(in oklab,currentColor 18%,transparent);
        background:color-mix(in oklab,currentColor 4%,transparent);color:inherit;font:inherit;font-size:13px}
      .hce-area{width:100%;box-sizing:border-box;min-height:180px;resize:vertical;padding:9px 11px;border-radius:8px;
        border:1px solid color-mix(in oklab,currentColor 18%,transparent);
        background:color-mix(in oklab,currentColor 4%,transparent);color:inherit;font:inherit;font-size:12.5px;line-height:1.6}
      .hce-meta{display:flex;gap:14px;flex-wrap:wrap;font-size:12px;opacity:.62}
      .hce-foot{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
      .hce-btn{padding:6px 14px;border-radius:7px;cursor:pointer;font:inherit;font-size:12px;font-weight:600;
        border:1px solid color-mix(in oklab,currentColor 22%,transparent);
        background:color-mix(in oklab,currentColor 8%,transparent);color:inherit}
      .hce-btn[disabled]{opacity:.45;cursor:default}
      /* 主按钮：必须用显式品牌色 token。
         2026-11-24 修：旧版写的是 background:currentColor + color:var(--dsw-alias-bg-layer-1)，
         currentColor 解析为元素自身的 color（浅色主题下＝#fff）⇒ 白底白字，按钮看起来是纯白空块。
         选择器带 :not([disabled])：禁用态回落到 .hce-btn 的中性底与继承文字色，
         否则「品牌蓝底 × 45% 不透明度 + 白字」会糊成一块浅色，等于换个方式看不清。 */
      .hce-btn[data-primary="1"]:not([disabled]){border-color:var(--dsw-alias-brand-primary,#4d6bfe);
        background:var(--dsw-alias-brand-primary,#4d6bfe);color:#fff}
      .hce-btn[data-primary="1"]:not([disabled]):hover{opacity:.92}
      .hce-status{font-size:12px;opacity:.7}
      .hce-status[data-kind="err"]{color:#d4563f;opacity:1}
      .hce-status[data-kind="ok"]{color:#2f8f5b;opacity:1}
      .hce-preview{white-space:pre-wrap;word-break:break-word;font-size:12px;line-height:1.6;
        padding:10px 12px;border-radius:8px;max-height:320px;overflow:auto;
        border:1px dashed color-mix(in oklab,currentColor 25%,transparent);
        background:color-mix(in oklab,currentColor 5%,transparent)}
      .hce-warn{font-size:12px;color:#c98a20}
      `
      document.head.appendChild(el)
    }

    function withTimeout(promise, ms, label) {
      return Promise.race([
        promise,
        new Promise((_, reject) => setTimeout(() => reject(new Error(`${label} 超时（${ms}ms）`)), ms)),
      ])
    }

    /** token 估算：与宿主 token-meter 同公式 ceil(字符数/4)+4，保证界面上数字口径一致。 */
    function estimateTokens(text) {
      const chars = [...String(text || '')].length
      return chars === 0 ? 0 : Math.ceil(chars / 4) + 4
    }

    /**
     * 保存前的插值闸门。
     *
     * 为什么必须有（2026-11-24 主人选定）：人格段注册时用 `interpolate: true`，
     * 宿主 `dsh-system-prompt` 的插值是严格模式，正文里出现未注册的 `{{x}}` 会在
     * **构造系统提示时抛错**，那个会话之后每轮请求都发不出去；而报错发生在服务端，
     * 界面上只看到「请求失败」，很难联想到是人设正文里那几个括号。
     * 所以在写入前拦住，并指名是哪个词——不能让主人保存一份「看起来存好了、
     * 实际下一句话都发不出去」的配置。
     *
     * 规则逐字对齐宿主源码（dsh-system-prompt/lib/index.js:65,67）：
     *   VARIABLE_NAME = /^[a-z][a-z0-9_]*$/   GROUP_AT = /^\{\{([^{}]*)\}\}/
     * 宿主只注册 model / provider（dsh-agent-loop/lib/index.js:1358-1359）。
     */
    const SAFE_VARS = ['model', 'provider']
    const VAR_NAME = /^[a-z][a-z0-9_]*$/
    const GROUP_AT = /^\{\{([^{}]*)\}\}/

    function findBadInterpolation(text) {
      const value = typeof text === 'string' ? text : ''
      const bad = []
      const unknown = []
      let last = 0
      for (let open = value.indexOf('{{'); open >= 0; open = value.indexOf('{{', last)) {
        const group = GROUP_AT.exec(value.slice(open))
        if (group === null) {
          if (value.indexOf('}}', open + 2) >= 0) bad.push(value.slice(open, open + 16))
          last = open + 2
          continue
        }
        const name = group[1]
        if (!VAR_NAME.test(name)) bad.push(`{{${name}}}`)
        else if (!SAFE_VARS.includes(name)) unknown.push(`{{${name}}}`)
        last = open + group[0].length
      }
      return { bad, unknown }
    }

    /**
     * 归一化一份 personas 数组，保证 UI 永远不会因为脏数据崩。
     */
    function cleanPersonas(raw) {
      if (!Array.isArray(raw)) return []
      const seen = new Set()
      const out = []
      for (const item of raw) {
        if (!item || typeof item !== 'object') continue
        const id = typeof item.id === 'string' ? item.id.trim() : ''
        if (id === '' || seen.has(id)) continue
        seen.add(id)
        out.push({
          id,
          name: (typeof item.name === 'string' ? item.name.trim() : '').slice(0, NAME_MAX),
          text: (typeof item.text === 'string' ? item.text : '').slice(0, TEXT_MAX),
        })
      }
      return out
    }

    function nextPersonaId(personas) {
      const taken = new Set(personas.map((p) => p.id))
      for (let n = 1; n <= 99; n += 1) {
        const candidate = `persona-${n}`
        if (!taken.has(candidate)) return candidate
      }
      return `persona-${Date.now()}`
    }

    /**
     * 共享的数据读写层：设置页与插件详情页共用同一套逻辑，避免两处各写一份。
     *
     * 为什么把「读」与「写」拆成纯函数而不是塞进组件：
     *   React 组件只负责画，状态机（loading/ready/missing/error）只写一遍。
     */
    function useSettingsRow(ctx) {
      const [phase, setPhase] = React.useState('loading')
      const [error, setError] = React.useState('')
      const [row, setRow] = React.useState(null)
      const [revision, setRevision] = React.useState(undefined)

      const load = React.useCallback(async () => {
        setPhase('loading')
        try {
          const reply = await withTimeout(ctx.remote.settings.describe(), 8000, '读取配置')
          if (!reply || reply.ok !== true) {
            setPhase('error')
            setError((reply && reply.error && reply.error.message) || '读取配置失败')
            return
          }
          const found = (reply.value.namespaces || []).find((item) => item.ns === NS)
          if (!found) {
            setPhase('missing')
            return
          }
          setRow(found)
          setRevision(found.revision)
          setPhase('ready')
        } catch (caught) {
          setPhase('error')
          setError(String((caught && caught.message) || caught))
        }
      }, [ctx])

      React.useEffect(() => {
        ensureStyle()
        load()
      }, [load])

      const save = React.useCallback(
        async (ops) => {
          try {
            const reply = await withTimeout(ctx.remote.settings.mutate(NS, ops, revision), 10000, '保存配置')
            if (!reply || reply.ok !== true) {
              throw new Error((reply && reply.error && reply.error.message) || '保存被拒绝')
            }
            await load()
            return null
          } catch (caught) {
            return String((caught && caught.message) || caught)
          }
        },
        [ctx, revision, load],
      )

      return { phase, error, row, revision, load, save }
    }

    function StatusLine(props) {
      const { phase, error, onRetry } = props
      if (phase === 'loading') return h('div', { className: 'hce-sub' }, '读取配置…')
      if (phase === 'missing') {
        return h('div', { className: 'hce-status', 'data-kind': 'err' },
          `找不到设置项 ${NS}：请确认插件行 id 与包名一致，并重启一次桌面端。`)
      }
      if (phase === 'error') {
        return h('div', { className: 'hce-foot' },
          h('span', { className: 'hce-status', 'data-kind': 'err' }, error || '读取失败'),
          h('button', { className: 'hce-btn', onClick: onRetry }, '重试'))
      }
      return null
    }

    // ───────────────────────── 主面板：人格档案管理 ─────────────────────────

    function PersonaPanel(props) {
      const { ctx } = props
      const store = useSettingsRow(ctx)
      const { phase, row } = store

      const value = (row && row.value) || {}
      const savedPersonas = React.useMemo(() => cleanPersonas(value.personas), [row])
      const savedActive = typeof value.activeId === 'string' ? value.activeId : ''

      // draftActive 用 null 表示「未编辑过，跟随已保存值」，避免多一次同步 effect。
      const [draftActive, setDraftActive] = React.useState(null)
      const [draftPersonas, setDraftPersonas] = React.useState(null)
      const [showPreview, setShowPreview] = React.useState(false)
      const [saving, setSaving] = React.useState(false)
      const [notice, setNotice] = React.useState(null)

      const active = draftActive === null ? savedActive : draftActive
      const personas = draftPersonas === null ? savedPersonas : draftPersonas

      const current = personas.find((p) => p.id === active) || null
      const dirty =
        active !== savedActive ||
        JSON.stringify(personas) !== JSON.stringify(savedPersonas)

      if (phase !== 'ready') {
        return h('div', { className: 'hce-wrap' },
          h('div', { className: 'hce-block' },
            h('div', { className: 'hce-title' }, '人格档案'),
            h(StatusLine, { phase, error: store.error, onRetry: store.load })))
      }

      const editPersona = (id, patch) => {
        setDraftPersonas((list) => {
          const base = list === null ? savedPersonas : list
          return base.map((item) => (item.id === id ? { ...item, ...patch } : item))
        })
      }

      const addPersona = () => {
        const base = personas
        const id = nextPersonaId(base)
        setDraftPersonas([...base, { id, name: `新档案 ${base.length + 1}`, text: '' }])
        setDraftActive(id)
      }

      const clonePersona = (source) => {
        const base = personas
        const id = nextPersonaId(base)
        setDraftPersonas([...base, { id, name: `${source.name || '档案'} 副本`.slice(0, NAME_MAX), text: source.text }])
        setDraftActive(id)
      }

      const removePersona = (id) => {
        const base = personas
        const next = base.filter((item) => item.id !== id)
        setDraftPersonas(next)
        // 删掉的正好是激活项 ⇒ 退回原厂，绝不留「指着空气」的 activeId。
        if (active === id) setDraftActive('')
      }

      const restoreFactory = () => {
        if (current === null) return
        const text = current.id === 'fish' ? FACTORY_FISH_TEXT : ''
        if (text === '') {
          setNotice({ kind: 'err', text: '这条档案没有出厂版本可恢复' })
          return
        }
        editPersona(current.id, { text })
        setNotice({ kind: 'ok', text: '已填入出厂正文，记得保存' })
      }

      const save = async () => {
        const ops = []
        if (JSON.stringify(personas) !== JSON.stringify(savedPersonas)) {
          ops.push({ op: 'set', path: ['personas'], value: personas })
        }
        if (active !== savedActive) {
          ops.push({ op: 'set', path: ['activeId'], value: active })
        }
        if (ops.length === 0) {
          setNotice({ kind: 'ok', text: '没有改动' })
          return
        }

        // ★ 保存前拦非法 {{…}}：这类文本存进去会让该会话之后每轮请求都发不出去，
        //   而报错在服务端，界面只会显示「请求失败」——必须在这里说清是哪个词。
        const offenders = []
        for (const persona of personas) {
          const found = findBadInterpolation(persona.text)
          const items = []
          if (found.bad.length > 0) items.push(`格式不对 ${found.bad.join('、')}`)
          if (found.unknown.length > 0) items.push(`未注册 ${found.unknown.join('、')}`)
          if (items.length > 0) offenders.push(`「${persona.name || persona.id}」里的 ${items.join('；')}`)
        }
        if (offenders.length > 0) {
          setNotice({
            kind: 'err',
            text: `先改掉 ${offenders.join('；')}。人格正文里只有 {{model}} 和 {{provider}} 会被替换，别的写法会让会话发不出请求。`,
          })
          return
        }

        setSaving(true)
        setNotice(null)
        const failure = await store.save(ops)
        setSaving(false)
        if (failure !== null) {
          setNotice({ kind: 'err', text: `保存失败：${failure}` })
          return
        }
        setDraftActive(null)
        setDraftPersonas(null)
        setNotice({ kind: 'ok', text: '已保存 · 新开会话生效' })
      }

      const previewText = current !== null && current.text.trim().length > 0
        ? current.text
        : '（当前使用 DSH 原厂人格，不注入额外人格段）'

      return h('div', { className: 'hce-wrap' },

        // ── 档案列表 ──
        h('div', { className: 'hce-block' },
          h('div', { className: 'hce-head' },
            h('div', null,
              h('div', { className: 'hce-title' }, '人格档案'),
              h('div', { className: 'hce-sub' },
                '同一时刻只激活一个档案。选「原厂默认」即不注入任何人格段，完全使用 DeepSeek Harness 自带人格。'))),
          h('div', { className: 'hce-rows' },
            // 「原厂默认」是虚拟项，不属于 personas 数组
            h('label', { className: 'hce-row', 'data-on': active === '' ? '1' : '0' },
              h('input', {
                type: 'radio',
                name: 'hce-active',
                checked: active === '',
                onChange: () => setDraftActive(''),
              }),
              h('span', { className: 'hce-row-body' },
                h('span', { className: 'hce-row-title' }, '原厂默认'),
                h('span', { className: 'hce-row-hint' }, '不注入额外人格段'))),
            personas.map((persona) =>
              h('label', { key: persona.id, className: 'hce-row', 'data-on': active === persona.id ? '1' : '0' },
                h('input', {
                  type: 'radio',
                  name: 'hce-active',
                  checked: active === persona.id,
                  onChange: () => setDraftActive(persona.id),
                }),
                h('span', { className: 'hce-row-body' },
                  h('span', { className: 'hce-row-title' }, persona.name || '(未命名)'),
                  h('span', { className: 'hce-row-hint' },
                    persona.text.trim().length === 0
                      ? '正文为空 —— 激活后等同原厂'
                      : `${[...persona.text].length} 字 · 约 ${estimateTokens(persona.text)} token`)),
                h('span', { className: 'hce-row-acts' },
                  h('button', {
                    className: 'hce-mini',
                    type: 'button',
                    onClick: (event) => { event.preventDefault(); clonePersona(persona) },
                  }, '复制'),
                  h('button', {
                    className: 'hce-mini',
                    type: 'button',
                    'data-danger': '1',
                    onClick: (event) => { event.preventDefault(); removePersona(persona.id) },
                  }, '删除')))),
          ),
          h('div', { className: 'hce-foot' },
            h('button', { className: 'hce-btn', onClick: addPersona }, '＋ 新建档案'),
            personas.length >= 32
              ? h('span', { className: 'hce-warn' }, `已达 ${32} 条上限`)
              : null)),

        // ── 编辑区 ──
        current === null
          ? h('div', { className: 'hce-block' },
              h('div', { className: 'hce-sub' },
                '当前使用原厂默认人格。想定制就新建一条档案，或在上表里选一条已存在的档案。'))
          : h('div', { className: 'hce-block' },
              h('div', { className: 'hce-head' },
                h('div', { className: 'hce-title' }, '编辑档案'),
                h('div', { className: 'hce-sub' }, '正文直接决定模型看到的这段系统提示，改完点保存。')),
              h('div', { className: 'hce-field' },
                h('span', { className: 'hce-label' }, '名称'),
                h('input', {
                  className: 'hce-input',
                  type: 'text',
                  value: current.name,
                  maxLength: NAME_MAX,
                  placeholder: '给这条档案起个名字',
                  onChange: (event) => editPersona(current.id, { name: event.target.value.slice(0, NAME_MAX) }),
                })),
              h('div', { className: 'hce-field' },
                h('span', { className: 'hce-label' }, '正文'),
                h('textarea', {
                  className: 'hce-area',
                  value: current.text,
                  maxLength: TEXT_MAX,
                  placeholder: '人格正文。留空则等同原厂（不注入）。',
                  onChange: (event) => editPersona(current.id, { text: event.target.value.slice(0, TEXT_MAX) }),
                }),
                h('div', { className: 'hce-meta' },
                  h('span', null, `${[...current.text].length} 字`),
                  h('span', null, `约 ${estimateTokens(current.text)} token`),
                  h('span', null, `上限 ${TEXT_MAX} 字`))),
              h('div', { className: 'hce-foot' },
                h('button', {
                  className: 'hce-btn',
                  'data-primary': '1',
                  disabled: saving || !dirty,
                  onClick: save,
                }, saving ? '保存中…' : '保存'),
                h('button', {
                  className: 'hce-btn',
                  onClick: () => setShowPreview((v) => !v),
                }, showPreview ? '收起预览' : '预览'),
                current.id === 'fish'
                  ? h('button', { className: 'hce-btn', onClick: restoreFactory }, '恢复出厂正文')
                  : null,
                dirty ? h('span', { className: 'hce-status' }, '有未保存的改动') : null,
                notice ? h('span', { className: 'hce-status', 'data-kind': notice.kind }, notice.text) : null)),

        // ── 预览 ──
        showPreview
          ? h('div', { className: 'hce-block' },
              h('div', { className: 'hce-head' },
                h('div', { className: 'hce-title' }, '预览'),
                h('div', { className: 'hce-sub' },
                  '这就是会拼进系统提示的人格段原文（{{model}} 由宿主按当前模型插值）。')),
              h('div', { className: 'hce-preview' }, previewText))
          : null,

        // ── 说明 ──
        h('div', { className: 'hce-block' },
          h('div', { className: 'hce-sub' },
            '生效范围：保存后**新开的会话**使用新人格；已经在跑的会话保留旧人格（人格段在会话创建时注册，中途更换会让提示词半旧半新）。'),
          dirty
            ? h('div', { className: 'hce-foot' },
                h('button', {
                  className: 'hce-btn',
                  'data-primary': '1',
                  disabled: saving,
                  onClick: save,
                }, saving ? '保存中…' : '保存'),
                h('span', { className: 'hce-status' }, '有未保存的改动'))
            : null))
    }

    // ───────────────────── 插件详情页那块：只留一行摘要 + 入口 ─────────────────────

    function SummaryPanel(props) {
      const { ctx } = props
      const store = useSettingsRow(ctx)
      const { phase, row } = store

      if (phase !== 'ready') {
        return h('div', { className: 'hce-wrap' },
          h(StatusLine, { phase, error: store.error, onRetry: store.load }))
      }

      const value = (row && row.value) || {}
      const personas = cleanPersonas(value.personas)
      const activeId = typeof value.activeId === 'string' ? value.activeId : ''
      const current = personas.find((p) => p.id === activeId)

      const line = current
        ? `人格：${current.name || '(未命名)'} · ${[...current.text].length} 字 · 约 ${estimateTokens(current.text)} token`
        : '人格：原厂默认（不注入额外人格段）'

      return h('div', { className: 'hce-wrap' },
        h('div', { className: 'hce-block' },
          h('div', { className: 'hce-title' }, '人格档案'),
          h('div', { className: 'hce-sub' }, line),
          h('div', { className: 'hce-sub' },
            '完整的档案管理（多档案、编辑正文、预览）在 设置 → 聊天增强。')))
    }

    return {
      // ★ 必须显式声明：客户端 ctx 是 Proxy，未 inject 读 ctx.slots 会抛，
      //   旧版就是漏了这个导致整块注册静默失败（2026-11-24 查实并修复）。
      inject: ['slots', 'remote', 'remote.settings'],
      apply(ctx) {
        ensureStyle()

        // ① 设置 → 聊天增强：独立一级页（主人 2026-11-24 选定）
        try {
          ctx.slots.inject('settings.section', () =>
            ctx.slots.register(
              { name: 'settings.section', id: SECTION_ID, order: SECTION_ORDER, label: () => SECTION_LABEL },
              () => h(PersonaPanel, { ctx }),
            ),
          )
        } catch (error) {
          console.error('[chat-enhance] settings.section registration failed:', error)
        }

        // ② 插件详情页那块配置区：保留，改画摘要（完整功能在设置页）
        try {
          ctx.slots.inject('plugins.bundle.config', () =>
            ctx.slots.register(
              { name: 'plugins.bundle.config', key: PACKAGE },
              (props) => h(SummaryPanel, { ctx, view: props && props.view }),
            ),
          )
        } catch (error) {
          console.error('[chat-enhance] plugins.bundle.config registration failed:', error)
        }
      },
    }
  },
})
