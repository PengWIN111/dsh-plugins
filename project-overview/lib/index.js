/**
 * h-dsh-project-overview · host 半边（扫描 + 3 条 exact 路由 + 写操作）
 *
 * 契约：同目录 `README.md` §2（API 字段名逐字对齐）与 `lib/parse.js`（唯一契约真源）。
 * 解析 / 组装 / 改行 / 排序 / 计数**一律调 parse.js**，本文件不另写一份。
 * 路由形态照官方插件的 webServer.register 写法（ctx.effect 内注册）。
 *
 * 三条硬纪律（本机实测，违反即静默失败）：
 *  ① 绝不 `process.cwd()` 推工作区 —— 桌面端 cwd ＝ profile 目录。根按
 *     config.workspaceRoot → workspaceRegistry.list()[].path → DSH_WORKSPACE / DSH_WORKSPACE_ROOT。
 *  ② 起 git 子进程时 stdout/stderr **必须**重定向到文件 fd（默认 pipe 在本机 EPERM），
 *     写法照 h-dsh-git-status 的 gitBuf()。
 *  ③ 写文件只改 `> 工作：` 行（删除时另加索引行）：写前读 → 校验 sha 令牌 → putWorkLine →
 *     原子写（tmp + rename）→ 复读比对；行尾由 parse.js 的 detectEol 保留。
 *
 * 本文件里的「实现假设」（契约没写死、此处取保守解，已在完成报告里列出）：
 *  · list 每页只读前 8 KB 找工作行；行数需要全文，故 ≤200 KB 的页会整读（超限页 lines = 0）。
 *  · sensitive 判定：`## 敏感信息声明` 段里勾了「[x] 本卡含敏感信息」（或写明「存在未落卡敏感内容」）
 *    ⇒ sensitive:true 且不返回 digest；>200 KB 的页同样按 sensitive 处理（不返回正文）。
 *  · 删卡后 `## 在役（N 张 …）` 的 N 按「表内实际卡片行数」回写（不是简单减一），并保留原行尾。
 *  · 只 import node: 内置，不 import @deepseek-ai/*，不导出 Config —— 便于 `node -e "import(...)"` 直接验证。
 */

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'

import {
  STATUSES,
  SCAN_LINES,
  sha16,
  detectEol,
  splitLines,
  stripReasonPrefix,
  parseWork,
  buildWorkLine,
  putWorkLine,
  composeReason,
  archiveFields,
  isPagePath,
  pageSource,
  pageTitle,
  digest,
  derived,
  sortPages,
  counts,
} from './parse.js'

export const name = 'h-dsh-project-overview'
export const inject = ['webServer']

// ───────────────────────────────── 常量 ─────────────────────────────────

const ROUTES = {
  list: '/api/project-overview/list',
  detail: '/api/project-overview/detail',
  action: '/api/project-overview/action',
}

/** 扫描面（与 parse.js 的 isPagePath 一致：两个顶层目录）。 */
const PAGE_DIRS = ['记忆库', '交接']
/** 索引文件（删卡时回写「在役 N 张」）。 */
const INDEX_DIR = '记忆库'
const INDEX_NAME = '索引.md'

const LIST_TTL_MS = 1000                 // 列表缓存 ≤1s（写操作后立刻失效）
const SCAN_PREFIX_BYTES = 8 * 1024       // list 只读前 8 KB 找工作行
const MAX_DETAIL_BYTES = 200 * 1024      // detail 返回正文的上限
const MAX_READ_BYTES = 4 * 1024 * 1024   // 只为算 sha 令牌的硬上限（超了直接拒绝）
const MAX_BODY_BYTES = 64 * 1024         // POST body 上限
const GIT_TIMEOUT_MS = 8000
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/
const ACTIONS = new Set(['archive', 'set-status', 'set-review', 'delete'])

// ───────────────────────────────── 通用工具（不依赖 ctx） ─────────────────────────────────

const errMsg = (err) => String((err && err.message) || err)

/** 带 HTTP 状态的错误：route() 捕获后按 err.httpStatus / err.body 回包。 */
function httpError(status, message, extra) {
  const err = new Error(message)
  err.httpStatus = status
  err.body = Object.assign({ error: message }, extra || {})
  return err
}

function sendJson(res, code, obj) {
  if (res.headersSent) {
    try { res.end() } catch (e) { /* ignore */ }
    return
  }
  res.writeHead(code, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  })
  res.end(JSON.stringify(obj))
}

/** 跨站守卫：浏览器对同源 POST 也会带 Origin，故只认回环主机名；无 Origin（curl/同源 GET）放行 */
function originAllowed(req) {
  const o = req.headers && req.headers.origin
  if (!o) return true
  try { const h = new URL(o).hostname; return h === '127.0.0.1' || h === 'localhost' || h === '::1' || h === '[::1]' }
  catch { return false }
}

/** 行数（≈ `wc -l`：末尾换行不算新行）。 */
function countLines(text) {
  if (!text) return 0
  const n = splitLines(text).length
  return text.endsWith('\n') ? n - 1 : n
}

/** 读文件前 limit 字节（UTF-8 边界可能截断一个字符，只用于找工作行，不影响语义）。 */
function readHead(abs, size, limit) {
  const want = Math.max(0, Math.min(size, limit))
  if (want === 0) return ''
  const fd = fs.openSync(abs, 'r')
  try {
    const buf = Buffer.allocUnsafe(want)
    let off = 0
    while (off < want) {
      const n = fs.readSync(fd, buf, off, want - off, off)
      if (n <= 0) break
      off += n
    }
    return buf.subarray(0, off).toString('utf8')
  } finally {
    try { fs.closeSync(fd) } catch (e) { /* ignore */ }
  }
}

/**
 * 「敏感声明」判定：只看 `## …敏感…` 分区里的勾选行。
 * 模板默认写的是「[ ] 本卡不含敏感信息」⇒ 不算敏感；勾了「[x] 本卡含敏感信息」才算。
 * ⚠ 必须排掉「不含敏感信息」，否则每张卡都会命中子串。
 */
function isSensitivePage(text) {
  let inSection = false
  for (const line of splitLines(text)) {
    if (/^##\s+/.test(line)) {
      inSection = /敏感/.test(line)
      continue
    }
    if (!inSection) continue
    if (/\[[xX]\]/.test(line) && /含敏感信息/.test(line) && !/不含敏感信息/.test(line)) return true
    if (/存在未落卡敏感内容/.test(line)) return true
  }
  return false
}

/** 原子写：同目录 tmp + rename（Windows 上 rename 覆盖目标）。保留原文件权限位。 */
function writeAtomic(abs, text) {
  const dir = path.dirname(abs)
  const base = path.basename(abs)
  let mode = 0o666
  try { mode = fs.statSync(abs).mode & 0o777 || 0o666 } catch (e) { /* 新文件 */ }
  let lastErr = null
  for (let attempt = 0; attempt < 3; attempt++) {
    const tmp = path.join(dir, '.' + base + '.' + process.pid + '.' + Date.now().toString(36) + '.' + attempt + '.tmp')
    let fd = -1
    try {
      fd = fs.openSync(tmp, 'wx', mode)
      fs.writeFileSync(fd, text, 'utf8')
      try { fs.fsyncSync(fd) } catch (e) { /* fsync 失败不致命 */ }
      fs.closeSync(fd)
      fd = -1
      fs.renameSync(tmp, abs)
      return
    } catch (err) {
      lastErr = err
      if (fd >= 0) { try { fs.closeSync(fd) } catch (e) { /* ignore */ } }
      try { fs.rmSync(tmp, { force: true }) } catch (e) { /* ignore */ }
      // 目标被别的进程短暂占用（EPERM/EBUSY）时重试；其余错误立刻放弃
      if (!err || (err.code !== 'EPERM' && err.code !== 'EBUSY' && err.code !== 'EACCES')) break
    }
  }
  throw lastErr || new Error('写入失败')
}

const escapeRe = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

// ───────────────────────────────── 插件主体 ─────────────────────────────────

export function apply(ctx, config) {
  const webServer = ctx && ctx.webServer
    ? ctx.webServer
    : (ctx && typeof ctx.get === 'function' ? ctx.get('webServer') : undefined)
  if (!webServer || typeof webServer.register !== 'function') {
    throw new Error('h-dsh-project-overview: 需要 webServer 服务（inject 已声明，加载顺序异常）')
  }
  const cfg = config && typeof config === 'object' ? config : {}

  // ---------- 工作区根（禁 process.cwd） ----------
  let rootCache = { at: 0, root: '' }

  function workspaceRoot() {
    if (rootCache.root && Date.now() - rootCache.at < 30000) return rootCache.root
    const candidates = []
    if (typeof cfg.workspaceRoot === 'string' && cfg.workspaceRoot.trim()) candidates.push(cfg.workspaceRoot.trim())
    try {
      const registry = typeof ctx.get === 'function' ? ctx.get('workspaceRegistry') : null
      if (registry && typeof registry.list === 'function') {
        const list = registry.list()
        if (Array.isArray(list)) {
          for (const w of list) {
            if (w && typeof w.path === 'string' && w.path) candidates.push(w.path)
          }
        }
      }
    } catch (e) { /* 服务缺失 → 走环境变量 */ }
    for (const key of ['DSH_WORKSPACE', 'DSH_WORKSPACE_ROOT']) {
      const v = process.env[key]
      if (typeof v === 'string' && v) candidates.push(v)
    }
    for (const c of candidates) {
      const abs = path.resolve(c)
      try {
        if (fs.statSync(abs).isDirectory()) {
          rootCache = { at: Date.now(), root: abs }
          return abs
        }
      } catch (e) { /* 换下一个候选 */ }
    }
    throw httpError(500, '工作区根未解析：config.workspaceRoot / workspaceRegistry / DSH_WORKSPACE 都不存在')
  }

  // ---------- 扫描（含 ≤1s 缓存、同轮合并、写后失效） ----------
  let listCache = { at: 0, gen: 0, data: null }
  let listInflight = null

  function invalidate() {
    listCache = { at: 0, gen: listCache.gen + 1, data: null }
    listInflight = null
  }

  function getList() {
    const now = Date.now()
    if (listCache.data && now - listCache.at < LIST_TTL_MS) return Promise.resolve(listCache.data)
    if (listInflight) return listInflight
    const gen = listCache.gen
    listInflight = Promise.resolve()
      .then(() => buildList())
      .then((data) => {
        if (listCache.gen === gen) listCache = { at: Date.now(), gen, data }
        return data
      })
      .finally(() => { listInflight = null })
    return listInflight
  }

  /** 页文件清单：只收 `记忆库\*.md`（顶层）与 `交接\当前-*.md`；目录 / 链接一律不进。 */
  function listPageFiles(root) {
    const out = []
    for (const dir of PAGE_DIRS) {
      const dirAbs = path.join(root, dir)
      let entries
      try { entries = fs.readdirSync(dirAbs, { withFileTypes: true }) } catch (e) { continue }
      for (const ent of entries) {
        if (!ent.isFile()) continue            // 子目录 / 符号链接 / junction 都不扫
        const rel = dir + '\\' + ent.name
        if (!isPagePath(rel)) continue
        out.push({ rel, abs: path.join(dirAbs, ent.name) })
      }
    }
    return out
  }

  function makeRow(rel, fullText, headText, size, mtimeMs) {
    const w = parseWork(headText == null ? fullText : headText, SCAN_LINES)
    const d = derived(w)
    return {
      id: rel,
      title: pageTitle(fullText || headText, rel),
      path: rel,
      source: pageSource(rel),
      status: d.status,
      next: d.next,
      review: d.review,
      reviewed: d.reviewed,
      updated: Math.round(mtimeMs),
      stuck: d.stuck,
      overdue: d.overdue,
      overdueDays: d.overdueDays,
      lines: size <= MAX_DETAIL_BYTES ? countLines(fullText) : 0,
    }
  }

  function buildList() {
    const root = workspaceRoot()
    const pages = []
    const skipped = []
    for (const { rel, abs } of listPageFiles(root)) {
      let st
      try { st = fs.lstatSync(abs) } catch (e) { skipped.push({ path: rel, reason: '读取失败' }); continue }
      if (!st.isFile() || st.isSymbolicLink()) continue
      let fullText = ''
      let headText = ''
      try {
        if (st.size <= MAX_DETAIL_BYTES) {
          fullText = fs.readFileSync(abs, 'utf8')
          headText = fullText.length > SCAN_PREFIX_BYTES ? fullText.slice(0, SCAN_PREFIX_BYTES) : fullText
        } else {
          headText = readHead(abs, st.size, SCAN_PREFIX_BYTES)
        }
      } catch (e) {
        skipped.push({ path: rel, reason: '读取失败' })
        continue
      }
      const w = parseWork(headText, SCAN_LINES)
      // 无 `> 工作：` 行 ⇒ 未登记：不进看板
      if (!w.present) {
        skipped.push({ path: rel, reason: '未登记' })
        continue
      }
      // 有行但格式不符 ⇒ 仍进看板（status:null），让 UI / 体检点名，而不是静默消失
      pages.push(makeRow(rel, fullText, headText, st.size, st.mtimeMs))
    }
    const sorted = sortPages(pages)
    return {
      generatedAt: Date.now(),
      counts: counts(sorted),
      pages: sorted,
      skipped,
    }
  }

  // ---------- 路径安全（相对路径 / 不越界 / 不跟链接） ----------
  function resolvePagePath(root, rawPath) {
    const input = typeof rawPath === 'string' ? rawPath.trim() : ''
    if (!input) throw httpError(400, '缺少 path 参数')
    if (input.length > 300) throw httpError(400, 'path 过长')
    if (/[\u0000-\u001f]/.test(input)) throw httpError(400, 'path 含控制字符')
    const unified = input.replace(/\//g, '\\')
    if (path.isAbsolute(unified) || /^[A-Za-z]:/.test(unified) || unified.startsWith('\\\\')) {
      throw httpError(403, '只接受工作区内的相对路径')
    }
    const segs = unified.split('\\')
    if (segs.some((s) => s === '..')) throw httpError(403, '路径不得包含 ..')
    const rel = segs.filter((s) => s !== '' && s !== '.').join('\\')
    if (!rel) throw httpError(400, '缺少 path 参数')
    if (!isPagePath(rel)) {
      throw httpError(403, '不是项目页（只允许 记忆库\\<卡>.md 与 交接\\当前-*.md）')
    }
    const rootAbs = path.resolve(root)
    const abs = path.resolve(rootAbs, rel)
    if (abs !== rootAbs && !abs.startsWith(rootAbs + path.sep)) throw httpError(403, '路径越界')
    let st
    try {
      st = fs.lstatSync(abs)
    } catch (err) {
      if (err && err.code === 'ENOENT') throw httpError(404, '页面不存在：' + rel)
      throw httpError(500, '读取页面失败：' + errMsg(err))
    }
    if (st.isSymbolicLink()) throw httpError(403, '拒绝符号链接 / 目录联接')
    if (!st.isFile()) throw httpError(404, '不是普通文件：' + rel)
    let rootReal = ''
    let absReal = ''
    try {
      rootReal = fs.realpathSync.native(rootAbs)
      absReal = fs.realpathSync.native(abs)
    } catch (err) {
      throw httpError(500, '解析真实路径失败：' + errMsg(err))
    }
    const expected = path.join(rootReal, rel)
    if (absReal.toLowerCase() !== expected.toLowerCase()) {
      throw httpError(403, '路径穿透了链接（reparse point），拒绝访问')
    }
    return { rel, abs }
  }

  function headerOf(w) {
    return {
      status: w.status,
      reason: w.reason,
      review: w.review,
      reviewed: w.reviewed,
    }
  }

  function query(req, key) {
    try {
      const url = new URL(req.url || '/', 'http://127.0.0.1')
      const v = url.searchParams.get(key)
      return v === null ? '' : v
    } catch (e) {
      throw httpError(400, 'URL 解析失败')
    }
  }

  // ---------- 读一页（写操作用：附带 sha 与解析结果） ----------
  function loadPage(root, rawPath) {
    const { rel, abs } = resolvePagePath(root, rawPath)
    let st
    try { st = fs.statSync(abs) } catch (err) { throw httpError(404, '页面不存在：' + rel) }
    if (!st.isFile()) throw httpError(404, '不是普通文件：' + rel)
    if (st.size > MAX_READ_BYTES) {
      throw httpError(400, '页面过大（>' + String(MAX_READ_BYTES / 1024 / 1024) + ' MB），拒绝处理')
    }
    let text
    try { text = fs.readFileSync(abs, 'utf8') } catch (err) {
      throw httpError(500, '读取页面失败：' + errMsg(err))
    }
    const w = parseWork(text)
    // 防重复写行：工作行在扫描面（前 SCAN_LINES 行）之外时，putWorkLine 会当「没有」而另插一行。
    // 这种情况先拒绝，让人手动上移，而不是悄悄写出两行。
    if (!w.present) {
      const far = splitLines(text).findIndex((line) => /^>\s*工作\s*[:：]/.test(line))
      if (far >= 0) {
        throw httpError(400, '工作行在第 ' + String(far + 1) + ' 行，超出扫描面（前 ' +
          String(SCAN_LINES) + ' 行）；请先手动上移再操作')
      }
    }
    return { rel, abs, text, sha: sha16(text), st, w }
  }

  function latestOf(page) {
    return {
      sha: page.sha,
      header: headerOf(page.w),
      updatedAt: Math.round(page.st.mtimeMs),
    }
  }

  function assertToken(page, expected) {
    if (page.sha !== expected) {
      throw httpError(409, '页面已被改动（令牌不符），请刷新后重试', { latest: latestOf(page) })
    }
  }

  // ---------- 写回（只换工作行 + 原子写 + 复读） ----------
  function safeBuild(fields) {
    try {
      return buildWorkLine(fields)
    } catch (err) {
      throw httpError(400, errMsg(err))
    }
  }

  function noopResult(page) {
    const head = page.text.length > SCAN_PREFIX_BYTES ? page.text.slice(0, SCAN_PREFIX_BYTES) : page.text
    return {
      ok: true,
      updatedAt: Date.now(),
      sha: page.sha,
      page: makeRow(page.rel, page.text, head, page.st.size, page.st.mtimeMs),
      oldLine: page.w.line || undefined,
    }
  }

  function commitPage(page, nextText) {
    if (nextText === page.text) throw httpError(500, '内部错误：写回内容与原文一致')
    try {
      writeAtomic(page.abs, nextText)
    } catch (err) {
      throw httpError(500, '写入失败：' + errMsg(err))
    }
    let back
    try {
      back = fs.readFileSync(page.abs, 'utf8')
    } catch (err) {
      throw httpError(500, '写入后复读失败：' + errMsg(err))
    }
    if (back !== nextText) throw httpError(500, '写入后复读不一致（可能有并发写入）')
    invalidate()
    let st
    try { st = fs.statSync(page.abs) } catch (err) {
      throw httpError(500, '写入后 stat 失败：' + errMsg(err))
    }
    const head = back.length > SCAN_PREFIX_BYTES ? back.slice(0, SCAN_PREFIX_BYTES) : back
    return {
      ok: true,
      updatedAt: Date.now(),
      sha: sha16(back),
      page: makeRow(page.rel, back, head, st.size, st.mtimeMs),
      oldLine: page.w.line || undefined,
    }
  }

  /** 换工作行并回包；同态（putWorkLine 说没变）⇒ 200 幂等。 */
  function writeWorkLine(res, page, fields) {
    const newLine = safeBuild(fields)
    const result = putWorkLine(page.text, newLine)
    if (!result.changed) {
      sendJson(res, 200, noopResult(page))
      return
    }
    sendJson(res, 200, commitPage(page, result.text))
  }

  function dateOrNull(value, fieldName) {
    if (value === null || value === undefined || value === '') return null
    if (typeof value !== 'string' || !DATE_RE.test(value.trim())) {
      throw httpError(400, fieldName + ' 必须是 YYYY-MM-DD 或 null')
    }
    const v = value.trim()
    if (!Number.isFinite(Date.parse(v + 'T00:00:00'))) throw httpError(400, fieldName + ' 不是合法日期：' + v)
    return v
  }

  async function readJsonBody(req, limit) {
    const chunks = []
    let size = 0
    for await (const chunk of req) {
      size += chunk.length
      if (size > limit) throw httpError(400, '请求体过大')
      chunks.push(chunk)
    }
    const raw = Buffer.concat(chunks).toString('utf8').trim()
    if (!raw) throw httpError(400, '请求体为空')
    try {
      return JSON.parse(raw)
    } catch (e) {
      throw httpError(400, '请求体不是合法 JSON')
    }
  }

  // ---------- 删卡：索引行 + 在役 N ----------
  /** 从 索引.md 删卡行并回写 `## 在役（N 张 …）`；返回 {abs, text, nextText} 或 null（没这行就不写）。 */
  function planIndexUpdate(root, cardName) {
    const abs = path.join(root, INDEX_DIR, INDEX_NAME)
    let text
    try { text = fs.readFileSync(abs, 'utf8') } catch (e) { return null }
    const eol = detectEol(text)
    const lines = splitLines(text)
    const rowRe = new RegExp('^\\|\\s*`' + escapeRe(cardName) + '`\\s*\\|')
    const kept = lines.filter((line) => !rowRe.test(line))
    if (kept.length === lines.length) return null
    // 在役表：N = 表内实际卡片行数（第一格是 `xxx.md` 的行）
    const heading = kept.findIndex((line) => /^##\s*在役/.test(line))
    if (heading >= 0) {
      let end = kept.length
      for (let i = heading + 1; i < kept.length; i++) {
        if (/^##\s+/.test(kept[i])) { end = i; break }
      }
      let n = 0
      for (let i = heading + 1; i < end; i++) {
        if (/^\|\s*`[^`]+\.md`\s*\|/.test(kept[i])) n += 1
      }
      kept[heading] = kept[heading].replace(/^(##\s*在役（)\d+(\s*张)/, '$1' + String(n) + '$2')
    }
    return { abs, text, nextText: kept.join(eol) }
  }

  // ---------- git：只读三查，输出重定向到文件 fd（禁止默认 pipe） ----------
  let GIT_SEQ = 0
  const scratchDir = path.join(os.tmpdir(), 'h-dsh-project-overview')

  function gitBuf(args, cwd, timeoutMs) {
    return new Promise((resolve) => {
      let fdO = -1
      let fdE = -1
      let outPath = ''
      let errPath = ''
      try {
        fs.mkdirSync(scratchDir, { recursive: true })
        const tag = `${process.pid}-${GIT_SEQ++}`
        outPath = path.join(scratchDir, `out-${tag}.bin`)
        errPath = path.join(scratchDir, `err-${tag}.txt`)
        fdO = fs.openSync(outPath, 'w')
        fdE = fs.openSync(errPath, 'w')
      } catch (err) {
        return resolve({ status: null, out: Buffer.alloc(0), err: '', error: err })
      }
      let child
      try {
        child = spawn('git', args, {
          cwd,
          stdio: ['ignore', fdO, fdE],
          windowsHide: true,
          env: Object.assign({}, process.env, {
            GIT_OPTIONAL_LOCKS: '0',
            GIT_TERMINAL_PROMPT: '0',
            GIT_PAGER: 'cat',
            GIT_CONFIG_COUNT: '1',
            GIT_CONFIG_KEY_0: 'core.quotepath',
            GIT_CONFIG_VALUE_0: 'false',
          }),
        })
      } catch (err) {
        try { fs.closeSync(fdO) } catch (e) { /* ignore */ }
        try { fs.closeSync(fdE) } catch (e) { /* ignore */ }
        try { fs.rmSync(outPath, { force: true }) } catch (e) { /* ignore */ }
        try { fs.rmSync(errPath, { force: true }) } catch (e) { /* ignore */ }
        return resolve({ status: null, out: Buffer.alloc(0), err: '', error: err })
      }
      let settled = false
      const finish = (status, error) => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        try { fs.closeSync(fdO) } catch (e) { /* ignore */ }
        try { fs.closeSync(fdE) } catch (e) { /* ignore */ }
        let out = Buffer.alloc(0)
        let err = ''
        try { out = fs.readFileSync(outPath) } catch (e) { /* ignore */ }
        try { err = fs.readFileSync(errPath, 'utf8') } catch (e) { /* ignore */ }
        try { fs.rmSync(outPath, { force: true }) } catch (e) { /* ignore */ }
        try { fs.rmSync(errPath, { force: true }) } catch (e) { /* ignore */ }
        resolve({ status, out, err, error })
      }
      const timer = setTimeout(() => {
        try { child.kill() } catch (e) { /* ignore */ }
        finish(null, new Error('timeout'))
      }, timeoutMs)
      child.on('error', (err) => finish(null, err))
      child.on('close', (code) => finish(code, undefined))
    })
  }

  /** 三查前两项：① 是否被 git 跟踪 ② 是否干净。仓库都不是 ⇒ repo:false。 */
  async function gitStateOf(abs) {
    const dir = path.dirname(abs)
    const file = path.basename(abs)
    const trackedR = await gitBuf(['ls-files', '--error-unmatch', '--', file], dir, GIT_TIMEOUT_MS)
    if (trackedR.error) {
      const why = trackedR.error.message === 'timeout' ? 'git 超时' : '无法启动 git：' + String(trackedR.error.code || trackedR.error.message)
      throw httpError(500, '删除预检失败：' + why)
    }
    if (trackedR.status !== 0 && /not a git repository/i.test(String(trackedR.err || ''))) {
      return { repo: false, tracked: false, dirty: false }
    }
    if (trackedR.status !== 0) return { repo: true, tracked: false, dirty: false }
    const statusR = await gitBuf(['status', '--porcelain', '--', file], dir, GIT_TIMEOUT_MS)
    if (statusR.error) {
      const why = statusR.error.message === 'timeout' ? 'git 超时' : '无法启动 git：' + String(statusR.error.code || statusR.error.message)
      throw httpError(500, '删除预检失败：' + why)
    }
    if (statusR.status !== 0) {
      const last = String(statusR.err || '').trim().split('\n').filter(Boolean).slice(-1)[0] || ''
      throw httpError(500, '删除预检失败：git status 退出码 ' + String(statusR.status) + (last ? '（' + last.slice(0, 160) + '）' : ''))
    }
    return { repo: true, tracked: true, dirty: String(statusR.out || '').trim().length > 0 }
  }

  async function doDelete(res, root, page, force) {
    const w = page.w
    const conflict = (code, message) => httpError(409, message, { latest: latestOf(page), code })
    if (w.valid && w.status === '在做' && !force) {
      throw conflict('IN_PROGRESS', '页面状态是「在做」，先归档（或传 force:true）再删除')
    }
    const git = await gitStateOf(page.abs)
    if (!git.repo) throw httpError(500, '删除预检失败：该目录不在 git 仓库内，删后无法恢复')
    if (!git.tracked) throw conflict('NOT_TRACKED', '文件未被 git 跟踪，删除后不可恢复')
    if (git.dirty) throw conflict('DIRTY', '文件有未提交改动，先提交或还原再删除')

    // 记忆库卡：先改索引（失败可回滚），再删文件
    let indexPlan = null
    if (pageSource(page.rel) === 'card') indexPlan = planIndexUpdate(root, path.basename(page.rel))
    if (indexPlan) {
      try {
        writeAtomic(indexPlan.abs, indexPlan.nextText)
      } catch (err) {
        throw httpError(500, '更新索引失败，页面未删除：' + errMsg(err))
      }
      let back = null
      try { back = fs.readFileSync(indexPlan.abs, 'utf8') } catch (e) { /* 复读失败下面按不一致处理 */ }
      if (back !== indexPlan.nextText) {
        try { writeAtomic(indexPlan.abs, indexPlan.text) } catch (e) { /* 尽力回滚 */ }
        throw httpError(500, '索引写入后复读不一致，页面未删除')
      }
    }
    try {
      fs.unlinkSync(page.abs)
    } catch (err) {
      if (indexPlan) {
        try { writeAtomic(indexPlan.abs, indexPlan.text) } catch (e) { /* 尽力回滚 */ }
      }
      throw httpError(500, '删除失败：' + errMsg(err))
    }
    invalidate()
    sendJson(res, 200, { ok: true, updatedAt: Date.now(), sha: null })
  }

  // ---------- 三条路由 ----------
  async function handleList(req, res) {
    if (!originAllowed(req)) return sendJson(res, 403, { error: 'cross-origin request rejected' })
    if (req.method !== 'GET') throw httpError(405, 'method not allowed')
    const data = await getList()
    sendJson(res, 200, data)
  }

  async function handleDetail(req, res) {
    if (!originAllowed(req)) return sendJson(res, 403, { error: 'cross-origin request rejected' })
    if (req.method !== 'GET') throw httpError(405, 'method not allowed')
    const root = workspaceRoot()
    const { rel, abs } = resolvePagePath(root, query(req, 'path'))
    let st
    try { st = fs.statSync(abs) } catch (err) { throw httpError(404, '页面不存在：' + rel) }
    if (st.size > MAX_READ_BYTES) {
      throw httpError(400, '页面过大（>' + String(MAX_READ_BYTES / 1024 / 1024) + ' MB），拒绝读取')
    }
    let text
    try { text = fs.readFileSync(abs, 'utf8') } catch (err) {
      throw httpError(500, '读取页面失败：' + errMsg(err))
    }
    const w = parseWork(text)
    const oversized = st.size > MAX_DETAIL_BYTES
    const sensitive = oversized || isSensitivePage(text)
    const payload = {
      path: rel,
      title: pageTitle(text, rel),
      header: headerOf(w),
      updated: Math.round(st.mtimeMs),
      sha: sha16(text),
      rawLength: st.size,
      lines: countLines(text),
      sensitive,
    }
    if (!sensitive) payload.digest = digest(text)
    sendJson(res, 200, payload)
  }

  async function handleAction(req, res) {
    if (!originAllowed(req)) return sendJson(res, 403, { error: 'cross-origin request rejected' })
    if (req.method !== 'POST') throw httpError(405, 'method not allowed')
    const ct = String((req.headers && req.headers['content-type']) || '')
    if (!/^application\/json\b/i.test(ct)) return sendJson(res, 415, { error: 'expected application/json' })
    const body = await readJsonBody(req, MAX_BODY_BYTES)
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw httpError(400, '请求体必须是 JSON 对象')
    const action = typeof body.action === 'string' ? body.action.trim() : ''
    if (!ACTIONS.has(action)) throw httpError(400, '未知 action：' + (action || '(空)'))
    const expected = typeof body.expectedUpdated === 'string' ? body.expectedUpdated.trim().toLowerCase() : ''
    if (!/^[0-9a-f]{16}$/.test(expected)) {
      throw httpError(400, 'expectedUpdated 必须是页面 sha256 的前 16 位十六进制')
    }
    const root = workspaceRoot()
    const page = loadPage(root, body.path)
    assertToken(page, expected)

    if (action === 'archive') {
      // 已是弃用了 ⇒ 同态 200（不反复改写原因）
      if (page.w.valid && page.w.status === '弃用了') return sendJson(res, 200, noopResult(page))
      writeWorkLine(res, page, archiveFields(page.w, new Date()))
      return
    }

    if (action === 'set-status') {
      const status = typeof body.status === 'string' ? body.status.trim() : ''
      if (!STATUSES.includes(status)) throw httpError(400, 'status 必须是四词之一：' + STATUSES.join(' / '))
      const rawNext = typeof body.next === 'string' ? body.next : ''
      const reason = composeReason(status, rawNext)
      if ((status === '在做' || status === '在等') && !stripReasonPrefix(reason)) {
        throw httpError(400, status === '在做' ? '「在做」必须给下一步（next）' : '「在等」必须写等谁 / 等什么（next）')
      }
      writeWorkLine(res, page, {
        status,
        reason,
        review: page.w.review,
        reviewed: page.w.reviewed,
      })
      return
    }

    if (action === 'set-review') {
      if (!page.w.valid || !page.w.status) throw httpError(400, '该页还没有合法工作行，先设状态再改复核日')
      const hasReview = Object.prototype.hasOwnProperty.call(body, 'review')
      const hasReviewed = Object.prototype.hasOwnProperty.call(body, 'reviewed')
      if (!hasReview && !hasReviewed) throw httpError(400, 'set-review 至少要给 reviewed 或 review 之一')
      const nextReview = hasReview ? dateOrNull(body.review, 'review') : page.w.review
      const nextReviewed = hasReviewed ? dateOrNull(body.reviewed, 'reviewed') : page.w.reviewed
      writeWorkLine(res, page, {
        status: page.w.status,
        reason: page.w.reason,
        review: nextReview,
        reviewed: nextReviewed,
      })
      return
    }

    // delete
    await doDelete(res, root, page, body.force === true)
  }

  const route = (fn) => async (req, res) => {
    try {
      await fn(req, res)
    } catch (err) {
      const status = err && typeof err.httpStatus === 'number' ? err.httpStatus : 500
      const payload = (err && err.body) || { error: errMsg(err) }
      try { sendJson(res, status, payload) } catch (e) {
        try { res.destroy() } catch (x) { /* ignore */ }
      }
    }
  }

  const handlers = {
    list: route(handleList),
    detail: route(handleDetail),
    action: route(handleAction),
  }

  ctx.effect(() => webServer.register({ kind: 'exact', path: ROUTES.list, handler: handlers.list }), 'project-overview: list route')
  ctx.effect(() => webServer.register({ kind: 'exact', path: ROUTES.detail, handler: handlers.detail }), 'project-overview: detail route')
  ctx.effect(() => webServer.register({ kind: 'exact', path: ROUTES.action, handler: handlers.action }), 'project-overview: action route')
}
