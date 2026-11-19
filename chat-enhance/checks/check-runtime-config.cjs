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
  const patchLike = {
    enabled: true,
    meta: { enabled: true, location: '', platform: 'App', language: '中文', includeTime: false, instruction: true, order: 150 },
    identity: { enabled: false, text: '该助手为DeepSeek，由深度求索公司创造。', order: 100 },
    style: 'fish',
    customText: '',
  }
  const validated = Config(patchLike)

  // 先确认这个对象确实是「访问器形态」——否则这条判据就失去意义
  const styleIsAccessor = validated.style && typeof validated.style.get === 'function'
  line(styleIsAccessor, '入参确实是 volatile 访问器形态', styleIsAccessor ? 'validated.style.get() 存在' : '不是访问器，判据失效')

  const prompt = stubSystemPrompt()
  const ctx = stubCtx(prompt.service)
  indexMod.apply(ctx, validated)

  // ── 3. 关键断言：风格必须真的按 fish 注册 ──
  const styleCall = prompt.calls.sections.find((s) => s.name === 'deployment:persona-prefix')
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
    line(typeof captured.text === 'string' && captured.text.length > 200, '正文非空且是字符串', `${String(captured.text).length} 字符`)
    line(
      typeof captured.text === 'string' && captured.text.includes('大肥鱼'),
      '正文确实是 fish 风格（不是退回 off）',
      typeof captured.text === 'string' && captured.text.includes('大肥鱼') ? 'ok' : '❌ 读到了默认值',
    )
    line(captured.interpolate === true, 'interpolate=true（{{model}} 可插值）', String(captured.interpolate))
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
  line(normalized.config.style === 'fish', '归一化后 style=fish', normalized.config.style)
  line(normalized.config.meta.enabled === true, '归一化后 meta.enabled=true', String(normalized.config.meta.enabled))

  // ── 6. 负控：不拆访问器就会出错（证明这条判据真的在防这个坑）──
  const rawAccessorStyle = validated.style
  line(typeof rawAccessorStyle === 'object', '负控前提：直接读 style 得到的是对象', JSON.stringify(rawAccessorStyle))
  line(
    typeof rawAccessorStyle !== 'string',
    '负控：不拆访问器时 style 不是字符串（原 bug 成因）',
    `typeof=${typeof rawAccessorStyle}`,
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
