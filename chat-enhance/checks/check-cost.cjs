'use strict'
/**
 * 判据 5 —— 成本：体积与耗时基线，防止日后改动把开销悄悄抬高
 *
 * 为什么要有这条：注入文本是**常驻历史**，一次写进日志，之后每个请求都重新计费。
 * 所以「正文多一行」不是多一行，而是乘以本会话后续所有请求。必须钉死上限。
 *
 * 上限来源（2026-11-19 实测，本机 24.21.0）：
 *  · 默认档正文 330 B / 142 字；开 includeTime 336 B；英文 328 B
 *  · 单次求值 ~214 µs（未缓存 formatter）→ 缓存后应显著下降
 *
 * 用法：.\工具\node24.cmd 项目\dsh-plugins\chat-enhance\checks\check-cost.cjs
 * 退出码：0 全过 · 1 有失败
 */

const path = require('node:path')
const { pathToFileURL } = require('node:url')

const PKG = path.join(__dirname, '..')
let bad = 0
const line = (ok, tag, detail) => {
  if (!ok) bad++
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${tag.padEnd(36)} ${detail}`)
}

// 体积上限（字节）。只许在这条线以下，涨了就得在这里改并说明理由。
const BUDGET = {
  defaultZh: 360,
  withClock: 380,
  english: 400,
  slim: 260,
}

;(async () => {
  const mod = await import(pathToFileURL(path.join(PKG, 'lib', 'config.js')).href)
  const { buildMetaContextText, formatterCacheSize, formatDate } = mod

  /**
   * 宿主计价公式（dsh-token-meter/lib/types/estimate.js:9,64-72）：
   *   ceil(字符数 / 4) + 4
   * 用它而不是自造系数，判据里的数字才能和宿主界面/计量服务对得上。
   */
  const hostTokens = (text) => Math.ceil([...text].length / 4) + 4

  const now = new Date('2026-11-19T03:23:00Z')
  const base = { now, timeZone: 'Asia/Shanghai' }

  const zh = buildMetaContextText({ ...base, platform: 'App', language: '中文', includeTime: false, instruction: true })
  const withClock = buildMetaContextText({ ...base, platform: 'App', language: '中文', includeTime: true, instruction: true })
  const en = buildMetaContextText({ ...base, platform: 'Web', language: 'English', includeTime: false, instruction: true })
  const slim = buildMetaContextText({ ...base, platform: 'App', language: '中文', includeTime: false, instruction: false })

  // ── 1. 体积预算 ──
  const rows = [
    ['中文默认', zh.text, BUDGET.defaultZh],
    ['中文+时钟', withClock.text, BUDGET.withClock],
    ['英文', en.text, BUDGET.english],
    ['instruction=false', slim.text, BUDGET.slim],
  ]
  for (const [tag, text, budget] of rows) {
    const bytes = Buffer.byteLength(text, 'utf8')
    line(bytes <= budget, `${tag} 体积 ≤ ${budget} B`, `${bytes} B · ${[...text].length} 字 · ${hostTokens(text)} tok`)
  }

  // ── 2. 行数：不多于 4 行（多一行就是多一轮常驻成本）──
  for (const [tag, text] of rows) {
    line(text.split('\n').length <= 4, `${tag} 行数 ≤ 4`, `${text.split('\n').length} 行`)
  }

  // ── 3. 五段结构不许退化成更多段 ──
  const metaLine = zh.text.split('\n')[1]
  line(metaLine.split(',').length === 5, '元信息行严格 5 段', metaLine)

  // ── 4. formatter 缓存真的命中：重复调用不增长 ──
  formatDate(now, 'Asia/Shanghai')
  formatDate(now, 'Asia/Shanghai')
  formatDate(now, 'Asia/Shanghai')
  const sizeBefore = formatterCacheSize()
  formatDate(now, 'Asia/Shanghai')
  line(formatterCacheSize() === sizeBefore, '重复时区不新增 formatter', `cache=${formatterCacheSize()}`)

  formatDate(now, 'America/New_York')
  line(formatterCacheSize() === sizeBefore + 1, '新时区才新增 1 个', `cache=${formatterCacheSize()}`)

  // ── 5. 缓存生效后单次求值耗时（含缓存命中）──
  const ITER = 5000
  // 预热
  for (let i = 0; i < 200; i += 1) buildMetaContextText({ ...base, language: '中文' })
  const t0 = process.hrtime.bigint()
  for (let i = 0; i < ITER; i += 1) {
    buildMetaContextText({ now: new Date(), timeZone: 'Asia/Shanghai', language: '中文', platform: 'App' })
  }
  const t1 = process.hrtime.bigint()
  const perCallUs = Number(t1 - t0) / ITER / 1000
  // 未缓存基线是 ~214 µs；缓存后应远低于它
  line(perCallUs < 120, '单次求值 < 120 µs（缓存生效）', `${perCallUs.toFixed(1)} µs`)

  console.log(`\n[RESULT] ${bad === 0 ? '全过' : `${bad} 项失败`} · 退出码 ${bad === 0 ? 0 : 1}`)
  process.exitCode = bad === 0 ? 0 : 1
})().catch((error) => {
  console.error(`[FAIL] 判据自身崩了：${error && error.message}`)
  process.exitCode = 1
})
