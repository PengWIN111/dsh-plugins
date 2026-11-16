/**
 * 语法闸判据（node:test）。全部脱离宿主跑：桩 ctx 真调 apply()，断言可观测量。
 *
 * 负控纪律（skill §2.9-4）：每条断言都要在「实现退化」时能红。
 *   · 敌意 Proxy 用例 —— 去掉 try/catch 就抛，用例立刻红。
 *   · 「只回话不改文件」用例 —— 去掉 broken 跨回合保留，这条立刻红。
 *   · 顶层 return 用例 —— 换回 vm.Script 方案立刻误报，这条红。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import {
  checkCjs,
  extensionOf,
  isCandidate,
  locate,
  moduleKindOf,
  renderFeedback,
  summarize,
} from '../lib/gate.js'
import { apply, name } from '../lib/index.js'

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'syntax-gate-test-'))
const write = (dir, name, body) => { const file = path.join(dir, name); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, body, 'utf8'); return file }

/** 最小桩 ctx：effect 立即执行并收集 dispose；on 记录监听器；get 暴露给定服务。 */
function createCtx(services = {}) {
  const listeners = new Map()
  const disposers = []
  const ctx = {
    logger: { warn() {} },
    on(event, handler) { const list = listeners.get(event) ?? []; list.push(handler); listeners.set(event, list); return () => {} },
    get(key) { return services[key] },
    effect(fn) { const dispose = fn(); if (typeof dispose === 'function') disposers.push(dispose); return () => {} },
  }
  return { ctx, listeners, disposers, emit: (event, ...args) => Promise.all((listeners.get(event) ?? []).map((fn) => fn(...args))) }
}

/** 敌意 ctx：任何属性读都抛（skill §2.7 的验收用例）。 */
function hostileCtx() {
  return new Proxy({}, {
    get() { throw new Error('hostile ctx: property read denied') },
    has() { throw new Error('hostile ctx: has denied') },
    ownKeys() { throw new Error('hostile ctx: ownKeys denied') },
  })
}

/** 读诊断日志里某会话某类事件的条数 —— 看不见的状态只能通过它验。 */
function diagCount(sessionId, event) {
  const file = path.join(os.tmpdir(), 'h-dsh-syntax-gate', 'gate.jsonl')
  let text = ''
  try { text = fs.readFileSync(file, 'utf8') } catch { return 0 }
  return text.split('\n')
    .filter((line) => line !== '')
    .map((line) => { try { return JSON.parse(line) } catch { return null } })
    .filter((entry) => entry !== null && entry.session === sessionId && entry.event === event).length
}

/**
 * 诊断日志是**追加**的，同一 sessionId 跨多次运行会累积（实测:同号跑到第 8 遍数是 14）。
 * 用带随机后缀的会话名，判据才是「本次运行」的数。
 */
function uniqueSession(prefix) {
  return `${prefix}-${process.pid}-${Math.random().toString(36).slice(2, 8)}`
}

// ── 纯函数层 ────────────────────────────────────────────────────────────────
test('extensionOf / isCandidate：扩展名与排除段', () => {
  assert.equal(extensionOf('a/b/c.CJS'), '.cjs')
  assert.equal(extensionOf('a/b/noext'), '')
  assert.equal(isCandidate('/w/x.cjs'), true)
  assert.equal(isCandidate('/w/x.mjs'), true)
  assert.equal(isCandidate('/w/x.ts'), false)
  assert.equal(isCandidate('/w/node_modules/p/index.js'), false)
  assert.equal(isCandidate('/w/.git/hooks/pre-commit.js'), false)
  assert.equal(isCandidate(''), false)
  assert.equal(isCandidate(undefined), false)
})

test('moduleKindOf：.cjs 恒 CJS，.mjs 恒 ESM，.js 看 package type', () => {
  assert.equal(moduleKindOf('a.cjs', 'module'), 'cjs')
  assert.equal(moduleKindOf('a.mjs', undefined), 'esm')
  assert.equal(moduleKindOf('a.js', 'module'), 'esm')
  assert.equal(moduleKindOf('a.js', 'commonjs'), 'cjs')
  assert.equal(moduleKindOf('a.js', undefined), 'cjs')
})

test('checkCjs：好源码通过，坏源码报行号', () => {
  assert.equal(checkCjs('const a = 1\n', 'good.cjs').ok, true)
  const bad = checkCjs('const a = 1\nconst b = 2\nconst c = ;\n', 'bad.cjs')
  assert.equal(bad.ok, false)
  assert.equal(bad.error.name, 'SyntaxError')
  assert.equal(bad.error.line, 3, '行号必须指向真错行，否则回灌文本会误导模型')
  assert.match(locate(bad.error), /bad\.cjs:3/)
})

test('checkCjs：顶层 return 是合法的（vm.Script 会误报，这里不许）', () => {
  const result = checkCjs('if (process.env.X) { }\nreturn;\n', 'topreturn.cjs')
  assert.equal(result.ok, true, 'node --check 放行顶层 return，判据必须与它同判')
})

test('renderFeedback：带定位、带明确指令、限制条数', () => {
  const failures = [
    { filename: 'C:/w/a.cjs', name: 'SyntaxError', error: { line: 3, column: 11, message: 'Unexpected token' } },
    { filename: 'C:/w/b.mjs', name: 'SyntaxError', error: { line: 1, column: 5, message: 'Unexpected token ;' } },
  ]
  const text = renderFeedback(failures, { checked: 5 })
  assert.match(text, /5 个脚本里有 2 个/)
  assert.match(text, /a\.cjs:3:11/)
  assert.match(text, /b\.mjs:1:5/)
  assert.equal(summarize(failures).length, 2)
})

// ── 接线层 ──────────────────────────────────────────────────────────────────
test('apply 在敌意 ctx 上不抛（skill §2.7 红线）', () => {
  assert.doesNotThrow(() => apply(hostileCtx(), {}))
})

test('apply 在空 ctx / 无服务时也不抛，且三条 seam 都挂上', () => {
  const { ctx, listeners } = createCtx()
  assert.doesNotThrow(() => apply(ctx, {}))
  for (const seam of ['fs/write-intent', 'fs/edit-intent', 'fs/delete-intent', 'agent/turn-stopping']) {
    assert.ok((listeners.get(seam) ?? []).length > 0, `${seam} 必须挂上`)
  }
})

test('fs 意图旁听不改变 waterfall 的决定（必须调用 next 并原样返回）', async () => {
  const dir = tmp()
  const file = write(dir, 'a.cjs', 'const a = 1\n')
  const { ctx, listeners } = createCtx({ fs: { processPath: (target) => target.targetKey } })
  apply(ctx, {})
  const handler = listeners.get('fs/write-intent')[0]
  const sentinel = { kind: 'createIfAbsent' }
  const result = await handler({ targetKey: file }, undefined, () => sentinel)
  assert.equal(result, sentinel, '旁听者绝不能吞掉宿主策略的返回值')
})

test('回合收尾：语法坏的脚本会被回灌，且只回灌一次', async () => {
  const dir = tmp()
  const bad = write(dir, 'bad.cjs', 'const = 1\n')
  const good = write(dir, 'good.cjs', 'const a = 1\n')
  const steered = []
  const agent = { session: { id: 's1' }, steer: (message) => steered.push(message) }
  const { ctx, listeners } = createCtx({ fs: { processPath: (target) => target.targetKey } })
  apply(ctx, {})
  const intent = listeners.get('fs/write-intent')[0]
  await intent({ targetKey: bad }, { agent }, () => undefined)
  await intent({ targetKey: good }, { agent }, () => undefined)
  await listeners.get('agent/turn-stopping')[0]({ agent, turn: 1, signal: { aborted: false } })
  assert.equal(steered.length, 1, '坏文件必须触发回灌')
  assert.match(steered[0].content[0].text, /bad\.cjs/)
  assert.doesNotMatch(steered[0].content[0].text, /good\.cjs/)
  assert.equal(steered[0].source.kind, name)
})

test('没有改过脚本的回合零成本退出（不碰文件系统、不回灌）', async () => {
  const steered = []
  const agent = { session: { id: 's2' }, steer: (message) => steered.push(message) }
  const { ctx, listeners } = createCtx()
  apply(ctx, {})
  await listeners.get('agent/turn-stopping')[0]({ agent, turn: 1, signal: { aborted: false } })
  assert.equal(steered.length, 0)
})

test('「只回话不改文件」绕不过去：上一轮判红的文件下一轮继续盯', async () => {
  const dir = tmp()
  const bad = write(dir, 'bad.cjs', 'const = 1\n')
  const steered = []
  const agent = { session: { id: 's3' }, steer: (message) => steered.push(message) }
  const { ctx, listeners } = createCtx({ fs: { processPath: (target) => target.targetKey } })
  apply(ctx, {})
  await listeners.get('fs/write-intent')[0]({ targetKey: bad }, { agent }, () => undefined)
  await listeners.get('agent/turn-stopping')[0]({ agent, turn: 1, signal: { aborted: false } })
  assert.equal(steered.length, 1)
  // 第二轮：模型什么都没改，只回了句话
  await listeners.get('agent/turn-stopping')[0]({ agent, turn: 2, signal: { aborted: false } })
  assert.equal(steered.length, 2, '没修好的文件必须继续盯，否则「只说话」就能绕过闸门')
})

test('修好之后销账：不再回灌', async () => {
  const dir = tmp()
  const file = write(dir, 'x.cjs', 'const = 1\n')
  const steered = []
  const agent = { session: { id: 's4' }, steer: (message) => steered.push(message) }
  const { ctx, listeners } = createCtx({ fs: { processPath: (target) => target.targetKey } })
  apply(ctx, {})
  await listeners.get('fs/write-intent')[0]({ targetKey: file }, { agent }, () => undefined)
  await listeners.get('agent/turn-stopping')[0]({ agent, turn: 1, signal: { aborted: false } })
  assert.equal(steered.length, 1)
  fs.writeFileSync(file, 'const x = 1\n', 'utf8')
  await listeners.get('fs/edit-intent')[0]({ targetKey: file }, { agent }, () => undefined)
  await listeners.get('agent/turn-stopping')[0]({ agent, turn: 2, signal: { aborted: false } })
  assert.equal(steered.length, 1, '修好后不许再回灌')
})

test('maxSteersPerTurn 上限在整个会话内生效（不是每轮重置）', async () => {
  const dir = tmp()
  const bad = write(dir, 'bad.cjs', 'const = 1\n')
  const steered = []
  const agent = { session: { id: 's5' }, steer: (message) => steered.push(message) }
  const { ctx, listeners } = createCtx({ fs: { processPath: (target) => target.targetKey } })
  apply(ctx, { maxSteersPerTurn: 2 })
  await listeners.get('fs/write-intent')[0]({ targetKey: bad }, { agent }, () => undefined)
  for (const turn of [1, 2, 3, 4]) await listeners.get('agent/turn-stopping')[0]({ agent, turn, signal: { aborted: false } })
  assert.equal(steered.length, 2, '上限是 2 就只能是 2，否则会和模型顶成死循环')
})

test('配额用尽后不再每轮白查（熔断必须在扫文件之前）', async () => {
  const dir = tmp()
  const bad = write(dir, 'bad.cjs', 'const = 1\n')
  const steered = []
  const session = uniqueSession('ceiling')
  const agent = { session: { id: session }, steer: (message) => steered.push(message) }
  const { ctx, listeners } = createCtx({ fs: { processPath: (target) => target.targetKey } })
  apply(ctx, { maxSteersPerTurn: 1 })
  await listeners.get('fs/write-intent')[0]({ targetKey: bad }, { agent }, () => undefined)
  const stop = listeners.get('agent/turn-stopping')[0]
  for (const turn of [1, 2, 3, 4]) await stop({ agent, turn, signal: { aborted: false } })
  assert.equal(steered.length, 1, '配额 1 只回灌 1 次')
  // 配额用尽后闸门已放弃回灌，就不该继续每轮读盘检查（成本常在、日志还假装在工作）
  assert.equal(diagCount(session, 'fail'), 1, '配额用尽后仍在查文件 ⇒ 每轮白花时间')
  assert.equal(diagCount(session, 'ceiling'), 1, '收摊必须留一条可观测记录')
})

test('maxFilesPerTurn 截断不许静默丢：必须点名，且下一轮真的补查', async () => {
  const dir = tmp()
  const bad = []
  for (let index = 0; index < 5; index += 1) bad.push(write(dir, `b${index}.cjs`, 'const = 1\n'))
  const steered = []
  const agent = { session: { id: 's5c' }, steer: (message) => steered.push(message) }
  const { ctx, listeners } = createCtx({ fs: { processPath: (target) => target.targetKey } })
  apply(ctx, { maxFilesPerTurn: 3, maxSteersPerTurn: 9 })
  const intent = listeners.get('fs/write-intent')[0]
  for (const file of bad) await intent({ targetKey: file }, { agent }, () => undefined)
  const stop = listeners.get('agent/turn-stopping')[0]
  await stop({ agent, turn: 1, signal: { aborted: false } })
  assert.match(steered[0].content[0].text, /另有\s*2\s*个/, '被截断的文件必须点名，否则闸门谎报检查范围')
  await stop({ agent, turn: 2, signal: { aborted: false } })
  assert.match(steered[1].content[0].text, /b3\.cjs|b4\.cjs/, '顺延的文件下一轮必须真的进入检查，否则等于丢弃')
})

test('mode=report 只记日志不回灌', async () => {
  const dir = tmp()
  const bad = write(dir, 'bad.cjs', 'const = 1\n')
  const steered = []
  const agent = { session: { id: 's6' }, steer: (message) => steered.push(message) }
  const { ctx, listeners } = createCtx({ fs: { processPath: (target) => target.targetKey } })
  apply(ctx, { mode: 'report' })
  await listeners.get('fs/write-intent')[0]({ targetKey: bad }, { agent }, () => undefined)
  await listeners.get('agent/turn-stopping')[0]({ agent, turn: 1, signal: { aborted: false } })
  assert.equal(steered.length, 0)
})

test('enabled=false 时完全不出手', async () => {
  const dir = tmp()
  const bad = write(dir, 'bad.cjs', 'const = 1\n')
  const steered = []
  const agent = { session: { id: 's7' }, steer: (message) => steered.push(message) }
  const { ctx, listeners } = createCtx({ fs: { processPath: (target) => target.targetKey } })
  apply(ctx, { enabled: false })
  await listeners.get('fs/write-intent')[0]({ targetKey: bad }, { agent }, () => undefined)
  await listeners.get('agent/turn-stopping')[0]({ agent, turn: 1, signal: { aborted: false } })
  assert.equal(steered.length, 0)
})

test('steer 抛错不会把回合收尾拖死', async () => {
  const dir = tmp()
  const bad = write(dir, 'bad.cjs', 'const = 1\n')
  const agent = { session: { id: 's8' }, steer() { throw new Error('inbox closed') } }
  const { ctx, listeners } = createCtx({ fs: { processPath: (target) => target.targetKey } })
  apply(ctx, {})
  await listeners.get('fs/write-intent')[0]({ targetKey: bad }, { agent }, () => undefined)
  await assert.doesNotReject(() => listeners.get('agent/turn-stopping')[0]({ agent, turn: 1, signal: { aborted: false } }))
})

test('ESM 文件走 node --check 且能抓出语法错', async () => {
  const dir = tmp()
  write(dir, 'package.json', JSON.stringify({ type: 'module' }))
  const bad = write(dir, 'bad.js', 'export const a = ;\n')
  const good = write(dir, 'good.js', 'export const a = 1\n')
  const steered = []
  const agent = { session: { id: 's9' }, steer: (message) => steered.push(message) }
  const { ctx, listeners } = createCtx({ fs: { processPath: (target) => target.targetKey } })
  apply(ctx, {})
  await listeners.get('fs/write-intent')[0]({ targetKey: bad }, { agent }, () => undefined)
  await listeners.get('fs/write-intent')[0]({ targetKey: good }, { agent }, () => undefined)
  await listeners.get('agent/turn-stopping')[0]({ agent, turn: 1, signal: { aborted: false } })
  assert.equal(steered.length, 1)
  assert.match(steered[0].content[0].text, /bad\.js/)
  assert.doesNotMatch(steered[0].content[0].text, /good\.js/)
})