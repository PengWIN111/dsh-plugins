'use strict'
/**
 * 判据 11 —— 插值闸门的**行为级**验证：真的点一次保存按钮。
 *
 * 为什么需要这条（2026-11-24）：
 *   check-pure 证明了 findBadInterpolation 算得对，check-client 证明了代码在文件里、
 *   且与 lib/persona.js 等价。但这些都还没回答最关键的那个问题：
 *   **点下保存时，它真的拦住写入了吗？**
 *   如果 save() 里那句话被删掉、或写在 opus 之后（先 mutate 再校验），
 *   上面所有断言仍然全绿，而主人的脏文本照样落盘。
 *
 * 覆盖：
 *  ① 正文含 {{foo}} → 点保存 → 不调用 mutate，且提示里指名 {{foo}}
 *  ② 正文含 {{名字}}（格式非法）→ 同上
 *  ③ 正文合法（含 {{model}}）→ 点保存 → 真的调用 mutate
 *  ④ 三个按钮里任何一个是 save 都算：断言所有「保存」按钮都走同一函数
 *
 * 用法：.\工具\node24.cmd 项目\dsh-plugins\chat-enhance\checks\check-gate.cjs
 * 退出码：0 全过 · 1 有失败
 */

const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')

const PKG = path.join(__dirname, '..')
let bad = 0
const line = (ok, tag, detail) => {
  if (!ok) bad++
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${tag.padEnd(46)} ${detail}`)
}

/**
 * 桩 React：多一个 onSet，用来抓 useState 的 setter 调用。
 *
 * hook 序号（PersonaPanel 内的真实调用顺序）：
 *   0 phase · 1 error · 2 row · 3 revision        （useSettingsRow 的四个 useState）
 *   4 draftActive · 5 draftPersonas · 6 showPreview · 7 saving · 8 notice
 * useCallback / useMemo / useEffect 在桩里不占序号。
 */
function makeReact() {
  let hookIndex = 0
  const hookState = []
  let overrides = {}
  let setLog = []
  const React = {
    createElement: (type, props, ...children) => ({ type, props, children }),
    useState(initial) {
      const i = hookIndex
      hookIndex += 1
      if (Object.prototype.hasOwnProperty.call(overrides, i)) hookState[i] = overrides[i]
      else if (!(i in hookState)) hookState[i] = typeof initial === 'function' ? initial() : initial
      const set = (next) => {
        hookState[i] = typeof next === 'function' ? next(hookState[i]) : next
        setLog.push({ index: i, value: hookState[i] })
      }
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
      setLog = []
    },
    log() { return setLog },
    resetHooks() { hookIndex = 0; hookState.length = 0; overrides = {} },
  }
}

function makeDocument() {
  return {
    getElementById: () => null,
    createElement: () => ({ setAttribute() {}, remove() {}, textContent: '' }),
    head: { appendChild() {} },
  }
}

function loadFactory() {
  const src = fs.readFileSync(path.join(PKG, 'client.js'), 'utf8')
  let captured = null
  const sandbox = {
    window: { __ModuleLoader__: { load(spec) { captured = spec.factory } } },
    document: makeDocument(),
    console: { error: () => {}, log: () => {}, warn: () => {} },
    Promise, Set, Map, Array, Object, JSON, String, Number, Boolean, Math, Date, RegExp,
    Error, TypeError, setTimeout, clearTimeout, undefined,
  }
  vm.createContext(sandbox)
  vm.runInContext(src, sandbox, { filename: 'client.js' })
  return captured
}

/** 桩 ctx：mutate 记调用次数，好断言「有没有真的写」。 */
function makeCtx(value) {
  const registrations = []
  const mutateCalls = []
  const slots = {
    inject(name, cb) { cb(); return () => {} },
    register(meta, component) { registrations.push({ meta, component }); return () => {} },
  }
  const describe = async () => ({
    ok: true,
    value: { namespaces: [{ ns: 'h-dsh-chat-enhance', revision: 7, value }] },
  })
  const mutate = async (ns, ops, revision) => {
    mutateCalls.push({ ns, ops, revision })
    return { ok: true, value: {} }
  }
  return {
    registrations,
    mutateCalls,
    ctx: { slots, remote: { settings: { describe, mutate } } },
  }
}

/** 在渲染树里找出所有「保存」按钮的 onClick。 */
function findSaveHandlers(node, out = [], depth = 0) {
  if (node === null || node === undefined || depth > 60) return out
  if (Array.isArray(node)) {
    for (const item of node) findSaveHandlers(item, out, depth + 1)
    return out
  }
  if (typeof node !== 'object') return out
  if (typeof node.type === 'function') {
    try {
      findSaveHandlers(node.type(node.props || {}), out, depth + 1)
    } catch { /* 子组件抛错不影响找按钮 */ }
    return out
  }
  const kids = node.children || []
  const labels = kids.filter((c) => typeof c === 'string')
  if (node.type === 'button' && labels.some((s) => s.includes('保存') || s.includes('保存中'))) {
    const onClick = node.props && node.props.onClick
    if (typeof onClick === 'function') out.push({ onClick, label: labels.join('') })
  }
  findSaveHandlers(kids, out, depth + 1)
  return out
}

;(async () => {
  const factory = loadFactory()
  const hooks = makeReact()
  const { React } = hooks
  const mod = factory((n) => {
    if (n === 'react') return React
    throw new Error(`unexpected require: ${n}`)
  })

  const NS = 'h-dsh-chat-enhance'
  const readyOverrides = (value, activeDraft) => ({
    0: 'ready',
    1: '',
    2: { ns: NS, revision: 7, value },
    3: 7,
    // 让 dirty 为真，否则 save() 会先命中「没有改动」分支，走不到闸门。
    4: activeDraft,
  })

  /**
   * 跑一次「打开设置页 → 点保存」。
   * @returns {{ mutateCalls: number, notices: string[], handlers: number }}
   */
  const clickSave = async (value, activeDraft = '__make_dirty__') => {
    const stub = makeCtx(value)
    mod.apply(stub.ctx)
    const reg = stub.registrations.find((r) => r.meta && r.meta.name === 'settings.section')
    if (!reg) return { mutateCalls: 0, notices: [], handlers: 0, error: '设置页没注册' }

    hooks.reset(readyOverrides(value, activeDraft))
    const tree = reg.component({ view: 'page' })
    const handlers = findSaveHandlers(tree)

    for (const h of handlers) {
      // save 在违规分支上是同步 return 的（第一个 await 之前），所以立即检查即可
      const r = h.onClick()
      if (r && typeof r.then === 'function') await r
    }

    const notices = hooks.log()
      .filter((entry) => entry.index === 8 && entry.value && typeof entry.value.text === 'string')
      .map((entry) => entry.value.text)
    return { mutateCalls: stub.mutateCalls.length, notices, handlers: handlers.length }
  }

  // ── ① 未注册 {{foo}} ──
  const dirty1 = await clickSave({
    personas: [{ id: 'fish', name: '大肥鱼', text: '你叫 {{foo}}。' }],
    activeId: 'fish',
  })
  line(dirty1.handlers > 0, '找到「保存」按钮', `${dirty1.handlers} 个`)
  line(dirty1.mutateCalls === 0, '★ {{foo}} → 没写入（mutate 未被调用）', `${dirty1.mutateCalls} 次`)
  const n1 = dirty1.notices.join(' / ')
  line(/foo/.test(n1), '★ 提示里指名 {{foo}}', n1.slice(0, 90) || '(无提示)')
  line(/大肥鱼/.test(n1), '提示里指名叫「大肥鱼」的档案', /大肥鱼/.test(n1) ? 'ok' : '(缺)')

  // ── ② 格式非法 {{名字}} ──
  const dirty2 = await clickSave({
    personas: [{ id: 'p2', name: '技术顾问', text: '你叫 {{名字}}。' }],
    activeId: 'p2',
  })
  line(dirty2.mutateCalls === 0, '★ {{名字}} → 没写入', `${dirty2.mutateCalls} 次`)
  line(/名字/.test(dirty2.notices.join(' ')), '★ 提示里指名 {{名字}}', dirty2.notices.join(' ').slice(0, 90))

  // ── ③ 合法正文（含 {{model}}）→ 必须真的写入 ──
  const okCase = await clickSave({
    personas: [{ id: 'fish', name: '大肥鱼', text: '你由 {{model}} 驱动。' }],
    activeId: 'fish',
  }, 'other-id')
  line(okCase.mutateCalls === 1, '★ {{model}} 合法 → 真的写入', `${okCase.mutateCalls} 次`)

  // ── ④ 负控锚点：完全没有违规词时，提示不该出现「先改掉」 ──
  line(
    !okCase.notices.some((t) => t.includes('先改掉')),
    '合法正文不触发拦截提示',
    okCase.notices.join(' / ') || '(无提示)',
  )

  console.log(`\n[RESULT] ${bad === 0 ? '全过' : `${bad} 项失败`} · 退出码 ${bad === 0 ? 0 : 1}`)
  process.exitCode = bad === 0 ? 0 : 1
})().catch((error) => {
  console.error(`[FAIL] 判据自身崩了：${error && error.stack}`)
  process.exitCode = 1
})
