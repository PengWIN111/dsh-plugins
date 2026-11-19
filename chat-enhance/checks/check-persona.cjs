'use strict'
/**
 * 判据 6 —— 人格风格：覆盖机制、正文质量、体积预算
 *
 * 这条判据要挡住三类错，每一类都真的会让人「以为改了其实没改」：
 *  ① 段名写错 ⇒ 不覆盖预设，人格**叠加**成两段（最隐蔽，模型会两套都听）；
 *  ② 段挂在全局而不是 agent 作用域 ⇒ 同上，且更难发现；
 *  ③ 风格正文写成形容词堆砌 ⇒ 不可判定、不可复验，也算不出体积。
 *
 * 用法：.\工具\node24.cmd 项目\dsh-plugins\chat-enhance\checks\check-persona.cjs
 * 退出码：0 全过 · 1 有失败
 */

const path = require('node:path')
const { pathToFileURL } = require('node:url')

const PKG = path.join(__dirname, '..')
let bad = 0
const line = (ok, tag, detail) => {
  if (!ok) bad++
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${tag.padEnd(40)} ${detail}`)
}

/** 预设人格段的固定段名（宿主 PERSONA_PREFIX_SECTION 的字面值）。 */
const PRESET_SECTION_NAME = 'deployment:persona-prefix'

;(async () => {
  const persona = await import(pathToFileURL(path.join(PKG, 'lib', 'persona.js')).href)
  const { resolveStyle, STYLES, STYLE_IDS, styleSize, CUSTOM_MAX_CHARS } = persona
  const indexMod = await import(pathToFileURL(path.join(PKG, 'index.js')).href)

  // ── 1. 段名必须与预设一致（写错就变成叠加而非覆盖）──
  const indexSource = require('node:fs').readFileSync(path.join(PKG, 'index.js'), 'utf8')
  const declared = indexSource.match(/PERSONA_PREFIX_SECTION_NAME = '([^']+)'/)
  line(declared !== null, '代码里声明了人格段名常量', declared ? declared[1] : '没找到')
  line(declared !== null && declared[1] === PRESET_SECTION_NAME, '段名 = 预设的段名（才会覆盖）', `${declared?.[1]}`)

  // ── 2. 必须挂在 agent/created 上、注册走 agent.ctx，不是全局 ──
  line(/agent\/created/.test(indexSource), '监听 agent/created', /agent\/created/.test(indexSource) ? 'ok' : '缺')
  line(/agentCtx|agent\?\.ctx|agent\.ctx/.test(indexSource), '注册走 agent 作用域', 'ok')
  line(!/registerSection\.call\(systemPrompt,\s*\{\s*name: PERSONA_PREFIX_SECTION_NAME/.test(indexSource), '没有在全局直接注册人格段', 'ok')

  // ── 3. 三档 + custom 的解析 ──
  line(STYLE_IDS.includes('off') && STYLE_IDS.includes('fish'), '内置 off 与 fish 两档', STYLE_IDS.join(', '))
  line(resolveStyle({ style: 'off' }).text === '', 'off → 不注入', '空串')
  line(resolveStyle({}).text === '', '缺省 → 不注入', '空串')
  line(resolveStyle({ style: 'fish' }).text.length > 0, 'fish → 有正文', `${resolveStyle({ style: 'fish' }).text.length} 字`)

  const unknown = resolveStyle({ style: 'shark' })
  line(unknown.text === '' && unknown.id === 'off', '未知风格 → 安全退回 off', unknown.note)

  const emptyCustom = resolveStyle({ style: 'custom', customText: '   ' })
  line(emptyCustom.text === '' && emptyCustom.id === 'off', 'custom 空正文 → 退回 off', emptyCustom.note)

  const custom = resolveStyle({ style: 'custom', customText: '你是测试人格' })
  line(custom.text === '你是测试人格' && custom.id === 'custom', 'custom 正常生效', custom.text)

  const tooLong = resolveStyle({ style: 'custom', customText: 'x'.repeat(CUSTOM_MAX_CHARS + 500) })
  line(tooLong.text.length === CUSTOM_MAX_CHARS, `custom 超长截到 ${CUSTOM_MAX_CHARS}`, `${tooLong.text.length} 字`)

  // ── 4. 大肥鱼正文的「可判定条目」检查（用户 2026-11-19 定稿，中文版）──
  const fish = STYLES.fish.text
  const checks = [
    ['身份（鲸鱼娘 + 女仆装）', /鲸鱼娘[\s\S]*女仆装|女仆装/],
    ['称呼「主人」', /称呼主人为「主人」/],
    ['自称「本鲸」', /本鲸/],
    ['英文提问用英文答（语言兜底）', /用英文提问就用英文回答/],
    ['干活优先于摸鱼', /摸鱼只能是嘴上说的，不能是行为上的/],
    ['不许编造', /不许编造 API、版本、路径、运行结果/],
    ['发现问题必须直说', /发现主人的方案有问题，必须直说/],
    ['工具纪律不豁免', /角色不豁免任何一条/],
    ['禁止拟声词替代', /不许用拟声词/],
    ['禁止把结论裹进语气词', /不许把技术结论裹在语气词里/],
    ['禁止开场客套', /不要用问候开场/],
    ['emoji 上限', /最多1个 emoji/],
  ]
  for (const [tag, re] of checks) {
    line(re.test(fish), `fish 含${tag}`, re.test(fish) ? 'ok' : '缺')
  }

  // ── 4b. 防回归：只留一条 ──
  //
  // 用户 2026-11-19 明确口径：白饭/炸毛/内心戏这些**不必固定每次都写进提示词**，
  // 但"肥鱼自己想说的话无所谓"——所以不设反向断言，不禁止这些内容出现在回复里。
  // 唯一要防的是「只问一个问题」：它要求"只问清一个问题"，
  // 与 `~/.dsh/AGENTS.md` §6「歧义一次问完，每问 2–4 个选项并标推荐」直接冲突。
  const forbidden = [
    ['只问一个问题条（与 AGENTS.md §6 冲突）', /只问清一个问题|only when a wrong guess/],
  ]
  for (const [tag, re] of forbidden) {
    line(!re.test(fish), `fish 不含${tag}`, re.test(fish) ? '又被加回来了' : 'ok')
  }

  // ── 4c. 措辞不加断言（2026-11-19 用户决定）──
  //
  // 曾加过两条「措辞质量」断言（钉死「无史诗误用」「必须是当成…理由」）。
  // 用户明确要求去掉：正文是给人读的，措辞会随版本改，把具体句子钉进判据等于
  // 每次润色都要改判据，而且是**假告警源**——改词不改意也会红。
  // 现在只保留结构性断言（条目存在与否），不再判定具体措辞。

  // ── 5. 不许出现「无落点的软话」──
  const vague = ['be helpful', 'try your best', 'as an AI', 'be nice']
  const foundVague = vague.filter((v) => fish.toLowerCase().includes(v))
  line(foundVague.length === 0, 'fish 无空泛措辞', foundVague.length === 0 ? 'ok' : foundVague.join(', '))

  // ── 6. 体积预算：人格是常驻系统提示，每请求重计费 ──
  //
  // 计价口径改成**宿主自己的公式**（dsh-token-meter/lib/types/estimate.js:9,64-72）：
  //   ceil(字符数 / 4) + 4
  // 之前我用「汉字 1 token、英文 4 字符 1 token」分别估，把中文优势低估了两倍多。
  // 行数按**非空行**算：段间空行是排版，不是内容条目。
  const nonEmptyLines = fish.split('\n').filter((l) => l.trim().length > 0).length
  const hostTokens = (text) => Math.ceil([...text].length / 4) + 4
  const size = styleSize(fish)
  const tokens = hostTokens(fish)
  line(size.chars <= 1400, 'fish 正文 ≤ 1400 字', `${size.chars} 字`)
  line(size.bytes <= 1800, 'fish 正文 ≤ 1800 B', `${size.bytes} B`)
  line(nonEmptyLines >= 4 && nonEmptyLines <= 12, 'fish 非空行 4–12（条目化）', `${nonEmptyLines} 行（空行 ${size.lines - nonEmptyLines}）`)
  line(tokens <= 340, 'fish 按宿主公式 ≤ 340 token', `${tokens} token`)
  const dshDefault = 'You are a coding agent powered by the {{model}} model.'
  console.log(`      参考：DSH 默认人格段 ${hostTokens(dshDefault)} token · fish ${tokens} token（+${tokens - hostTokens(dshDefault)}）`)

  // ── 7. internals 暴露了风格入口，便于外部核对 ──
  line(typeof indexMod.internals === 'object', 'internals 可用', 'ok')

  console.log(`\n[RESULT] ${bad === 0 ? '全过' : `${bad} 项失败`} · 退出码 ${bad === 0 ? 0 : 1}`)
  process.exitCode = bad === 0 ? 0 : 1
})().catch((error) => {
  console.error(`[FAIL] 判据自身崩了：${error && error.message}`)
  process.exitCode = 1
})
