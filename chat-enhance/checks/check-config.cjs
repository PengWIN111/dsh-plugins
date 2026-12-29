'use strict'
/**
 * 判据 7 —— Config 契约：volatile 分布 + 可导出
 *
 * 为什么单独立一条（2026-11-19 实机事故）：
 *   我给 meta / identity 这两个**分组对象**加了 .volatile()，其子字段又各自 volatile，
 *   启动直接报：`$.meta.enabled volatile fields require a fixed object path
 *   without an enclosing volatile field`。插件因此没进设置面，插件页开关全废。
 *
 * 规则原文（schemastery/lib/index.cjs validateVolatileSchema）：
 *   if (schema.meta?.volatile && blocked) throw new ValidationError(...)
 *   blocked 会沿 dict 递归传递 ⇒ 外层 volatile 之内不许再出现 volatile。
 *
 * 本判据做负控 + 正控，保证这条规则真的被校验到，不是「碰巧没报错」。
 *
 * 用法：.\工具\node24.cmd 项目\dsh-plugins\chat-enhance\checks\check-config.cjs
 * 退出码：0 全过 · 1 有失败
 */

const path = require('node:path')
const fs = require('node:fs')
const { pathToFileURL } = require('node:url')

const PKG = path.join(__dirname, '..')
const PROFILE = process.env.DSH_PROFILE_DIR || path.join(process.env.USERPROFILE || '', '.dsh', 'profiles', 'desktop')

let bad = 0
const line = (ok, tag, detail) => {
  if (!ok) bad++
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${tag.padEnd(46)} ${detail}`)
}

const EXPECTED = 'volatile fields require a fixed object path without an enclosing volatile field'

// 叶子字段清单：与 index.js 的 Config 逐一对应，改 Config 必须同步这里
const EXPECTED_VOLATILE_LEAVES = [
  'enabled',
  'meta.enabled',
  'meta.location',
  'meta.platform',
  'meta.language',
  'meta.includeTime',
  'meta.instruction',
  'identity.enabled',
  'identity.text',
  // 人格档案库（2026-11-24 起）：数组**整体** volatile，元素内字段不标。
  'personas',
  'activeId',
]

;(async () => {
  // ── 1. schema 能被解析（Config 必须真导出）──
  let Config
  try {
    const mod = await import(pathToFileURL(path.join(PKG, 'index.js')).href)
    Config = mod.Config
  } catch (error) {
    line(false, 'index.js 可导入', String(error.message))
    process.exitCode = 1
    return
  }
  line(Config !== undefined, '导出 Config（settings.describe 才会列出本插件）', Config === undefined ? 'undefined' : typeof Config)

  // ── 2. 真实 Config 必须能解析且不抛 volatile 错误 ──
  if (Config !== undefined) {
    let error = null
    try {
      Config({})
      Config({ style: 'fish', style: 'custom' })
      Config({ meta: { location: '杭州', language: 'English' }, identity: { enabled: true } })
    } catch (caught) {
      error = caught
    }
    line(error === null, 'Config 解析不抛', error ? String(error.message).slice(0, 70) : 'ok')

    // ── 3. volatile 只落在叶子字段上 ──
    const json = Config.toJSON()
    const refs = json.refs || {}
    const volatilePaths = []
    const groupVolatile = []
    const walk = (id, prefix) => {
      const node = refs[String(id)]
      if (!node) return
      const isVolatile = node.meta && node.meta.volatile === true
      if (node.dict) {
        // 分组对象：自己绝不能带 volatile
        if (isVolatile) groupVolatile.push(prefix || '(root)')
        for (const [key, childId] of Object.entries(node.dict)) {
          walk(childId, prefix ? `${prefix}.${key}` : key)
        }
        return
      }
      if (isVolatile) volatilePaths.push(prefix)
    }
    walk(json.uid, '')

    line(groupVolatile.length === 0, '没有任何分组对象带 volatile', groupVolatile.length === 0 ? 'ok' : groupVolatile.join(', '))
    line(
      volatilePaths.length === EXPECTED_VOLATILE_LEAVES.length,
      `volatile 叶子数 = ${EXPECTED_VOLATILE_LEAVES.length}`,
      `${volatilePaths.length}`,
    )
    const missing = EXPECTED_VOLATILE_LEAVES.filter((p) => !volatilePaths.includes(p))
    const extra = volatilePaths.filter((p) => !EXPECTED_VOLATILE_LEAVES.includes(p))
    line(missing.length === 0, '叶子清单无遗漏', missing.length === 0 ? 'ok' : `缺 ${missing.join(', ')}`)
    line(extra.length === 0, '叶子清单无多余', extra.length === 0 ? 'ok' : `多 ${extra.join(', ')}`)
  }

  // ── 4. 负控：证明校验真的会跑（否则上面的绿都是假绿）──
  let Schema
  try {
    Schema = require(path.join(PROFILE, 'node_modules', '@deepseek-ai', 'schemastery'))
  } catch {
    Schema = undefined
  }
  if (Schema === undefined) {
    line(false, '能加载 schemastery 做负控', `找不到 ${PROFILE}\\node_modules\\@deepseek-ai\\schemastery`)
  } else {
    const broken = Schema.object({
      meta: Schema.object({ enabled: Schema.boolean().default(true).volatile() }).volatile(),
    })
    let brokenError = null
    try {
      broken({})
    } catch (error) {
      brokenError = error
    }
    line(brokenError !== null, '负控：外层 volatile 必抛（校验真在跑）', brokenError ? '抛了' : '没抛')
    if (brokenError) {
      line(String(brokenError.message).includes(EXPECTED), '负控：错误文案与宿主一致', 'ok')
      const p = (brokenError.options && brokenError.options.path) || []
      line(p.join('.') === 'meta.enabled', '负控：路径 = meta.enabled', JSON.stringify(p))
    }
  }

  // ── 5. 源码里不得再出现「分组对象 .volatile()」的写法 ──
  const source = fs.readFileSync(path.join(PKG, 'index.js'), 'utf8')
  // 匹配 `}).description(...).volatile()` 这种把 volatile 挂在分组对象上的写法
  const groupVolatilePattern = /\}\)\s*\.description\([^)]*\)\s*\.volatile\(\)/
  line(!groupVolatilePattern.test(source), '源码无「分组对象 + volatile」写法', groupVolatilePattern.test(source) ? '仍有' : 'ok')

  console.log(`\n[RESULT] ${bad === 0 ? '全过' : `${bad} 项失败`} · 退出码 ${bad === 0 ? 0 : 1}`)
  process.exitCode = bad === 0 ? 0 : 1
})().catch((error) => {
  console.error('[FAIL] 判据自身崩了：', error && error.message)
  process.exitCode = 1
})
