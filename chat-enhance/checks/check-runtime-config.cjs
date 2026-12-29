'use strict'
/**
 * 判据 8 —— 真实入参形态：用宿主的 Config 校验结果去调 apply
 *
 * 为什么必须有这一条（2026-11-19 实机事故）：
 *   之前的 check-apply.cjs 用**普通对象**当 config 调 apply，全绿；
 *   但宿主实际传进来的是**经过 Config 校验的对象**，其中 volatile 字段是访问器（{ get() {} }），
 *   于是 apply 里读到 `{}` ⇒ style 退回 off、meta/identity 被判关、并冒出 config:notes(3)。
 *   判据与真实行为脱节，绿了也没用。这条专门补上。
 *
 * 用法：.\工具\node24.cmd 项目\dsh-plugins\chat-enhance\checks\check-runtime-config.cjs
 * 退出码：0 全过 · 1 有失败
 */

const path = require('node:path')
const { pathToFileURL } = require('node:url')

const PKG = path.join(__dirname, '..')
let bad = 0
const line = (ok, tag, detail) => {
  if (!ok) bad++
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${tag.padEnd(44)} ${detail}`)
}

/** 桩 systemPrompt：记录注册，返回 disposer。 */
function stubSystemPrompt() {
  const calls = { contexts: [], sections: [] }
  return {
    calls,
    service: {
      context(entry) {
        calls.contexts.push(entry)
        return () => {}
      },
      section(entry) {
        calls.sections.push(entry)
        return () => {}
      },
    },
  }
}

function stubCtx(service) {
  const handlers = new Map()
  return {
    handlers,
    get: (name) => (name === 'systemPrompt' ? service : undefined),
    effect: (factory) => factory(),
    on: (name, handler) => {
      handlers.set(name, handler)
      return () => handlers.delete(name)
    },
  }
}

;(async () => {
  const indexMod = await import(pathToFileURL(path.join(PKG, 'index.js')).href)
  const Config = indexMod.Config

  // ── 1. 必须声明 inject，否则 apply 时 systemPrompt 还没就绪 ──
  line(Array.isArray(indexMod.inject), '导出 inject 数组', JSON.stringify(indexMod.inject))
  line(
    Array.isArray(indexMod.inject) && indexMod.inject.includes('systemPrompt'),
    'inject 含 systemPrompt',
    Array.isArray(indexMod.inject) ? indexMod.inject.join(', ') : '无',
  )

  // ── 2. 用宿主 Config 校验后的对象当入参（真实形态）──
  //
  // 2026-11-24 起人格改为「档案库」：personas 是对象数组、**整体** volatile。
  const patchLike = {
    enabled: true,
    meta: { enabled: true, location: '', platform: 'App', language: '中文', includeTime: false, instruction: true, order: 150 },
    identity: { enabled: false, text: '该助手为DeepSeek，由深度求索公司创造。', order: 100 },
    personas: [{ id: 'fish', name: '大肥鱼', text: '你是大肥鱼，测试用正文。' }],
    activeId: 'fish',
  }
  const validated = Config(patchLike)

  // 先确认这个对象确实是「访问器形态」——否则这条判据就失去意义
  const personasIsAccessor = validated.personas && typeof validated.personas.get === 'function'
  line(personasIsAccessor, '入参确实是 volatile 访问器形态', personasIsAccessor ? 'validated.personas.get() 存在' : '不是访问器，判据失效')
  // 数组整体 volatile 时 get() 必须返回完整普通数组（这是档案能读出来的前提）
  const personasValue = personasIsAccessor ? validated.personas.get() : validated.personas
  line(
    Array.isArray(personasValue) && personasValue.length === 1 && typeof personasValue[0].text === 'string',
    'personas.get() 返回完整对象数组',
    Array.isArray(personasValue) ? `${personasValue.length} 条` : `typeof=${typeof personasValue}`,
  )

  const prompt = stubSystemPrompt()
  const ctx = stubCtx(prompt.service)
  indexMod.apply(ctx, validated)

  // ── 3. 关键断言：人格必须真的按 activeId 注册 ──
  const agentHandler = ctx.handlers.get('agent/created')
  line(typeof agentHandler === 'function', '注册了 agent/created 监听', typeof agentHandler)

  // 模拟一个 agent 被创建，看它拿到的正文是什么
  let captured = null
  if (typeof agentHandler === 'function') {
    const agentPrompt = {
      context() {},
      section(entry) {
        captured = entry
        return () => {}
      },
    }
    const agentCtx = {
      get: (name) => (name === 'systemPrompt' ? agentPrompt : undefined),
      effect: (factory) => factory(),
    }
    try {
      agentHandler({ agent: { ctx: agentCtx, session: 's1' } })
    } catch (error) {
      line(false, 'agent/created 回调不抛', String(error.message))
    }
  }

  line(captured !== null, 'agent 作用域注册了人格段', captured === null ? '没注册' : captured.name)
  if (captured !== null) {
    line(captured.name === 'deployment:persona-prefix', '段名 = 预设段名', captured.name)
    line(
      captured.text === '你是大肥鱼，测试用正文。',
      '正文逐字等于激活档案的 text',
      JSON.stringify(String(captured.text).slice(0, 40)),
    )
    line(captured.interpolate === true, 'interpolate=true（{{model}} 可插值）', String(captured.interpolate))
  }

  // ── 3b. ★ 缺陷 B 回归：改配置后**新 agent** 必须拿到新正文 ──
  //
  // 原实现把正文算在 apply 的闭包里，这里改了访问器的值也不会变。这条断言就是钉它。
  //
  // 怎么模拟「设置页保存」：volatile 访问器是只读的 `{ get }`（实测无 set），
  // 宿主更新时换的是它背后读的那份存储。所以这里换成**读可变单元格**的桩访问器，
  // 语义完全一致：get() 每次调用返回当时的值，正是宿主就地生效的形态。
  if (typeof agentHandler === 'function') {
    // 关键：必须用**桩访问器**重新 apply 一次，让闭包持有它。
    // 上面那次 apply 拿的是真实 Config 对象，它的访问器只读且值已固定，模拟不了「保存」。
    //
    // 时序才是这条用例的全部意义：
    //   ① apply 时档案正文是「旧正文」；
    //   ② **apply 之后**把值改成「新正文」（模拟用户在设置页保存）；
    //   ③ 再触发 agent/created，新 agent 必须拿到「新正文」。
    // 原实现（闭包缓存）会在 ③ 拿到「旧正文」而失败——这正是缺陷 B。
    const cell = { personas: [{ id: 'fish', name: '大肥鱼', text: '旧正文' }] }
    const mutableConfig = {
      enabled: true,
      meta: { enabled: false },
      identity: { enabled: false },
      personas: { get: () => cell.personas },
      activeId: { get: () => 'fish' },
    }

    let captured2 = null
    const prompt2 = stubSystemPrompt()
    const ctx2 = stubCtx(prompt2.service)
    try {
      indexMod.apply(ctx2, mutableConfig)
      const handler2 = ctx2.handlers.get('agent/created')
      if (typeof handler2 !== 'function') throw new Error('第二次 apply 未注册 agent/created')

      // ② apply 之后才改值 —— 模拟设置页保存
      cell.personas = [{ id: 'fish', name: '大肥鱼', text: '改过之后的正文。' }]

      handler2({
        agent: {
          ctx: {
            get: (n) => (n === 'systemPrompt'
              ? { context() {}, section(entry) { captured2 = entry; return () => {} } }
              : undefined),
            effect: (f) => f(),
          },
          session: 's2',
        },
      })
    } catch (error) {
      line(false, '改配置后第二個 agent 不抛', String(error.message))
    }
    line(
      captured2 !== null && captured2.text === '改过之后的正文。',
      '★ apply 之后改配置 ⇒ 新 agent 拿到新正文（缺陷 B 已修）',
      captured2 === null ? '没注册' : JSON.stringify(String(captured2.text).slice(0, 40)),
    )
  } else {
    line(false, '★ 缺陷 B 回归用例可执行', 'agent/created 未注册，用例跳过')
  }

  // ── 3c. activeId 置空 ⇒ 不注册（退回原厂）──
  if (typeof agentHandler === 'function') {
    const cell3 = { personas: [{ id: 'fish', name: '大肥鱼', text: '不该被注册的正文' }], activeId: '' }
    const mutable3 = {
      personas: { get: () => cell3.personas },
      activeId: { get: () => cell3.activeId },
    }
    // 直接验纯函数层：这是 activeId 置空的唯一判定点
    const { readActivePersona } = await import(pathToFileURL(path.join(PKG, 'lib', 'config.js')).href)
    const decided = readActivePersona(mutable3)
    line(decided.text === '' && decided.id === '', '★ activeId 置空 ⇒ 判定为不注入（原厂）', decided.note)
  }

  // ── 3d. activeId 指向不存在的档案 ⇒ 退回原厂（不能变成无人格）──
  {
    const { readActivePersona } = await import(pathToFileURL(path.join(PKG, 'lib', 'config.js')).href)
    const dangling = readActivePersona({
      personas: { get: () => [{ id: 'a', name: 'A', text: 'A 的正文' }] },
      activeId: { get: () => 'ghost' },
    })
    line(dangling.text === '' && dangling.id === '', '★ activeId 指向不存在档案 ⇒ 退回原厂', dangling.note)
  }

  // ── 3e. 档案正文为空白 ⇒ 等同不存在，退回原厂 ──
  {
    const { readActivePersona } = await import(pathToFileURL(path.join(PKG, 'lib', 'config.js')).href)
    const blank = readActivePersona({
      personas: { get: () => [{ id: 'a', name: 'A', text: '   ' }] },
      activeId: { get: () => 'a' },
    })
    line(blank.text === '', '★ 档案正文空白 ⇒ 退回原厂', blank.note)
  }

  // ── 4. 元信息也要按真实形态注册（meta.enabled 同样是访问器）──
  line(prompt.calls.contexts.length === 1, '元信息 context 注册 1 次', `${prompt.calls.contexts.length} 次`)
  const metaEntry = prompt.calls.contexts[0]
  if (metaEntry) {
    const produced = typeof metaEntry.text === 'function' ? metaEntry.text() : ''
    line(typeof produced === 'string' && produced.length > 0, '元信息正文非空', `${produced.length} 字符`)
    line(produced.includes('App'), '平台按配置为 App（不是回落默认）', produced.split('\n')[1] || '')
  }

  // ── 5. 真实形态下不得产生类型告警（原事故就是 notes(3)）──
  const { normalizeConfig } = await import(pathToFileURL(path.join(PKG, 'lib', 'config.js')).href)
  const normalized = normalizeConfig(validated)
  line(normalized.notes.length === 0, '真实入参下无类型告警', normalized.notes.length === 0 ? 'ok' : normalized.notes.join(' / '))
  line(normalized.config.activeId === 'fish', '归一化后 activeId=fish', normalized.config.activeId)
  line(normalized.config.meta.enabled === true, '归一化后 meta.enabled=true', String(normalized.config.meta.enabled))

  // ── 6. 负控：不拆访问器就会出错（证明这条判据真的在防这个坑）──
  const rawAccessorPersonas = validated.personas
  line(typeof rawAccessorPersonas === 'object', '负控前提：直接读 personas 得到的是对象', JSON.stringify(rawAccessorPersonas).slice(0, 40))
  line(
    !Array.isArray(rawAccessorPersonas),
    '负控：不拆访问器时 personas 不是数组（原 bug 成因）',
    `Array.isArray=${Array.isArray(rawAccessorPersonas)}`,
  )

  // ── 7. 服务缺席时必须显式落诊断，不能只写 branches（否则「装了但空转」无从发现）──
  const indexSource = require('node:fs').readFileSync(path.join(PKG, 'index.js'), 'utf8')
  line(
    /reason:\s*'systemPrompt-missing'/.test(indexSource),
    '服务缺席落显式诊断（systemPrompt-missing）',
    /reason:\s*'systemPrompt-missing'/.test(indexSource) ? 'ok' : '缺',
  )
  line(
    /stage:\s*'config-note'/.test(indexSource),
    '配置告警逐条落盘（不再只有 notes(N)）',
    /stage:\s*'config-note'/.test(indexSource) ? 'ok' : '缺',
  )
  line(
    /LOCALAPPDATA/.test(indexSource),
    '诊断目录不依赖会话级 TEMP（避免假阴性）',
    /LOCALAPPDATA/.test(indexSource) ? 'ok' : '仍用 TEMP',
  )

  console.log(`\n[RESULT] ${bad === 0 ? '全过' : `${bad} 项失败`} · 退出码 ${bad === 0 ? 0 : 1}`)
  process.exitCode = bad === 0 ? 0 : 1
})().catch((error) => {
  console.error(`[FAIL] 判据自身崩了：${error && error.message}`)
  process.exitCode = 1
})
