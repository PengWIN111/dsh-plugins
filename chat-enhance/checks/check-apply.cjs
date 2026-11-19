'use strict'
/**
 * 判据 2 —— 接线：桩 ctx 真调 apply，断言「注册了什么 / 降级到什么 / 永不抛」
 *
 * 覆盖 6 类：正常注册 · 服务缺席 · ctx 敌意 Proxy · ctx=null · 元信息被关 · 身份行被开
 * 用法：.\工具\node24.cmd 项目\dsh-plugins\chat-enhance\checks\check-apply.cjs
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

/** 桩 systemPrompt：记录注册请求，返回一个 disposer。 */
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

/** 桩 ctx：effect 立即执行 install 并返回 disposer。 */
function stubCtx(service, options = {}) {
  const effects = []
  const ctx = {
    get(name) {
      return name === 'systemPrompt' ? service : undefined
    },
    effect(factory, label) {
      effects.push(label)
      const disposer = factory()
      return disposer
    },
  }
  if (options.hideProperty) {
    // 模拟未 inject：属性读会抛，只有 ctx.get 可用
    return new Proxy(ctx, {
      get(target, key) {
        if (key === 'get' || key === 'effect') return target[key]
        throw new Error(`cannot get property "${String(key)}" without inject`)
      },
      has(target, key) {
        if (key === 'get' || key === 'effect') return true
        return false
      },
    })
  }
  return ctx
}

;(async () => {
  const { apply } = await import(pathToFileURL(path.join(PKG, 'index.js')).href)

  // ── 1. 正常路径：元信息注册一次，身份默认不注册 ──
  const normal = stubSystemPrompt()
  apply(stubCtx(normal.service), {})
  line(normal.calls.contexts.length === 1, '元信息 context 注册 1 次', `${normal.calls.contexts.length} 次`)
  line(normal.calls.sections.length === 0, '身份默认不注册', `${normal.calls.sections.length} 次`)

  const ctxEntry = normal.calls.contexts[0] ?? {}
  line(typeof ctxEntry.name === 'string' && ctxEntry.name.length > 0, 'context.name 非空', String(ctxEntry.name))
  line(ctxEntry.interpolate === false, 'context.interpolate = false', String(ctxEntry.interpolate))
  line(Number.isFinite(ctxEntry.order), 'context.order 有限数', String(ctxEntry.order))
  line(typeof ctxEntry.text === 'function', 'context.text 是 provider 函数', typeof ctxEntry.text)
  const produced = typeof ctxEntry.text === 'function' ? ctxEntry.text() : ''
  line(typeof produced === 'string' && produced.length > 0, 'provider 产出非空文本', `${produced.length} 字`)
  line(produced.split('\n')[1].split(',').length === 5, '产出第二行 = 五段', produced.split('\n')[1])

  // ── 2. 服务缺席：不抛、不注册、不报错 ──
  let threw = null
  try {
    apply(stubCtx(undefined), {})
  } catch (error) {
    threw = error
  }
  line(threw === null, '服务缺席不抛', threw ? String(threw.message) : 'ok')

  // ── 3. 敌意 Proxy ctx：任何属性读都抛，只有 get/effect 可用 ──
  threw = null
  try {
    const hostileService = stubSystemPrompt()
    apply(stubCtx(hostileService.service, { hideProperty: true }), {})
    line(hostileService.calls.contexts.length === 1, 'Proxy ctx 仍能注册', `${hostileService.calls.contexts.length} 次`)
  } catch (error) {
    threw = error
  }
  line(threw === null, '敌意 Proxy ctx 不抛', threw ? String(threw.message) : 'ok')

  // ── 4. ctx 完全为空 / null：必须空转返回，绝不抛 ──
  for (const [tag, value] of [
    ['ctx = null', null],
    ['ctx = undefined', undefined],
    ['ctx = {}', {}],
    ['ctx = 全抛 Proxy', new Proxy({}, { get() { throw new Error('boom') }, has() { throw new Error('boom') } })],
  ]) {
    let error = null
    try {
      apply(value, {})
    } catch (caught) {
      error = caught
    }
    line(error === null, `${tag} 不抛`, error ? String(error.message) : 'ok')
  }

  // ── 5. 元信息关 / 身份开：注册面按配置变换 ──
  const flipped = stubSystemPrompt()
  apply(stubCtx(flipped.service), {
    meta: { enabled: false },
    identity: { enabled: true, text: '测试身份行' },
  })
  line(flipped.calls.contexts.length === 0, 'meta.enabled=false → 无 context', `${flipped.calls.contexts.length} 次`)
  line(flipped.calls.sections.length === 1, 'identity.enabled=true → 1 个段', `${flipped.calls.sections.length} 次`)
  const sectionEntry = flipped.calls.sections[0] ?? {}
  line(sectionEntry.text === '测试身份行', 'identity 文本原样', String(sectionEntry.text))
  line(sectionEntry.interpolate === false, 'section.interpolate = false', String(sectionEntry.interpolate))

  // ── 6. 总开关关掉：两个注册面都不动 ──
  const off = stubSystemPrompt()
  apply(stubCtx(off.service), { enabled: false, identity: { enabled: true } })
  line(off.calls.contexts.length === 0 && off.calls.sections.length === 0, 'enabled=false → 全关', 'contexts=0 sections=0')

  // ── 7. 注册抛错时降级：apply 仍不抛 ──
  let degradeError = null
  try {
    apply(
      stubCtx({
        context() {
          throw new Error('registration refused')
        },
        section() {
          throw new Error('registration refused')
        },
      }),
      { identity: { enabled: true } },
    )
  } catch (caught) {
    degradeError = caught
  }
  line(degradeError === null, '注册抛错仍不冒泡', degradeError ? String(degradeError.message) : 'ok')

  // ── 8. provider 内部异常不得外泄（返回空串降级）──
  const fragile = stubSystemPrompt()
  apply(stubCtx(fragile.service), {})
  const provider = fragile.calls.contexts[0]?.text
  let providerError = null
  try {
    // 把 Intl 弄坏：临时替换 DateTimeFormat
    const original = Intl.DateTimeFormat
    Intl.DateTimeFormat = function () {
      throw new Error('Intl broken')
    }
    provider()
    Intl.DateTimeFormat = original
  } catch (caught) {
    providerError = caught
  }
  line(providerError === null, 'provider 内部异常被吞', providerError ? String(providerError.message) : 'ok')

  console.log(`\n[RESULT] ${bad === 0 ? '全过' : `${bad} 项失败`} · 退出码 ${bad === 0 ? 0 : 1}`)
  process.exitCode = bad === 0 ? 0 : 1
})().catch((error) => {
  console.error(`[FAIL] 判据自身崩了：${error && error.message}`)
  process.exitCode = 1
})
