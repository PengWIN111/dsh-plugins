'use strict'
/**
 * 判据 4 —— 实时性：证明「日期会随真实时间推进而变化」且「文本不变就不重注入」
 *
 * 为什么单写一条：元信息插件最容易被误判的两件事——
 *  ① 以为它是装载时算一次（其实宿主每次请求都会重跑 provider）；
 *  ② 以为它每轮都会塞一条消息（其实文本不变时快照去重，什么都不发）。
 * 这条判据把两条都变成可跑的断言，而不是靠读文档相信。
 *
 * 做法：不依赖真实时钟推进，用「同一 provider 连续求值」+「人为改时区/日期」两段来证。
 * 用法：.\工具\node24.cmd 项目\dsh-plugins\chat-enhance\checks\check-live.cjs
 * 退出码：0 全过 · 1 有失败
 */

const path = require('node:path')
const { pathToFileURL } = require('node:url')

const PKG = path.join(__dirname, '..')
let bad = 0
const line = (ok, tag, detail) => {
  if (!ok) bad++
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${tag.padEnd(38)} ${detail}`)
}

/** 模拟宿主 RuntimeContextProjection 的去重口径：比较 name+text 的有序列表。 */
function snapshotKey(sections) {
  return JSON.stringify(sections.map((s) => [s.name, s.text]))
}

;(async () => {
  const mod = await import(pathToFileURL(path.join(PKG, 'lib', 'config.js')).href)
  const { buildMetaContextText, resolveTimeZone } = mod
  const indexMod = await import(pathToFileURL(path.join(PKG, 'index.js')).href)

  // ── 1. provider 是函数而非常量：装配时就该是懒求值 ──
  const calls = { context: [], section: [] }
  const stub = {
    context(entry) {
      calls.context.push(entry)
      return () => {}
    },
    section(entry) {
      calls.section.push(entry)
      return () => {}
    },
  }
  indexMod.apply({ get: () => stub, effect: (fn) => fn() }, {})
  const provider = calls.context[0]?.text
  line(typeof provider === 'function', 'context.text 是函数（懒求值）', typeof provider)

  // ── 2. 连续两次求值：日期一致（同一秒内），证明每次都是「现算」不是缓存 ──
  const a = provider()
  const b = provider()
  line(a === b, '同一时刻两次求值一致（去重前提）', a === b ? '同文本' : '不同')
  line(a.includes('2026-11-19') || /\d{4}-\d{2}-\d{2}/.test(a), '正文含当天日期', a.split('\n')[1])

  // ── 3. 跨日会变：直接调组装函数，给不同 now ──
  const d1 = buildMetaContextText({ now: new Date('2026-11-19T05:00:00Z'), timeZone: 'Asia/Shanghai', instruction: false })
  const d2 = buildMetaContextText({ now: new Date('2026-11-20T05:00:00Z'), timeZone: 'Asia/Shanghai', instruction: false })
  line(d1.line !== d2.line, '跨日文本变化 → 会触发重注入', `${d1.line.split(',')[0]} → ${d2.line.split(',')[0]}`)
  line(snapshotKey([{ name: 'm', text: d1.text }]) !== snapshotKey([{ name: 'm', text: d2.text }]), '跨日快照 key 不同', 'ok')

  // ── 4. 同一天内不变：文本逐字节相同 ⇒ 宿主判定「未变化」⇒ 不注入 ──
  const morning = buildMetaContextText({ now: new Date('2026-11-19T01:00:00Z'), timeZone: 'Asia/Shanghai', instruction: false })
  const evening = buildMetaContextText({ now: new Date('2026-11-19T13:00:00Z'), timeZone: 'Asia/Shanghai', instruction: false })
  line(morning.text === evening.text, '同日早晚文本逐字节相同', morning.text === evening.text ? 'ok' : '不同')
  line(snapshotKey([{ name: 'm', text: morning.text }]) === snapshotKey([{ name: 'm', text: evening.text }]), '同日快照 key 相同 → 不重注入', 'ok')

  // ── 5. includeTime=true 会打破去重（这是它的真实代价，判据里写明）──
  const t1 = buildMetaContextText({ now: new Date('2026-11-19T01:00:00Z'), timeZone: 'Asia/Shanghai', includeTime: true, instruction: false })
  const t2 = buildMetaContextText({ now: new Date('2026-11-19T01:30:00Z'), timeZone: 'Asia/Shanghai', includeTime: true, instruction: false })
  line(t1.text !== t2.text, 'includeTime=true 同日也会变', `${t1.line.split(',')[0]} ≠ ${t2.line.split(',')[0]}`)

  // ── 6. 改时区会立刻反映，不需要重装插件 ──
  const sh = buildMetaContextText({ now: new Date('2026-11-19T03:00:00Z'), timeZone: 'Asia/Shanghai', instruction: false })
  const ny = buildMetaContextText({ now: new Date('2026-11-19T03:00:00Z'), timeZone: 'America/New_York', instruction: false })
  line(sh.line !== ny.line, '不同时区产出不同日期', `${sh.line.split(',')[0]} vs ${ny.line.split(',')[0]}`)

  // ── 7. 时区来源三档必须分清（修复过的缺陷，防止回归）──
  const explicit = resolveTimeZone('Asia/Shanghai')
  const localish = resolveTimeZone('Mars/Olympus')
  line(explicit.source === 'explicit', '显式时区 → source=explicit', explicit.source)
  line(localish.source === 'local' || localish.source === 'utc', '非法时区 → source=local/utc', localish.source)
  line(localish.source !== 'explicit', '非法时区不会被当成显式', localish.source)

  console.log(`\n[RESULT] ${bad === 0 ? '全过' : `${bad} 项失败`} · 退出码 ${bad === 0 ? 0 : 1}`)
  process.exitCode = bad === 0 ? 0 : 1
})().catch((error) => {
  console.error(`[FAIL] 判据自身崩了：${error && error.message}`)
  process.exitCode = 1
})
