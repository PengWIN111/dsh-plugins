/**
 * h-dsh-syntax-gate · 宿主半边
 *
 * 一句话：**在回合即将收尾时，把本轮改过的 .cjs/.js/.mjs 过一遍语法检查；不过就把错误
 * 回灌给模型，让它接着改。**
 *
 * ── 一 · 为什么用 agent/turn-stopping 而不是 Claude Code 的 Stop 钩子 ──────────────
 *   `@deepseek-ai/dsh-hooks-claude-code` 在本 profile 里**根本解析不到**（fail-open），
 *   条目挂着也加载不了 —— 2026-11-03 已经踩过，结论写在 `~\.dsh\cordis.patch.yml`。
 *   原生扩展点在：`dsh-agent-loop/lib/index.js:804` 的 `dispatch.serial("agent/turn-stopping")`。
 *
 * ── 二 · 它拦不住，但能让人接着干 ────────────────────────────────────────────
 *   `agent/turn-stopping` 是 **serial** 事件（没有 next()、没有否决位），所以它无法
 *   「拒绝收尾」。官方给的正路是 `agent.steer(message)`：把一条 user 消息塞进
 *   `inbox.next-step`，循环随后检查 `inbox.nextStep.length === 0`，非空 ⇒ **本轮不结束、
 *   再走一步**。`dsh-workspace-changes` 与 `dsh-plan-mode` 走的就是这一条。
 *   ⇒ 效果：模型没法在红灯下宣布完工，因为它的下一步已经被塞了一条「先修好」。
 *
 * ── 三 · 「本轮改了什么」从哪里来（不自造轮子）─────────────────────────────────
 *   挂 `fs/write-intent` / `fs/edit-intent` / `fs/delete-intent` 三个 waterfall 的
 *   **旁听**（调用 next() 后原样返回，从不替宿主做决定），拿 `FsTarget` 的进程路径。
 *   这覆盖**所有**改文件的工具（write / edit / str_replace_editor / 移动 / 补丁），
 *   不依赖具体工具名与其参数形状。与 `dsh-workspace-changes` 用的是同一批 seam。
 *
 * ── 四 · 三条硬纪律（本机实测，违反即静默失效）───────────────────────────────
 *  ① `apply` 永不抛（skill §2.7）：每条能力各自 try/catch，降级要可观测。
 *  ② cordis 的 ctx 是 Proxy（skill §2.2）：不裸读服务属性，一律走 readService/methodOf。
 *  ③ 子进程输出不能用 pipe（本机受限令牌必 EPERM）：stdio 指向临时文件 fd。
 *
 * ── 五 · 已知边界（不假装挡住）───────────────────────────────────────────────
 *   · 只管**语法**，不管语义、类型、测试是否通过（那是 `收尾.cjs --check` 的事）。
 *   · 只管经 `ctx.fs` 落的写；直接用 node:fs 写的插件副作用不在其中。
 *   · 有轮次上限（默认每轮最多回灌 2 次），防止与模型互相顶成死循环。
 */

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'

import {
  DEFAULT_EXTENSIONS,
  DEFAULT_EXCLUDED_SEGMENTS,
  checkCjs,
  isCandidate,
  moduleKindOf,
  renderFeedback,
  summarize,
} from './gate.js'

/** Loader 身份。必须与 package.json 的 name 一致，否则 patch 的 name 校验会把它 warn 掉。 */
export const name = 'h-dsh-syntax-gate'

const PLUGIN_ID = 'h-dsh-syntax-gate'
const MAX_FILE_BYTES = 2 * 1024 * 1024
const SPAWN_TIMEOUT_MS = 8000
const PACKAGE_TYPE_TTL_MS = 10000

/** 配置默认值。patch 里的 config 是**整段替换**，所以这里列全，缺键就落回这些值。 */
const DEFAULTS = Object.freeze({
  enabled: true,
  mode: 'enforce',            // 'enforce' = 红灯回灌；'report' = 只记日志不打扰
  maxSteersPerTurn: 2,
  maxFilesPerTurn: 40,
  extensions: DEFAULT_EXTENSIONS,
  excludedSegments: DEFAULT_EXCLUDED_SEGMENTS,
  debug: false,
})

// ── Proxy 安全的三件套（skill §2.2：裸读会踩 get 陷阱）──────────────────────────
function declaresProperty(ctx, key) {
  try { return ctx !== null && typeof ctx === 'object' && key in ctx } catch { return false }
}
function methodOf(ctx, key) {
  if (!declaresProperty(ctx, key)) return undefined
  try { const value = ctx[key]; return typeof value === 'function' ? value : undefined } catch { return undefined }
}
function readService(ctx, key) {
  const get = methodOf(ctx, 'get')
  if (get !== undefined) { try { const value = get.call(ctx, key); if (value != null) return value } catch (error) { /* 非 cordis ctx */ } }
  if (!declaresProperty(ctx, key)) return undefined
  try { const value = ctx[key]; return value == null ? undefined : value } catch { return undefined }
}

/** 诊断落点：%TEMP%\h-dsh-syntax-gate\gate.jsonl（宿主 console.warn 不落盘，见 skill §2.6）。 */
function diagFile() {
  try { return path.join(os.tmpdir(), PLUGIN_ID, 'gate.jsonl') } catch (error) { return '' }
}

/** 追加一行 JSON；**永不抛**。写不了就不写，绝不影响回合收尾。 */
function diag(entry) {
  try {
    const file = diagFile()
    if (file === '') return
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.appendFileSync(file, JSON.stringify({ at: new Date().toISOString(), pid: process.pid, ...entry }) + '\n', 'utf8')
  } catch (error) { /* 日志失败不影响业务 */ }
}

/** 规范化配置：未知键忽略，类型不对落回默认。 */
function normalizeConfig(raw) {
  const input = raw !== null && typeof raw === 'object' ? raw : {}
  const config = { ...DEFAULTS }
  if (typeof input.enabled === 'boolean') config.enabled = input.enabled
  if (input.mode === 'report' || input.mode === 'enforce') config.mode = input.mode
  if (Number.isInteger(input.maxSteersPerTurn) && input.maxSteersPerTurn >= 0) config.maxSteersPerTurn = input.maxSteersPerTurn
  if (Number.isInteger(input.maxFilesPerTurn) && input.maxFilesPerTurn > 0) config.maxFilesPerTurn = input.maxFilesPerTurn
  if (Array.isArray(input.extensions) && input.extensions.length > 0) {
    config.extensions = input.extensions.filter((item) => typeof item === 'string' && item.startsWith('.')).map((item) => item.toLowerCase())
  }
  if (Array.isArray(input.excludedSegments)) {
    config.excludedSegments = input.excludedSegments.filter((item) => typeof item === 'string' && item !== '')
  }
  if (typeof input.debug === 'boolean') config.debug = input.debug
  return config
}

/**
 * 最近一个 package.json 的 `type`（决定 .js 是 CJS 还是 ESM）。
 * 目录→type 的缓存带 10 秒 TTL：改了 package.json 不该被旧缓存骗一整个会话。
 */
function createPackageTypeResolver() {
  const cache = new Map()
  return function packageTypeOf(file) {
    let dir = path.dirname(file)
    const visited = []
    for (let depth = 0; depth < 40; depth += 1) {
      const cached = cache.get(dir)
      if (cached !== undefined && Date.now() - cached.at < PACKAGE_TYPE_TTL_MS) {
        for (const item of visited) cache.set(item, { at: Date.now(), type: cached.type })
        return cached.type
      }
      visited.push(dir)
      const candidate = path.join(dir, 'package.json')
      let type
      try {
        const parsed = JSON.parse(fs.readFileSync(candidate, 'utf8'))
        type = typeof parsed?.type === 'string' ? parsed.type : undefined
      } catch (error) {
        type = undefined            // 没有或读不懂：继承上一层
      }
      if (type !== undefined) {
        for (const item of visited) cache.set(item, { at: Date.now(), type })
        return type
      }
      const parent = path.dirname(dir)
      if (parent === dir) break
      dir = parent
    }
    for (const item of visited) cache.set(item, { at: Date.now(), type: undefined })
    return undefined
  }
}

/** 用 `node --check` 复核 ESM（宿主没开 --experimental-vm-modules，SourceTextModule 不可用）。 */
function checkEsmBySpawn(file) {
  return new Promise((resolve) => {
    let fdOut = -1
    let fdErr = -1
    let outPath = ''
    let errPath = ''
    const scratch = path.join(os.tmpdir(), PLUGIN_ID)
    const tag = `${process.pid}-${randomUUID()}`
    try {
      fs.mkdirSync(scratch, { recursive: true })
      outPath = path.join(scratch, `out-${tag}.txt`)
      errPath = path.join(scratch, `err-${tag}.txt`)
      fdOut = fs.openSync(outPath, 'w')
      fdErr = fs.openSync(errPath, 'w')
    } catch (error) {
      return resolve({ ok: false, error: { name: 'IoError', message: String((error && error.message) || error), line: 0, column: 0, filename: file } })
    }
    const cleanup = () => {
      try { fs.closeSync(fdOut) } catch (error) { /* ignore */ }
      try { fs.closeSync(fdErr) } catch (error) { /* ignore */ }
      try { fs.rmSync(outPath, { force: true }) } catch (error) { /* ignore */ }
      try { fs.rmSync(errPath, { force: true }) } catch (error) { /* ignore */ }
    }
    const finish = (ok, error) => { cleanup(); resolve({ ok, error }) }
    let child
    try {
      child = spawn(process.execPath, ['--check', file], {
        stdio: ['ignore', fdOut, fdErr],
        windowsHide: true,
        env: Object.assign({}, process.env, { ELECTRON_RUN_AS_NODE: '1' }),
      })
    } catch (error) {
      return finish(false, { name: 'SpawnError', message: String((error && error.message) || error), line: 0, column: 0, filename: file })
    }
    const timer = setTimeout(() => { try { child.kill() } catch (error) { /* ignore */ } finish(false, { name: 'Timeout', message: `node --check 超时（>${SPAWN_TIMEOUT_MS}ms）`, line: 0, column: 0, filename: file }) }, SPAWN_TIMEOUT_MS)
    child.on('error', (error) => { clearTimeout(timer); finish(false, { name: 'SpawnError', message: String((error && error.message) || error), line: 0, column: 0, filename: file }) })
    child.on('close', (code) => {
      clearTimeout(timer)
      if (code === 0) return finish(true)
      let text = ''
      try { text = fs.readFileSync(errPath, 'utf8') } catch (error) { /* ignore */ }
      const lines = text.split(/\r?\n/)
      let line = 0
      let column = 0
      const head = /:(\d+)\s*$/.exec((lines[0] ?? '').trim())
      if (head !== null) line = Number(head[1])
      for (let index = 1; index < Math.min(lines.length, 6); index += 1) {
        const caret = lines[index].indexOf('^')
        if (caret >= 0) { column = caret + 1; break }
      }
      const message = (lines.find((item) => /^\w*Error:/.test(item.trim())) ?? '').trim().slice(0, 300) || `node --check 退出码 ${String(code)}`
      finish(false, { name: 'SyntaxError', message, line, column, filename: file })
    })
  })
}

export function apply(ctx, rawConfig) {
  const config = normalizeConfig(rawConfig)
  const packageTypeOf = createPackageTypeResolver()
  const warn = (message) => {
    try {
      if (typeof ctx?.logger?.warn === 'function') ctx.logger.warn(`[${PLUGIN_ID}] ${message}`)
      else console.warn(`[${PLUGIN_ID}] ${message}`)
    } catch (error) { /* 日志失败不影响插件 */ }
  }

  // sessionId -> Map<绝对路径, 首次出现时间>：**本回合**新改动过的脚本
  const pending = new Map()
  // sessionId -> Set<绝对路径>：**上次判红、还没修好**的脚本（跨回合保留，直到它真的通过）
  const broken = new Map()
  // sessionId -> 本会话**连续**回灌次数。⚠ 不按 turn 记：按轮记等于每轮重新发配额，
  // 模型可以无限轮各领 2 次，上限形同不存在（判据 test「上限生效」抓到的就是这个洞）。
  // 文件全部修好时清零。
  const steers = new Map()

  const note = (sessionId, file) => {
    let bucket = pending.get(sessionId)
    if (bucket === undefined) { bucket = new Map(); pending.set(sessionId, bucket) }
    if (!bucket.has(file)) bucket.set(file, Date.now())
  }

  /** 从一个 FsTarget 取出可读写的进程路径；拿不到就返回 undefined（宁漏不误）。 */
  const pathOf = (target) => {
    if (target === null || typeof target !== 'object') return undefined
    try {
      const fsService = readService(ctx, 'fs')
      const resolve = fsService !== undefined && typeof fsService.processPath === 'function' ? fsService : undefined
      if (resolve !== undefined) {
        const resolved = resolve.processPath(target)
        if (typeof resolved === 'string' && resolved !== '') return resolved
      }
    } catch (error) { /* 服务缺失或形状变了 → 走兜底 */ }
    try {
      const key = target.targetKey
      if (typeof key === 'string' && key !== '') return key
    } catch (error) { /* ignore */ }
    return undefined
  }

  /** 旁听一次修改意图；**从不**改变 waterfall 的决定。 */
  const observe = (target, actor) => {
    try {
      if (!config.enabled) return
      const session = actor?.agent?.session
      const sessionId = typeof session?.id === 'string' ? session.id : undefined
      if (sessionId === undefined) return
      const file = pathOf(target)
      if (file === undefined) return
      if (!isCandidate(file, config)) return
      note(sessionId, path.resolve(file))
    } catch (error) { /* 旁听失败绝不影响写入 */ }
  }

  // ── 能力一：记录本轮改过哪些脚本 ──────────────────────────────────────────
  try {
    ctx.effect(() => {
      const offWrite = ctx.on('fs/write-intent', async (target, actor, next) => { observe(target, actor); return next() })
      const offEdit = ctx.on('fs/edit-intent', async (target, actor, next) => { observe(target, actor); return next() })
      const offDelete = ctx.on('fs/delete-intent', async (target, actor, next) => { observe(target, actor); return next() })
      diag({ event: 'wire', seam: 'fs/*-intent', ok: true })
      return () => {
        for (const off of [offWrite, offEdit, offDelete]) { try { if (typeof off === 'function') off() } catch (error) { /* ignore */ } }
      }
    }, 'syntax-gate: observe fs intents')
  } catch (error) {
    warn(`fs 意图旁听挂不上（闸门将看不到文件改动）：${error && error.message ? error.message : String(error)}`)
    diag({ event: 'wire', seam: 'fs/*-intent', ok: false, message: String((error && error.message) || error) })
  }

  // ── 能力二：新的回合开始 ⇒ 清掉上一轮残留的待查清单 ────────────────────────
  try {
    ctx.effect(() => {
      const off = ctx.on('session/event', (session, event) => {
        try {
          if (event?.type !== 'turn/start') return
          const sessionId = session?.id
          if (typeof sessionId === 'string') pending.delete(sessionId)
          // ⚠ broken **不在这里清**：上一轮判红、模型只回了句话没改文件的，
          //   下一轮必须继续盯着它，否则「只说话不改代码」就能绕过闸门。
        } catch (error) { /* ignore */ }
      })
      return () => { try { if (typeof off === 'function') off() } catch (error) { /* ignore */ } }
    }, 'syntax-gate: reset per turn')
  } catch (error) {
    warn(`回合重置监听挂不上：${error && error.message ? error.message : String(error)}`)
  }

  // 会话被销毁 ⇒ 释放它名下的所有状态，长会话/多会话下不长胖。
  try {
    ctx.effect(() => {
      const off = ctx.on('session/disposed', (session) => {
        try {
          const sessionId = session?.id
          if (typeof sessionId !== 'string') return
          pending.delete(sessionId)
          broken.delete(sessionId)
          steers.delete(sessionId)
        } catch (error) { /* ignore */ }
      })
      return () => { try { if (typeof off === 'function') off() } catch (error) { /* ignore */ } }
    }, 'syntax-gate: release session state')
  } catch (error) {
    warn(`会话释放监听挂不上（长会话可能缓慢增长）：${error && error.message ? error.message : String(error)}`)
  }

  /** 检查一个文件；返回 undefined 表示通过。 */
  async function checkOne(file) {
    let stat
    try { stat = fs.statSync(file) } catch (error) { return undefined }        // 已被删掉：不查
    if (!stat.isFile() || stat.size > MAX_FILE_BYTES) return undefined
    let source
    try { source = fs.readFileSync(file, 'utf8') } catch (error) { return undefined }
    const kind = moduleKindOf(file, packageTypeOf(file))
    const result = kind === 'cjs' ? checkCjs(source, file) : await checkEsmBySpawn(file)
    if (result.ok) return undefined
    return { filename: file, name: result.error?.name ?? 'SyntaxError', error: result.error }
  }

  // ── 能力三：回合收尾时过闸 ────────────────────────────────────────────────
  try {
    ctx.effect(() => {
      const off = ctx.on('agent/turn-stopping', async (payload) => {
        const started = Date.now()
        try {
          if (!config.enabled) return
          const agent = payload?.agent
          const turn = Number(payload?.turn ?? 0)
          const sessionId = agent?.session?.id
          if (typeof sessionId !== 'string' || sessionId === '') return
          const bucket = pending.get(sessionId)
          const stillBroken = broken.get(sessionId)
          const nothingToDo = (bucket === undefined || bucket.size === 0) && (stillBroken === undefined || stillBroken.size === 0)
          if (nothingToDo) return                                    // 没改过脚本也没有欠账 ⇒ 零成本退出

          // ── 熔断必须发生在**扫文件之前**（判据「配额用尽后不再每轮白查」）──────────
          //   配额用尽后闸门已经不回灌了，还继续每轮读盘检查 = 纯白花时间、且日志里
          //   每轮都有一条 fail，让人误以为闸门还在工作。此处一次性收摊。
          const used = steers.get(sessionId) ?? 0
          if (config.mode === 'enforce' && used >= config.maxSteersPerTurn) {
            warn(`语法闸已达本会话上限（${used}），停止检查与回灌：${[(bucket ? [...bucket.keys()] : []), (stillBroken ? [...stillBroken] : [])].flat().join(', ')}`)
            diag({ event: 'ceiling', session: sessionId, turn, steers: used })
            pending.delete(sessionId)
            broken.delete(sessionId)
            return
          }

          pending.delete(sessionId)                                  // 每批只查一次，新改动由后续 intent 重新记入

          // 候选 = 本回合新改的 ∪ 上次判红还没修的。后者是「模型只回话不改文件」的护栏。
          const candidates = new Set([...(bucket?.keys() ?? []), ...(stillBroken ?? [])])
          const all = [...candidates]
          const files = all.slice(0, config.maxFilesPerTurn)
          const deferred = all.slice(config.maxFilesPerTurn)
          const failures = []
          const passed = []
          for (const file of files) {
            const failure = await checkOne(file)
            if (failure !== undefined) failures.push(failure)
            else passed.push(file)
          }
          // 修好了就销账；仍红的重记（带上这次的错误，下一轮还能原样回灌）。
          if (stillBroken !== undefined) for (const file of passed) stillBroken.delete(file)
          if (failures.length > 0) {
            let nextBroken = broken.get(sessionId)
            if (nextBroken === undefined) { nextBroken = new Set(); broken.set(sessionId, nextBroken) }
            for (const failure of failures) nextBroken.add(failure.filename)
          } else {
            // 欠账清零 ⇒ 连续回灌计数也清零，下一批错误重新获得配额。
            if (stillBroken !== undefined && stillBroken.size === 0) broken.delete(sessionId)
            steers.delete(sessionId)
          }
          // ⚠ 被上限截掉的文件不许静默丢：放回待查清单，下一轮继续（判据「截断不许静默丢」）。
          //   否则「本轮改动的 N 个」是个谎，闸门等于放行了没查过的文件。
          if (deferred.length > 0) for (const file of deferred) note(sessionId, file)
          const cost = Date.now() - started
          if (failures.length === 0) {
            diag({ event: 'pass', session: sessionId, turn, files: files.length, deferred: deferred.length, ms: cost })
            if (config.debug) warn(`${files.length} 个脚本语法通过（${cost} ms）${deferred.length > 0 ? `，${deferred.length} 个顺延` : ''}`)
            return
          }

          const key = sessionId
          const text = renderFeedback(failures, { checked: files.length, unchecked: deferred.length })
          diag({ event: 'fail', session: sessionId, turn, files: files.length, deferred: deferred.length, failed: failures.length, mode: config.mode, steers: used, ms: cost, detail: summarize(failures) })

          if (config.mode === 'report') return                     // 只记录
          if (payload?.signal?.aborted === true) return

          agent.steer({
            id: randomUUID(),
            role: 'user',
            content: [{ type: 'text', text }],
            source: {
              kind: PLUGIN_ID,
              form: 'notice',
              summary: `语法闸：${failures.length} 个脚本未通过语法检查`,
            },
          })
          steers.set(key, used + 1)
          diag({ event: 'steer', session: sessionId, turn, steers: used + 1 })
        } catch (error) {
          // 闸门自己坏掉绝不许把回合收尾拖死。
          warn(`语法闸检查失败：${error && error.message ? error.message : String(error)}`)
          diag({ event: 'error', message: String((error && error.message) || error) })
        } finally { /* 状态按 sessionId 归集，会话销毁时由 session/disposed 清理 */ }
      })
      diag({ event: 'wire', seam: 'agent/turn-stopping', ok: true, mode: config.mode, enabled: config.enabled })
      return () => { try { if (typeof off === 'function') off() } catch (error) { /* ignore */ } }
    }, 'syntax-gate: turn-stopping gate')
  } catch (error) {
    warn(`回合闸挂不上（本插件将不起作用）：${error && error.message ? error.message : String(error)}`)
    diag({ event: 'wire', seam: 'agent/turn-stopping', ok: false, message: String((error && error.message) || error) })
  }
}