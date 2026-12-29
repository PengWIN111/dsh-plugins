'use strict'
/**
 * 判据 9 —— 全链路：用**真实的 patch 配置**走 Config → apply → agent/created
 *
 * 为什么需要（2026-11-24 新增）：
 *   其它判据各自构造入参，覆盖不到「patch 里写的 YAML 形状能不能被 Config 接受」
 *   这一环。patch 是实机装载时真正传进来的那份 config，它形状错（比如把 volatile
 *   标到了数组元素上）会让插件在装载期就炸，而单测全绿也发现不了。
 *
 * 覆盖：
 *  ① patch YAML 可解析、personas/activeId 值正确
 *  ② Config 接受该 config（无 volatile 报错）
 *  ③ 访问器返回完整对象数组
 *  ④ apply → agent/created 拿到与档案逐字相同的人格段，段名/order/interpolate 正确
 *  ⑤ 元信息未被这次改造弄坏（第二行仍是五段）
 *
 * 用法：.\工具\node24.cmd 项目\dsh-plugins\chat-enhance\checks\check-integration.cjs
 * 退出码：0 全过 · 1 有失败
 */

const fs = require('node:fs')
const path = require('node:path')
const { pathToFileURL } = require('node:url')

const PKG = path.join(__dirname, '..')
let bad = 0
const line = (ok, tag, detail) => {
  if (!ok) bad++
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${tag.padEnd(50)} ${detail}`)
}

/**
 * 极简 YAML 解析：只认本 patch 用到的结构。
 * 不引 js-yaml 是刻意的——判据本身要能在零依赖下跑（与 lib/ 的设计一致）。
 */
function parsePatchConfig(text) {
  const lines = text.split(/\r?\n/)
  const startIdx = lines.findIndex((l) => /^\s{6}config:\s*$/.test(l))
  if (startIdx === -1) throw new Error('找不到 config: 行')
  const baseIndent = lines[startIdx].match(/^\s*/)[0].length
  const block = []
  for (let i = startIdx + 1; i < lines.length; i += 1) {
    const l = lines[i]
    if (l.trim() === '') { block.push(l); continue }
    const indent = l.match(/^\s*/)[0].length
    if (indent <= baseIndent) break
    block.push(l)
  }

  const scalar = (v) => {
    const s = String(v).trim()
    if (s === 'true') return true
    if (s === 'false') return false
    if (/^-?\d+$/.test(s)) return Number(s)
    return s.replace(/^['"]|['"]$/g, '')
  }

  const root = {}
  const stack = [{ indent: Infinity, node: root }]
  let i = 0
  while (i < block.length) {
    const raw = block[i]
    if (raw.trim() === '' || raw.trim().startsWith('#')) { i += 1; continue }
    const indent = raw.match(/^\s*/)[0].length
    const content = raw.slice(indent)

    const blockScalar = content.match(/^([\w-]+):\s*\|-?\s*$/)
    if (blockScalar) {
      const key = blockScalar[1]
      const contentIndent = indent + 2
      const collected = []
      i += 1
      while (i < block.length) {
        const r2 = block[i]
        if (r2.trim() === '') { collected.push(''); i += 1; continue }
        const ind2 = r2.match(/^\s*/)[0].length
        if (ind2 < contentIndent) break
        collected.push(r2.slice(contentIndent))
        i += 1
      }
      while (collected.length && collected[collected.length - 1] === '') collected.pop()
      while (stack.length && stack[stack.length - 1].indent >= indent) stack.pop()
      stack[stack.length - 1].node[key] = collected.join('\n')
      continue
    }

    if (content.startsWith('- ')) {
      while (stack.length && stack[stack.length - 1].indent > indent) stack.pop()
      const frame = stack[stack.length - 1]
      const arr = frame.arrKey ? frame.node[frame.arrKey] : undefined
      if (!Array.isArray(arr)) throw new Error(`列表项没有容器 @ ${content}`)
      const item = {}
      arr.push(item)
      const kv = content.slice(2).match(/^([\w-]+):\s*(.*)$/)
      if (kv) item[kv[1]] = scalar(kv[2])
      stack.push({ indent, node: item })
      i += 1
      continue
    }

    const kv = content.match(/^([\w-]+):\s*(.*)$/)
    if (kv) {
      const key = kv[1]
      const value = kv[2]
      while (stack.length > 1 && stack[stack.length - 1].indent >= indent) stack.pop()
      const node = stack[stack.length - 1].node
      if (value === '') {
        const next = block.slice(i + 1).find((l) => l.trim() !== '' && !l.trim().startsWith('#'))
        const nextIndent = next ? next.match(/^\s*/)[0].length : Infinity
        const nextIsList = next ? next.slice(nextIndent).startsWith('- ') : false
        if (nextIsList && nextIndent > indent) {
          node[key] = []
          stack.push({ indent, node, arrKey: key })
        } else {
          node[key] = {}
          stack.push({ indent, node: node[key] })
        }
      } else {
        node[key] = scalar(value)
      }
      i += 1
      continue
    }
    i += 1
  }
  return root
}

;(async () => {
  // ── 1. patch YAML ──
  const patchText = fs.readFileSync(path.join(PKG, 'cordis.patch.yml'), 'utf8')
  let patchConfig
  try {
    patchConfig = parsePatchConfig(patchText)
  } catch (e) {
    line(false, 'patch YAML 可解析', e.message)
    console.log('\n[RESULT] 1 项失败')
    process.exitCode = 1
    return
  }
  line(true, 'patch YAML 可解析', `${Object.keys(patchConfig).length} 个顶层键`)
  line(Array.isArray(patchConfig.personas) && patchConfig.personas.length >= 1, 'patch 解析出 personas 数组', `${patchConfig.personas && patchConfig.personas.length} 条`)
  line(patchConfig.activeId === 'fish', 'patch 默认 activeId = fish', String(patchConfig.activeId))

  // ── 2. Config 接受 patch 配置 ──
  const indexMod = await import(pathToFileURL(path.join(PKG, 'index.js')).href)
  const Config = indexMod.Config
  line(Config !== undefined, 'index.js 导出 Config', typeof Config)
  if (Config === undefined) {
    console.log('\n[RESULT] 失败')
    process.exitCode = 1
    return
  }

  let validated
  try {
    validated = Config(patchConfig)
    line(true, 'Config 接受 patch 配置（无 volatile 报错）', 'ok')
  } catch (e) {
    line(false, 'Config 接受 patch 配置', e.message)
    console.log('\n[RESULT] 失败')
    process.exitCode = 1
    return
  }

  // ── 3. 访问器形态 ──
  const personasVal = typeof validated.personas?.get === 'function' ? validated.personas.get() : validated.personas
  line(Array.isArray(personasVal) && personasVal.length === 1, 'personas 访问器返回 1 条', String(personasVal && personasVal.length))
  line(personasVal && personasVal[0] && personasVal[0].id === 'fish', '档案 id = fish', String(personasVal && personasVal[0] && personasVal[0].id))
  line(
    personasVal && personasVal[0] && typeof personasVal[0].text === 'string' && personasVal[0].text.length > 200,
    '档案正文完整（>200 字）',
    `${personasVal && personasVal[0] && personasVal[0].text && personasVal[0].text.length} 字`,
  )
  const activeVal = typeof validated.activeId?.get === 'function' ? validated.activeId.get() : validated.activeId
  line(activeVal === 'fish', 'activeId 访问器返回 fish', String(activeVal))

  // ── 4. apply → agent/created ──
  const handlers = new Map()
  const contextCalls = []
  const ctx = {
    get: (n) => (n === 'systemPrompt'
      ? { context: (e) => { contextCalls.push(e); return () => {} }, section: () => () => {} }
      : undefined),
    effect: (f) => f(),
    on: (ev, h) => { handlers.set(ev, h); return () => {} },
  }
  indexMod.apply(ctx, validated)
  line(contextCalls.length === 1, '元信息 context 注册 1 次', `${contextCalls.length} 次`)

  const handler = handlers.get('agent/created')
  line(typeof handler === 'function', '注册了 agent/created', typeof handler)
  if (typeof handler !== 'function') {
    console.log(`\n[RESULT] ${bad === 0 ? '全过' : `${bad} 项失败`}`)
    process.exitCode = bad === 0 ? 0 : 1
    return
  }

  let personaSection = null
  handler({
    agent: {
      ctx: {
        get: (n) => (n === 'systemPrompt'
          ? { context() { return () => {} }, section(e) { personaSection = e; return () => {} } }
          : undefined),
        effect: (f) => f(),
      },
      session: 'integ-1',
    },
  })

  line(personaSection !== null, '★ agent 拿到人格段', personaSection === null ? '没注册' : personaSection.name)
  if (personaSection !== null) {
    line(personaSection.name === 'deployment:persona-prefix', '★ 段名 = 预设段名（覆盖而非叠加）', personaSection.name)
    line(personaSection.order === 0, '段序 = 0（紧跟人格前缀）', String(personaSection.order))
    line(personaSection.interpolate === true, 'interpolate = true', String(personaSection.interpolate))
    line(
      personaSection.text === personasVal[0].text,
      '★ 注入正文 = 档案正文（逐字）',
      personaSection.text === personasVal[0].text ? 'ok' : '不一致',
    )
    const tokens = Math.ceil([...personaSection.text].length / 4) + 4
    console.log(`       参考：注入 ${[...personaSection.text].length} 字 · 约 ${tokens} token`)
  }

  // ── 5. 元信息没被弄坏 ──
  const meta = contextCalls[0]
  const text = meta && typeof meta.text === 'function' ? meta.text() : ''
  line(text.split('\n')[1] ? text.split('\n')[1].split(',').length === 5 : false, '元信息第二行仍是五段', text.split('\n')[1] || '(空)')

  // ── 6. ★ 插值闸门在**真实链路**上的行为（2026-11-24 主人选定）──
  //
  // 上面第 4 步证明正常正文拿到 interpolate:true。这里要证明另一半：
  // 当 profile 里已经存了脏文本（手工改过、或旧版本留下的），
  // 注册时要降级成 false，而不是把整段提示词交给严格的插值器去炸。
  // 用一份独立的 apply 实例，避免污染上面那轮注册。
  {
    const dirty = await Config({
      ...{},
      activeId: 'fish',
      personas: [{ id: 'fish', name: '大肥鱼', text: '你叫 {{oops}}，由 {{model}} 驱动。' }],
    })
    const box = { section: null }
    const ctx2 = {
      get: (n) => (n === 'systemPrompt'
        ? { context: () => () => {}, section: () => () => {} }
        : undefined),
      effect: (f) => f(),
      on: (ev, h) => { handlers.set(`dirty:${ev}`, h); return () => {} },
    }
    indexMod.apply(ctx2, dirty)
    const h2 = handlers.get('dirty:agent/created')
    line(typeof h2 === 'function', '脏配置：仍注册 agent/created', typeof h2)
    if (typeof h2 === 'function') {
      h2({
        agent: {
          ctx: {
            get: (n) => (n === 'systemPrompt'
              ? { context() { return () => {} }, section(e) { box.section = e; return () => {} } }
              : undefined),
            effect: (f) => f(),
          },
          session: 'integ-dirty',
        },
      })
      line(box.section !== null, '脏配置：人格段仍注册成功（没抛）', box.section === null ? '没注册' : box.section.name)
      if (box.section !== null) {
        line(
          box.section.interpolate === false,
          '★ 脏配置：interpolate 降级为 false（否则会话发不出请求）',
          String(box.section.interpolate),
        )
        line(
          box.section.text === '你叫 {{oops}}，由 {{model}} 驱动。',
          '★ 脏配置：正文原样保留，不因降级而丢字',
          box.section.text === '你叫 {{oops}}，由 {{model}} 驱动。' ? 'ok' : '被改了',
        )
      }
    }
  }

  console.log(`\n[RESULT] ${bad === 0 ? '全过' : `${bad} 项失败`} · 退出码 ${bad === 0 ? 0 : 1}`)
  process.exitCode = bad === 0 ? 0 : 1
})().catch((e) => {
  console.error(`[FAIL] 判据自身崩了：${e && e.stack}`)
  process.exitCode = 1
})
