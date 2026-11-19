'use strict'
/**
 * 判据 1 —— 纯函数：配置归一化与元信息组装
 *
 * 只 require 包内 lib\config.js，不起宿主、不读沙箱外文件、不 spawn。
 * 用法：.\工具\node24.cmd 项目\dsh-plugins\chat-enhance\checks\check-pure.cjs
 * 退出码：0 全过 · 1 有失败
 */

const path = require('node:path')
const { pathToFileURL } = require('node:url')

const PKG = path.join(__dirname, '..')
let bad = 0
const line = (ok, tag, detail) => {
  if (!ok) bad++
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${tag.padEnd(34)} ${detail}`)
}

;(async () => {
  const mod = await import(pathToFileURL(path.join(PKG, 'lib', 'config.js')).href)
  const {
    DEFAULTS,
    normalizeConfig,
    buildMetaContextText,
    buildIdentityText,
    resolveTimeZone,
    formatDate,
    formatWeekday,
  } = mod

  // ── 1. 归一化：空输入必须产出完整默认形状 ──
  const empty = normalizeConfig(undefined)
  line(empty.notes.length === 0, 'normalize(undefined) 无告警', `notes=${empty.notes.length}`)
  line(
    empty.config.meta.platform === DEFAULTS.meta.platform &&
      empty.config.meta.language === DEFAULTS.meta.language &&
      empty.config.identity.enabled === false,
    '默认键齐全',
    `platform=${empty.config.meta.platform} language=${empty.config.meta.language} identity.enabled=${empty.config.identity.enabled}`,
  )

  // ── 2. 归一化：垃圾输入不抛，且被记进 notes ──
  const junk = normalizeConfig({ enabled: 'yes', meta: 'oops', identity: 42 })
  line(typeof junk.config.enabled === 'boolean', 'enabled 非布尔被纠正', `enabled=${junk.config.enabled}`)
  line(junk.notes.length === 3, '三处告警各一条', `notes=${junk.notes.length} → ${junk.notes.join(' / ')}`)

  // ── 3. 地点里的英文逗号必须被清掉（否则五段结构被打散）──
  const comma = normalizeConfig({ meta: { location: '浙江,杭州' } })
  line(!comma.config.meta.location.includes(','), 'location 逗号被替换', `→ ${JSON.stringify(comma.config.meta.location)}`)
  line(comma.notes.some((n) => n.includes('逗号')), '逗号有告警', comma.notes.find((n) => n.includes('逗号')) ?? '—')

  // ── 4. 元信息行：五段、以逗号分隔、日期是 YYYY-MM-DD ──
  const fixed = new Date('2026-11-19T03:23:00Z')
  const built = buildMetaContextText({
    now: fixed,
    timeZone: 'Asia/Shanghai',
    location: '杭州',
    platform: 'App',
    language: '中文',
    instruction: true,
  })
  const parts = built.line.split(',')
  line(parts.length === 5, '元信息行 = 5 段', `[${built.line}]`)
  line(/^\d{4}-\d{2}-\d{2}$/.test(parts[0]), '第 1 段为日期', parts[0])
  line(parts[1] === '星期四', '第 2 段为星期（中文）', parts[1])
  line(parts[2] === '杭州', '第 3 段为手填所在地', parts[2])
  line(parts[3] === 'App' && parts[4] === '中文', '第 4/5 段为平台与语言', `${parts[3]} / ${parts[4]}`)

  // 英文口径同一套结构，星期走 en-US
  const en = buildMetaContextText({
    now: fixed,
    timeZone: 'Asia/Shanghai',
    platform: 'Web',
    language: 'English',
    instruction: false,
  })
  line(en.line.split(',')[1] === 'Thursday', '英文星期', en.line)

  // ── 5. 时区兜底：非法值不抛，回落本机；空 location 用 IANA 名 ──
  const fallback = buildMetaContextText({ now: fixed, timeZone: 'Mars/Olympus', instruction: false })
  line(fallback.timeZone.length > 0, '非法时区回落成功', fallback.timeZone)
  line(fallback.locationFallback === true, 'location 标记为兜底', `location=${fallback.location}`)
  line(fallback.location === fallback.timeZone, '兜底地点 = IANA 时区名', fallback.location)

  const okZone = resolveTimeZone('Asia/Shanghai')
  line(okZone.fallback === false && okZone.timeZone === 'Asia/Shanghai', '合法时区原样保留', okZone.timeZone)

  // ── 6. includeTime 才带时分；默认不带 ──
  const noClock = buildMetaContextText({ now: fixed, timeZone: 'Asia/Shanghai', instruction: false })
  const withClock = buildMetaContextText({
    now: fixed,
    timeZone: 'Asia/Shanghai',
    includeTime: true,
    instruction: false,
  })
  line(!/\d{2}:\d{2}/.test(noClock.line), '默认不含时分', noClock.line.split(',')[0])
  line(/\d{2}:\d{2}/.test(withClock.line), 'includeTime 含时分', withClock.line.split(',')[0])

  // ── 7. instruction 开关影响说明行 ──
  line(built.text.split('\n').length >= 3, 'instruction=true 有说明了', `${built.text.split('\n').length} 行`)
  line(en.text.split('\n').length === 3, 'instruction=false 仍保留兜底说明', `${en.text.split('\n').length} 行`)

  // ── 8. 正文绝不含未替换的变量占位 ──
  line(!built.text.includes('{{') && !built.text.includes('}}'), '正文无 {{}} 占位', 'ok')

  // ── 9. 身份行：关着就是空串，开着原样返回 ──
  line(buildIdentityText(empty.config) === '', 'identity 默认关闭 → 空串', 'ok')
  const on = normalizeConfig({ identity: { enabled: true, text: '  我是测试身份  ' } })
  line(buildIdentityText(on.config) === '我是测试身份', 'identity 开启 → 去空白', JSON.stringify(buildIdentityText(on.config)))

  // ── 10. 日期/星期工具在跨日边界上按给定时区算 ──
  const utcLate = new Date('2026-11-18T16:30:00Z') // 上海已是 11-19
  line(formatDate(utcLate, 'Asia/Shanghai') === '2026-11-19', '跨日按给定时区', formatDate(utcLate, 'Asia/Shanghai'))
  line(formatWeekday(utcLate, 'Asia/Shanghai', '中文') === '星期四', '星期随日期走', formatWeekday(utcLate, 'Asia/Shanghai', '中文'))

  console.log(`\n[RESULT] ${bad === 0 ? '全过' : `${bad} 项失败`} · 退出码 ${bad === 0 ? 0 : 1}`)
  process.exitCode = bad === 0 ? 0 : 1
})().catch((error) => {
  console.error(`[FAIL] 判据自身崩了：${error && error.message}`)
  process.exitCode = 1
})
