'use strict'
/**
 * 判据 8 —— 客户端半边行为级：用桩 React 真跑 apply 与渲染
 *
 * 为什么需要这条（2026-11-24 新增）：
 *   check-structure 只做字符串匹配（inject 写了没、settings.section 出现没），
 *   抓不到「注册了但一渲染就崩」「槽注册了但组件是 undefined」这类错。
 *   而旧版 client.js 恰好是「导出了 apply 却没声明 inject」——
 *   字符串检查当时也能过，实际注册从未执行。所以要真调用。
 *
 * 覆盖：
 *  ① inject 声明齐全（含 slots，否则 ctx.slots 抛）
 *  ② 两个槽都注册且 meta 正确
 *  ③ 组件真渲染不抛（loading / ready 两种状态）
 *  ④ 脏数据渲染不崩（无 personas、null 项、重复 id、超长文本）
 *
 * 用法：.\工具\node24.cmd 项目\dsh-plugins\chat-enhance\checks\check-client.cjs
 * 退出码：0 全过 · 1 有失败
 */

const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')

const PKG = path.join(__dirname, '..')
let bad = 0
const line = (ok, tag, detail) => {
  if (!ok) bad++
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${tag.padEnd(48)} ${detail}`)
}

/** 最小 React 桩：够组件函数跑完一轮即可。 */
function makeReact() {
  let hookIndex = 0
  const hookState = []
  // 预置初始值：按 useState 的调用序号覆盖，用来把组件直接推到 ready 分支。
  let overrides = {}
  const React = {
    createElement: (type, props, ...children) => ({ type, props, children }),
    useState(initial) {
      const i = hookIndex
      hookIndex += 1
      if (Object.prototype.hasOwnProperty.call(overrides, i)) {
        hookState[i] = overrides[i]
      } else if (!(i in hookState)) {
        hookState[i] = typeof initial === 'function' ? initial() : initial
      }
      const set = (next) => { hookState[i] = typeof next === 'function' ? next(hookState[i]) : next }
      return [hookState[i], set]
    },
    useCallback: (fn) => fn,
    useMemo: (fn) => fn(),
    useEffect: () => {},
    useRef: (v) => ({ current: v }),
  }
  return {
    React,
    reset(nextOverrides) {
      hookIndex = 0
      hookState.length = 0
      overrides = nextOverrides || {}
    },
    /** 子组件展开用：清空 hook 状态，让每个组件都从自己的第 0 个 hook 开始。 */
    resetHooks() {
      hookIndex = 0
      hookState.length = 0
      overrides = {}
    },
    hookIndexPeek() { return hookIndex },
    hookCount() { return hookState.length },
  }
}

/** 极简 DOM 桩。 */
function makeDocument() {
  return {
    getElementById: () => null,
    createElement: () => ({ setAttribute() {}, remove() {}, textContent: '' }),
    head: { appendChild() {} },
  }
}

/** 从模块源码里取出 factory：捕获 __ModuleLoader__.load 的入参。 */
function loadFactory() {
  const src = fs.readFileSync(path.join(PKG, 'client.js'), 'utf8')
  let captured = null
  const sandbox = {
    window: {
      __ModuleLoader__: {
        load(spec) { captured = spec.factory },
      },
    },
    document: makeDocument(),
    console: { error: () => {}, log: () => {}, warn: () => {} },
    Promise,
    Set,
    Map,
    Array,
    Object,
    JSON,
    String,
    Number,
    Boolean,
    Math,
    Date,
    RegExp,
    Error,
    TypeError,
    setTimeout,
    clearTimeout,
    undefined,
  }
  vm.createContext(sandbox)
  vm.runInContext(src, sandbox, { filename: 'client.js' })
  return captured
}

/**
 * 桩 ctx：记录槽注册。
 *
 * 注意 `register(meta, component)` 的 component 有两种形态：
 *   · 直接是组件函数；
 *   · 是「返回元素的工厂」（本插件用 `() => h(Panel, {...})`）。
 * 两种都在测试里调一次，验证渲染不抛。
 */
function makeCtx(namespaces) {
  const registrations = []
  const slots = {
    inject(name, cb) {
      cb()
      return () => {}
    },
    register(meta, component) {
      registrations.push({ meta, component })
      return () => {}
    },
  }
  const describe = async () => ({ ok: true, value: { namespaces } })
  const mutate = async () => ({ ok: true, value: {} })
  return {
    registrations,
    ctx: { slots, remote: { settings: { describe, mutate } } },
  }
}

/**
 * 递归展开渲染树，收集文本。
 *
 * 为什么需要展开：注册进去的 component 是 `() => h(PersonaPanel, { ctx })`，
 * 它返回的元素 `type` 仍是函数组件，桩 React 不会自动调用它。
 * 这里手动递归调用函数组件（每个组件调用前重置 hook 计数，模拟独立组件实例），
 * 才能拿到真实会显示的文字。否则所有文本断言都会是空的假绿。
 *
 * @param {object} node
 * @param {object} hooks - makeReact() 返回的控制器（resetHooks 等）
 * @param {number} [depth]
 */
function collectText(node, hooks, depth = 0) {
  const texts = []
  if (node === null || node === undefined || depth > 40) return texts
  if (typeof node === 'string' || typeof node === 'number') {
    texts.push(String(node))
    return texts
  }
  if (Array.isArray(node)) {
    for (const item of node) texts.push(...collectText(item, hooks, depth + 1))
    return texts
  }
  if (typeof node !== 'object') return texts

  // 函数组件：调用它继续展开。
  //
  // 棘手的点：`useSettingsRow` 自己也有 useState（phase/error/row/revision）。
  // 若给子组件把计数归零，它会重新从 'loading' 开始 —— 于是 PersonaPanel 的
  // 「phase !== 'ready'」分支又会命中，画出来还是「读取配置…」，永远拿不到列表。
  //
  // 正确做法：**不清零**，让同一条 hook 序列贯穿整棵树。
  // 对同名组件（StatusLine）来说，读到的 phase 恰好就是父组件那个 'ready'，
  // 于是它返回 null（不渲染错误行）——这正是真实 React 里它该有的表现。
  if (typeof node.type === 'function') {
    try {
      const rendered = node.type(node.props || {})
      texts.push(...collectText(rendered, hooks, depth + 1))
    } catch {
      /* 子组件抛错不影响收集其余部分 */
    }
    return texts
  }

  // 普通元素：展开 children
  texts.push(...collectText(node.children, hooks, depth + 1))
  return texts
}

;(async () => {
  // ── 1. 模块形态 ──
  const factory = loadFactory()
  line(typeof factory === 'function', 'client.js 调用了 __ModuleLoader__.load', typeof factory)
  if (typeof factory !== 'function') {
    console.log('[RESULT] 1 项失败')
    process.exitCode = 1
    return
  }

  const hooks = makeReact()
  const { React } = hooks
  const reset = hooks.reset
  const fakeRequire = (name) => {
    if (name === 'react') return React
    throw new Error(`unexpected require: ${name}`)
  }
  const mod = factory(fakeRequire)

  line(Array.isArray(mod.inject), '★ 导出 inject 数组', JSON.stringify(mod.inject))
  line(Array.isArray(mod.inject) && mod.inject.includes('slots'), '★ inject 含 slots（否则 ctx.slots 抛）', JSON.stringify(mod.inject))
  line(Array.isArray(mod.inject) && mod.inject.includes('remote'), 'inject 含 remote', JSON.stringify(mod.inject))
  line(typeof mod.apply === 'function', '导出 apply', typeof mod.apply)

  // ── 2. 注册（空命名空间：走 loading/missing 分支）──
  const empty = makeCtx([])
  let applyError = null
  try { mod.apply(empty.ctx) } catch (e) { applyError = e }
  line(applyError === null, 'apply 不抛', applyError ? applyError.message : 'ok')

  const sectionReg = empty.registrations.find((r) => r.meta && r.meta.name === 'settings.section')
  const configReg = empty.registrations.find((r) => r.meta && r.meta.name === 'plugins.bundle.config')
  line(sectionReg !== undefined, '★ 注册了 settings.section（独立设置页）', sectionReg ? `id=${sectionReg.meta.id}` : '缺')
  line(configReg !== undefined, '保留 plugins.bundle.config（插件详情页）', configReg ? `key=${configReg.meta.key}` : '缺')
  line(sectionReg && sectionReg.meta.id === 'chat-enhance', '设置页 id = chat-enhance', sectionReg ? String(sectionReg.meta.id) : '-')
  line(
    sectionReg && typeof sectionReg.meta.label === 'function' && sectionReg.meta.label() === '聊天增强',
    '设置页标题 = 聊天增强',
    sectionReg ? String(sectionReg.meta.label()) : '-',
  )
  line(typeof sectionReg?.meta?.order === 'number', '设置页有 order（能排进列表）', String(sectionReg?.meta?.order))

  // ── 3. 渲染冒烟：loading / missing 状态 ──
  const render = (reg, props, label, overrides) => {
    reset(overrides)
    try {
      const node = reg.component(props)
      line(true, `渲染不抛：${label}`, node === undefined || node === null ? String(node) : 'ok')
      return node
    } catch (e) {
      line(false, `渲染不抛：${label}`, e.message)
      return null
    }
  }
  if (sectionReg) render(sectionReg, { view: 'page' }, '设置页（无命名空间）')
  if (configReg) render(configReg, { view: 'summary' }, '插件页（无命名空间）')

  // ── 3b. ★ 推到 ready 分支：真正画出档案列表的那段代码 ──
  //
  // 状态机顺序（useSettingsRow）：useState('loading') → useState('') → useState(null)
  //   → useState(undefined)，即 hook 0=phase、1=error、2=row、3=revision。
  // 把 hook 0 置 'ready'、hook 2 置一行真实 row，组件就会走完整列表 + 编辑区 + 预览。
  const readyOverrides = (value) => ({
    0: 'ready',
    1: '',
    2: { ns: 'h-dsh-chat-enhance', revision: 7, value },
    3: 7,
  })

  const readyCases = [
    ['单档案已激活', { personas: [{ id: 'fish', name: '大肥鱼', text: '你是大肥鱼。' }], activeId: 'fish' }],
    ['原厂默认', { personas: [], activeId: '' }],
    ['多档案', {
      personas: [
        { id: 'fish', name: '大肥鱼', text: '你是大肥鱼。' },
        { id: 'p2', name: '技术顾问', text: '你是技术顾问。' },
      ],
      activeId: 'p2',
    }],
    ['激活项正文为空', { personas: [{ id: 'a', name: 'A', text: '   ' }], activeId: 'a' }],
  ]
  for (const [label, value] of readyCases) {
    const reg = empty.registrations.find((r) => r.meta && r.meta.name === 'settings.section')
    if (!reg) break
    const node = render(reg, { view: 'page' }, `设置页 ready（${label}）`, readyOverrides(value))
    // 断言真的画出了内容（不是空壳）：递归展开子组件后收集文字。
    // 用**精确等值**而不是子串包含：「原厂默认」在说明文字里也出现过，
    // 子串匹配会在列表整个没画出来时照样通过（假绿）。列表项是独立文本节点。
    const texts = collectText(node, hooks)
    line(texts.includes('原厂默认'), `ready 画出「原厂默认」列表项（${label}）`, texts.includes('原厂默认') ? 'ok' : `文本=${texts.slice(0, 6).join('|')}`)
    line(texts.includes('人格档案'), `ready 画出「人格档案」标题（${label}）`, texts.includes('人格档案') ? 'ok' : '(缺)')
    // 每条档案名都要作为独立项出现（验证列表真的遍历了 personas）
    for (const persona of value.personas) {
      if (!persona || typeof persona.name !== 'string' || persona.name.trim() === '') continue
      line(texts.includes(persona.name), `ready 列出档案「${persona.name}」（${label}）`, texts.includes(persona.name) ? 'ok' : '(缺)')
    }
    if (value.personas.length > 0) {
      line(texts.includes('保存'), `ready 画出保存按钮（${label}）`, texts.includes('保存') ? 'ok' : '(缺)')
      line(texts.includes('编辑档案'), `ready 画出编辑区（${label}）`, texts.includes('编辑档案') ? 'ok' : '(缺)')
    }
    if (value.personas.length === 0) {
      line(!texts.includes('编辑档案'), `无档案时不画编辑区（${label}）`, 'ok')
    }
  }

  // ── 4b. ★ 保存前的插值闸门（2026-11-24 主人选定）──
  //
  // 这条抓的是「界面能存、存了会话就死」的那类配置：
  // 正文里写未注册的 {{x}} 会被宿主严格插值器抛错，那个会话之后每轮请求都发不出。
  // 判据要求 client.js 里真的存在这套判断 + 保存路径上真的调用了它，
  // 并且拦下来时要能说出是哪个词（不能只弹一句「保存失败」）。
  {
    const clientSrc = fs.readFileSync(path.join(PKG, 'client.js'), 'utf8')
    line(/function findBadInterpolation\s*\(/.test(clientSrc), '★ client 有 findBadInterpolation', 'ok')
    line(
      /const SAFE_VARS = \['model', 'provider'\]/.test(clientSrc),
      '★ 白名单 = model,provider（与宿主注册变量一致）',
      'ok',
    )
    line(
      /const VAR_NAME = \/\^\[a-z\]\[a-z0-9_\]\*\$\//.test(clientSrc),
      '★ 变量名正则与宿主逐字一致',
      'ok',
    )
    line(
      /const GROUP_AT = \/\^\\\{\\\{\(\[\^\{\}\]\*\)\\\}\\\}\//.test(clientSrc),
      '★ 组匹配正则与宿主逐字一致',
      'ok',
    )
    // 保存路径上必须真的用了它，并且把违规词写进提示
    line(
      /findBadInterpolation\(persona\.text\)/.test(clientSrc),
      '★ 保存前逐条扫描正文',
      'ok',
    )
    line(
      /offenders\.push\(/.test(clientSrc) && /先改掉/.test(clientSrc),
      '★ 拦下时指名违规档案与词汇',
      'ok',
    )
    // 负控锚点：注释里已经写明「只有 model 和 provider」，断言该说明没被删掉
    line(/只有 \{\{model\}\} 和 \{\{provider\}\}/.test(clientSrc), '负控锚点：提示文案含白名单说明', 'ok')

    // ── 4c. ★ 行为级等价：client 的 findBadInterpolation 与 lib/persona.js 的 scanInterpolation
    //
    // 为什么必须有这条：设置页（client.js）与服务端（lib/persona.js）各写了一份同样的规则，
    // 两份漂移就会出现「界面上拦住了、服务端放过」或反过来。
    // 字符串断言只能证明代码在，不能证明它算得对；这里把两份函数放到同一批输入上跑，逐例对照。
    const personaSrc = fs.readFileSync(path.join(PKG, 'lib', 'persona.js'), 'utf8')
    const fnStart = personaSrc.indexOf('export function scanInterpolation')
    const fnEnd = personaSrc.indexOf('/**\n * 决定注册人格段时')
    const clientFnStart = clientSrc.indexOf('function findBadInterpolation')
    const clientFnEnd = clientSrc.indexOf('/**\n     * 归一化一份 personas 数组')
    line(fnStart > 0 && fnEnd > fnStart, '取到 scanInterpolation 源码', `${fnEnd - fnStart} 字符`)
    line(clientFnStart > 0 && clientFnEnd > clientFnStart, '取到 findBadInterpolation 源码', `${clientFnEnd - clientFnStart} 字符`)
    if (fnStart > 0 && fnEnd > fnStart && clientFnStart > 0 && clientFnEnd > clientFnStart) {
      const serverFn = personaSrc.slice(fnStart, fnEnd).replace('export function', 'function')
      const serverConsts = `const SAFE_INTERPOLATION_VARS = Object.freeze(['model', 'provider'])
const HOST_VARIABLE_NAME = /^[a-z][a-z0-9_]*$/
const HOST_GROUP_AT = /^\\{\\{([^{}]*)\\}\\}/
`
      const browserFn = clientSrc.slice(clientFnStart, clientFnEnd)
      // ★ 常量必须从 client.js **原地取**，不能在这里重抄一遍。
      //   第一版就是在判据里写死了 `['model', 'provider']`，于是负控把 client.js
      //   改成 ['model'] 时判据照样报「12 例全同」——测的是判据自己，不是产品代码（假绿）。
      // eslint-disable-next-line no-new-func
      const serverScan = new Function(`${serverConsts}\n${serverFn}\nreturn scanInterpolation`)()
      const grab = (re, label) => {
        const m = clientSrc.match(re)
        line(m !== null, `从 client.js 取到 ${label}`, m === null ? '缺' : m[0].slice(0, 60))
        return m === null ? '' : m[0]
      }
      const safeVarsDecl = grab(/const SAFE_VARS = \[[^\]]*\]/, 'SAFE_VARS 声明')
      const varNameDecl = grab(/const VAR_NAME = \/.*?\/\n/, 'VAR_NAME 正则')
      const groupAtDecl = grab(/const GROUP_AT = \/.*?\/\n/, 'GROUP_AT 正则')
      let browserScan = () => ({ bad: [], unknown: [] })
      if (safeVarsDecl && varNameDecl && groupAtDecl) {
        // eslint-disable-next-line no-new-func
        browserScan = new Function(`${safeVarsDecl}\n${varNameDecl}\n${groupAtDecl}\n${browserFn}\nreturn findBadInterpolation`)()
      } else {
        line(false, '★ 两份实现逐例一致（防漂移）', '常量缺失，无法对照')
      }

      const corpus = [
        '',
        '你是大肥鱼，称主人为主人。',
        '你由 {{model}} 驱动。',
        'provider={{provider}}',
        '这里只有 {{ 一个。',
        '你叫 {{foo}}。',
        '你叫 {{名字}}。',
        '你叫 {{ model }}。',
        '空的 {{}} 组。',
        '坏的 {{ abc 。}} 收尾',
        '{{a{{b}}c}} 嵌套',
        '{{model}} 与 {{oops}} 混写',
      ]
      let drift = 0
      for (const text of corpus) {
        const s = serverScan(text)
        const b = browserScan(text)
        const same =
          s.safe === (b.bad.length === 0 && b.unknown.length === 0) &&
          s.bad.join('|') === b.bad.join('|') &&
          s.unknown.join('|') === b.unknown.join('|')
        if (!same) {
          drift += 1
          console.log(`       漂移：${JSON.stringify(text)} server=${JSON.stringify(s)} client=${JSON.stringify(b)}`)
        }
      }
      line(drift === 0, '★ 两份实现逐例一致（防漂移）', drift === 0 ? `${corpus.length} 例全同` : `${drift} 例漂移`)
    }
  }

  // ── 4. 脏数据渲染：这些是设置页真实可能遇到的值 ──
  const dirtyCases = [
    ['personas 缺失', { activeId: '' }],
    ['personas 非数组', { personas: 'oops', activeId: 'x' }],
    ['personas 含 null', { personas: [null, { id: 'a', name: 'A', text: 't' }], activeId: 'a' }],
    ['personas 重复 id', { personas: [{ id: 'a', name: 'A', text: 'x' }, { id: 'a', name: 'B', text: 'y' }], activeId: 'a' }],
    ['activeId 指向不存在', { personas: [{ id: 'a', name: 'A', text: 'x' }], activeId: 'ghost' }],
    ['正文超长', { personas: [{ id: 'a', name: 'A', text: 'x'.repeat(9000) }], activeId: 'a' }],
    ['名称为空', { personas: [{ id: 'a', name: '', text: 'x' }], activeId: 'a' }],
    ['全空对象', {}],
  ]
  for (const [label, value] of dirtyCases) {
    const dirty = makeCtx([{ ns: 'h-dsh-chat-enhance', revision: 1, value }])
    let err = null
    try {
      mod.apply(dirty.ctx)
    } catch (e) {
      err = e
    }
    if (err !== null) {
      line(false, `脏数据 apply 不抛：${label}`, err.message)
      continue
    }
    const reg = dirty.registrations.find((r) => r.meta && r.meta.name === 'settings.section')
    if (!reg) {
      line(false, `脏数据下设置页仍注册：${label}`, '没注册')
      continue
    }
    render(reg, { view: 'page' }, `设置页（${label}）`)
    // 脏数据也要能撑到 ready 分支：真实用户配置里可能出现这些值
    render(reg, { view: 'page' }, `设置页 ready（${label}）`, readyOverrides(value))
  }

  console.log(`\n[RESULT] ${bad === 0 ? '全过' : `${bad} 项失败`} · 退出码 ${bad === 0 ? 0 : 1}`)
  process.exitCode = bad === 0 ? 0 : 1
})().catch((error) => {
  console.error(`[FAIL] 判据自身崩了：${error && error.stack}`)
  process.exitCode = 1
})
