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

  // ── 11. ★ 插值闸门（2026-11-24 主人选定）──
  //
  // 为什么单独一节：`interpolate: true` 下，正文里一个未注册的 `{{x}}` 会让宿主的
  // 插值器抛错 ⇒ 整个会话发不出请求，而报错在服务端、界面只显示「请求失败」。
  // 判据必须与**宿主源码**同判据（dsh-system-prompt/lib/index.js:65,67），不能凭印象。
  {
    const { scanInterpolation, decideInterpolation, SAFE_INTERPOLATION_VARS } = await import(
      pathToFileURL(path.join(PKG, 'lib', 'persona.js')).href
    )

    line(
      Array.isArray(SAFE_INTERPOLATION_VARS) && SAFE_INTERPOLATION_VARS.join(',') === 'model,provider',
      '白名单 = model,provider（与宿主注册的两个变量一致）',
      String(SAFE_INTERPOLATION_VARS),
    )

    // 宿主不会抛的写法 ⇒ safe 必须 true
    for (const [label, text] of [
      ['无括号', '你是大肥鱼。'],
      ['{{model}}', '你由 {{model}} 驱动。'],
      ['{{provider}}', 'provider={{provider}}'],
      ['单个左括号（宿主当普通字符）', '这里只有 {{ 一个。'],
    ]) {
      const r = scanInterpolation(text)
      line(r.safe === true, `放行：${label}`, `safe=${r.safe}`)
    }

    // 宿主会抛的写法 ⇒ safe 必须 false，且要能指名
    const rejected = [
      ['未注册 {{foo}}', '你叫 {{foo}}。', 'unknown', '{{foo}}'],
      ['中文名 {{名字}}', '你叫 {{名字}}。', 'bad', '{{名字}}'],
      ['带空格 {{ model }}', '你叫 {{ model }}。', 'bad', '{{ model }}'],
      ['空的 {{}}', '空的 {{}} 组。', 'bad', '{{}}'],
      ['有 }} 但不完整', '坏的 {{ abc 。}} 收尾', 'bad', '{{ abc 。}}'],
    ]
    for (const [label, text, bucket, expect] of rejected) {
      const r = scanInterpolation(text)
      line(r.safe === false, `拦住：${label}`, `safe=${r.safe}`)
      line(
        Array.isArray(r[bucket]) && r[bucket].includes(expect),
        `能指名：${label} → ${expect}`,
        JSON.stringify(r[bucket]).slice(0, 60),
      )
    }

    // decideInterpolation：安全 ⇒ true；不安全 ⇒ 降级 false 且 note 说清原因
    const okDecision = decideInterpolation('你由 {{model}} 驱动。')
    line(okDecision.interpolate === true, 'decide：合法正文 → interpolate:true', okDecision.note)
    const badDecision = decideInterpolation('你叫 {{oops}}。')
    line(badDecision.interpolate === false, '★ decide：非法正文 → 降级 false（会话不会死）', badDecision.note)
    line(
      badDecision.note.includes('{{oops}}'),
      'decide：降级原因指名违规词',
      badDecision.note,
    )

    // ★ 负控：把宿主规则写松（允许任意变量名）必须让上面的断言红。
    //   这里不真去改宿主，而是证明「判据依赖的正是那条正则」：中文名一旦被当合法，
    //   scanInterpolation 的 safe 就会翻成 true，与宿主实际会抛的事实矛盾。
    line(
      scanInterpolation('你叫 {{名字}}。').safe === false,
      '负控锚点：中文变量名必须被判非法（宿主的 VARIABLE_NAME 不允许）',
      'ok',
    )

    // 出厂模板本身必须过闸——否则新装用户第一次保存就被拦
    const { FISH_TEXT } = await import(pathToFileURL(path.join(PKG, 'lib', 'persona.js')).href)
    line(scanInterpolation(FISH_TEXT).safe === true, '★ 出厂「大肥鱼」正文本身合规', 'ok')
  }

  console.log(`\n[RESULT] ${bad === 0 ? '全过' : `${bad} 项失败`} · 退出码 ${bad === 0 ? 0 : 1}`)
  process.exitCode = bad === 0 ? 0 : 1
})().catch((error) => {
  console.error(`[FAIL] 判据自身崩了：${error && error.message}`)
  process.exitCode = 1
})
