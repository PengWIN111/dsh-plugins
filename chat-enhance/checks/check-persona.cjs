'use strict'
/**
 * 判据 6 —— 人格：覆盖机制、档案解析、退回原厂
 *
 * 这条判据要挡住三类错，每一类都真的会让人「以为改了其实没改」：
 *  ① 段名写错 ⇒ 不覆盖预设，人格**叠加**成两段（最隐蔽，模型会两套都听）；
 *  ② 段挂在全局而不是 agent 作用域 ⇒ 同上，且更难发现；
 *  ③ 退回原厂的判定漏一条 ⇒ 出现「删了档案但 activeId 还指着它」的无人格状态。
 *
 * ★ 2026-11-24 变更（主人明确要求）★
 *   原第 4 条那 12 项内容是**人设正文的措辞断言**（称呼主人 / 不许编造 / emoji 上限…）。
 *   主人原话：「去掉吧，人设模板我会和你一起定稿的，不用再校验一次」。
 *   现已全部移除，连同 4b（只问一个问题）与第 5 条（无空泛措辞）——都属内容校验。
 *   保留下来的是**机制层**断言：段名、作用域、档案解析、退回原厂。
 *   体积预算（原第 6 条）改为「只报告不判定」：正文可编辑，硬阈值会变成假告警源。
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
const note = (tag, detail) => {
  console.log(`       ${tag.padEnd(40)} ${detail}`)
}

/** 预设人格段的固定段名（宿主 PERSONA_PREFIX_SECTION 的字面值）。 */
const PRESET_SECTION_NAME = 'deployment:persona-prefix'

;(async () => {
  const persona = await import(pathToFileURL(path.join(PKG, 'lib', 'persona.js')).href)
  const {
    resolveActive,
    migrateLegacy,
    builtinPersonas,
    factoryTextOf,
    normalizePersonas,
    normalizePersona,
    styleSize,
    nextPersonaId,
    BUILTIN_FISH_ID,
    MAX_PERSONAS,
    CUSTOM_MAX_CHARS,
  } = persona
  const indexMod = await import(pathToFileURL(path.join(PKG, 'index.js')).href)

  // ── 1. 段名必须与预设一致（写错就变成叠加而非覆盖）──
  const indexSource = require('node:fs').readFileSync(path.join(PKG, 'index.js'), 'utf8')
  const declared = indexSource.match(/PERSONA_PREFIX_SECTION_NAME = '([^']+)'/)
  line(declared !== null, '代码里声明了人格段名常量', declared ? declared[1] : '没找到')
  line(declared !== null && declared[1] === PRESET_SECTION_NAME, '段名 = 预设的段名（才会覆盖）', `${declared?.[1]}`)

  // ── 2. 必须挂在 agent/created 上、注册走 agent.ctx，不是全局 ──
  line(/agent\/created/.test(indexSource), '监听 agent/created', /agent\/created/.test(indexSource) ? 'ok' : '缺')
  line(/agentCtx|agent\?\.ctx|agent\.ctx/.test(indexSource), '注册走 agent 作用域', 'ok')
  line(
    !/registerSection\.call\(systemPrompt,\s*\{\s*name: PERSONA_PREFIX_SECTION_NAME/.test(indexSource),
    '没有在全局直接注册人格段',
    'ok',
  )

  // ── 2b. ★ 缺陷 B 防回归：人格正文必须是**每次现读**，不能在 apply 时算好存起来 ──
  //
  // 判法：源码里 `readActivePersona(...)` 必须出现在 agent/created 回调内部，
  // 而不是只在 apply 顶层算一次。两条都查：出现次数 ≥2（顶层一次 + 回调内一次），
  // 且回调段里确实有一次。
  const readCalls = indexSource.match(/readActivePersona\s*\(/g) || []
  line(readCalls.length >= 2, '★ readActivePersona 至少调用 2 次（顶层 + 回调内）', `${readCalls.length} 次`)
  const handlerStart = indexSource.indexOf("'agent/created'")
  const handlerBody = handlerStart === -1 ? '' : indexSource.slice(handlerStart, handlerStart + 4000)
  line(
    /readActivePersona\s*\(/.test(handlerBody),
    '★ agent/created 回调内确实现读人格配置',
    /readActivePersona\s*\(/.test(handlerBody) ? 'ok' : '缺 —— 又变回闭包快照了',
  )

  // ── 3. 档案解析：三条退回原厂的路径 ──
  line(resolveActive({}).text === '', 'activeId 缺省 → 不注入', '空串')
  line(resolveActive({ activeId: '' }).text === '', 'activeId 空串 → 不注入', '空串')
  line(
    resolveActive({ activeId: '   ' }).text === '',
    'activeId 纯空白 → 不注入',
    '空串',
  )

  const one = [{ id: 'a', name: 'A', text: '正文 A' }]
  const hit = resolveActive({ activeId: 'a', personas: one })
  line(hit.text === '正文 A' && hit.id === 'a', '命中档案 → 返回其正文', hit.text)

  const dangling = resolveActive({ activeId: 'ghost', personas: one })
  line(dangling.text === '' && dangling.id === '', '★ activeId 指向不存在 → 退回原厂', dangling.note)

  const blank = resolveActive({ activeId: 'a', personas: [{ id: 'a', name: 'A', text: '   ' }] })
  line(blank.text === '', '★ 档案正文空白 → 退回原厂', blank.note)

  const blankNoId = resolveActive({ activeId: '', personas: one })
  line(blankNoId.text === '', '两条路径同时命中 → 仍是原厂', blankNoId.note)

  // ── 4. 归一化：脏数据不得让解析崩 ──
  const messy = normalizePersonas([
    { id: 'a', name: 'A', text: 'x' },
    { id: 'a', name: '重复', text: 'y' }, // 重复 id
    { name: '无 id' }, // 无 id
    null,
    'not-an-object',
    { id: '  b  ', name: ' B ', text: ' z ' },
  ])
  line(messy.personas.length === 2, '归一化：去重 + 丢非法项', `${messy.personas.length} 条`)
  line(messy.personas[0].id === 'a', '归一化：保留第一个重复项', messy.personas[0].id)
  line(messy.personas[1].id === 'b' && messy.personas[1].name === 'B', '归一化：id/name 去空白', `${messy.personas[1].id}/${messy.personas[1].name}`)
  line(messy.notes.length >= 2, '归一化：逐项记 notes', `${messy.notes.length} 条`)

  line(normalizePersonas(undefined).personas.length === 0, 'undefined → 空数组', 'ok')
  line(normalizePersonas('nope').notes.length === 1, '非数组 → 记一条 note', 'ok')

  const tooMany = normalizePersonas(
    Array.from({ length: MAX_PERSONAS + 5 }, (_, i) => ({ id: `p${i}`, name: '', text: 'x' })),
  )
  line(tooMany.personas.length === MAX_PERSONAS, `封顶 ${MAX_PERSONAS} 条`, `${tooMany.personas.length} 条`)

  const longText = normalizePersona({ id: 'x', name: 'n', text: 'y'.repeat(CUSTOM_MAX_CHARS + 500) })
  line(longText.text.length === CUSTOM_MAX_CHARS, `正文超长截到 ${CUSTOM_MAX_CHARS}`, `${longText.text.length} 字`)

  // ── 5. 旧配置迁移（主人 2026-11-24 定：自动搬家，保留现在这套）──
  const migFish = migrateLegacy({ style: 'fish' })
  line(migFish.activeId === BUILTIN_FISH_ID, '★ style=fish → 迁移出 fish 档案并激活', migFish.activeId)
  line(migFish.personas.length === 1 && migFish.personas[0].text.length > 200, '★ 迁移正文是完整内置正文（不是空壳）', `${migFish.personas[0]?.text?.length} 字`)

  const migCustom = migrateLegacy({ style: 'custom', customText: '我的人格' })
  line(migCustom.activeId === 'custom' && migCustom.personas[0].text === '我的人格', '★ style=custom → 迁移出自定义档案', migCustom.personas[0]?.text)

  const migCustomEmpty = migrateLegacy({ style: 'custom', customText: '   ' })
  line(migCustomEmpty.activeId === '' && migCustomEmpty.personas.length === 0, 'custom 正文空 → 原厂', 'ok')

  const migOff = migrateLegacy({ style: 'off' })
  line(migOff.activeId === '' && migOff.personas.length === 0, 'off → 原厂', 'ok')

  const migNone = migrateLegacy({})
  line(migNone.activeId === '' && migNone.personas.length === 0, '无旧配置 → 原厂', 'ok')

  // ── 6. 出厂档案与「恢复出厂」 ──
  const factory = builtinPersonas()
  line(factory.length === 1 && factory[0].id === BUILTIN_FISH_ID, '出厂档案只有 fish 一条', factory.map((p) => p.id).join(','))
  line(factoryTextOf(BUILTIN_FISH_ID) !== undefined, '能取到 fish 的出厂正文', `${factoryTextOf(BUILTIN_FISH_ID)?.length} 字`)
  line(factoryTextOf('nope') === undefined, '未知 id 取不到出厂正文', 'ok')

  // 防手滑：出厂副本必须与常量逐字相等，且改副本不能影响常量
  factory[0].text = '被改了'
  line(builtinPersonas()[0].text !== '被改了', '出厂副本是深拷贝（改副本不影响常量）', 'ok')

  // ── 7. 新 id 生成不得撞车 ──
  const idNew = nextPersonaId([{ id: 'persona-1' }, { id: 'persona-3' }])
  line(idNew === 'persona-2', 'nextPersonaId 跳过已占用', idNew)
  line(nextPersonaId([]) === 'persona-1', '空列表从 persona-1 开始', nextPersonaId([]))

  // ── 8. 体积统计：数字必须与宿主 token-meter 同公式 ──
  const size = styleSize('abcdefgh')
  line(size.chars === 8 && size.bytes === 8, 'styleSize 字符/字节', `${size.chars}/${size.bytes}`)
  line(size.tokens === Math.ceil(8 / 4) + 4, 'token = ceil(字符/4)+4（宿主公式）', `${size.tokens}`)
  line(styleSize('').tokens === 0, '空正文 token=0', `${styleSize('').tokens}`)
  const cjk = styleSize('大肥鱼')
  line(cjk.chars === 3, '中日韩字符按码点计（不按字节）', `${cjk.chars} 字 / ${cjk.bytes} B`)

  // ── 9. internals 暴露了人格入口，便于外部核对 ──
  line(typeof indexMod.internals === 'object', 'internals 可用', 'ok')
  line(
    typeof indexMod.internals.readActivePersona === 'function',
    'internals 暴露 readActivePersona',
    typeof indexMod.internals.readActivePersona,
  )

  // ── 10. 体积只报告不判定（正文可编辑，硬阈值会是假告警源）──
  const fish = factoryTextOf(BUILTIN_FISH_ID) || ''
  const fishSize = styleSize(fish)
  note('参考：出厂 fish 体积', `${fishSize.chars} 字 · ${fishSize.bytes} B · 约 ${fishSize.tokens} token`)
  const dshDefault = 'You are a coding agent powered by the {{model}} model.'
  note('参考：DSH 默认人格段', `约 ${styleSize(dshDefault).tokens} token（fish 多 ${fishSize.tokens - styleSize(dshDefault).tokens}）`)

  // ── 11. 出厂正文漂移防线：patch 与代码常量必须**逐字**相同 ──
  //
  // 两处各存一份「大肥鱼」正文：patch 的 personas[0].text 与这里的 FISH_TEXT。
  // 一处改了另一处没改 ⇒「新装的」与「点恢复出厂的」不是同一段话，极难发现。
  // 这条在 check-structure 里只查关键句，这里做逐字比对。
  const ymlPath = path.join(PKG, 'cordis.patch.yml')
  try {
    const yml = require('node:fs').readFileSync(ymlPath, 'utf8')
    const marker = 'text: |-'
    const start = yml.indexOf(marker)
    if (start === -1) {
      line(false, '★ patch 里有块标量正文', '找不到 text: |-')
    } else {
      const bodyStart = yml.indexOf('\n', start) + 1
      const collected = []
      let cursor = bodyStart
      while (cursor < yml.length) {
        const nl = yml.indexOf('\n', cursor)
        const raw = nl === -1 ? yml.slice(cursor) : yml.slice(cursor, nl)
        if (raw.trim() === '') {
          collected.push('')
          cursor = nl === -1 ? yml.length : nl + 1
          continue
        }
        // 块标量内容统一缩进 14 个空格（与 patch 的层级一致）
        if (!/^ {14}/.test(raw)) break
        collected.push(raw.slice(14))
        cursor = nl === -1 ? yml.length : nl + 1
      }
      while (collected.length > 0 && collected[collected.length - 1] === '') collected.pop()
      const yamlText = collected.join('\n')
      line(yamlText === fish, '★ patch 出厂正文 = 代码 FISH_TEXT（逐字）', yamlText === fish ? 'ok' : `yaml ${yamlText.length} 字 vs code ${fish.length} 字`)
    }
  } catch (error) {
    line(false, '★ patch 出厂正文可比对', String(error.message))
  }

  console.log(`\n[RESULT] ${bad === 0 ? '全过' : `${bad} 项失败`} · 退出码 ${bad === 0 ? 0 : 1}`)
  process.exitCode = bad === 0 ? 0 : 1
})().catch((error) => {
  console.error(`[FAIL] 判据自身崩了：${error && error.message}`)
  process.exitCode = 1
})
