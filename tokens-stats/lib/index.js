// h-dsh-tokens-stats host 端：扫描会话日志 → 账本持久化 → 聚合 → HTTP API
// 0.1.5-alpha.1 适配（2026-09-09）：会话日志改为「分代文件」——当前/新会话写
// session.v3.jsonl[.zstd]（代=3），旧代 session.jsonl[.zstd]（代0）/v1/v2 是
// 不可变更文件；历史会话续写时发布新代文件（含完整历史）。因此每会话目录
// 只取「代号最大」的一个日志文件解析（跨代求和会把迁移后的历史双计）。
import { homedir } from 'node:os'
import { join } from 'node:path'
import { readdirSync, readFileSync, statSync, existsSync, mkdirSync, writeFileSync, renameSync, rmSync } from 'node:fs'
import { zstdDecompressSync } from 'node:zlib'

function isLoopbackName(h) {
  return h === '127.0.0.1' || h === 'localhost' || h === '::1' || h === '[::1]'
}

/** 跨站守卫：浏览器对同源 POST 也会带 Origin，故只认回环主机名；无 Origin（curl/同源 GET）放行。 */
function originAllowed(req) {
  const o = req.headers && req.headers.origin
  if (!o) return true
  try { return isLoopbackName(new URL(o).hostname) } catch { return false }
}

/**
 * 回环守卫：Host 头必须是回环主机名。
 * 桌面端页面（127.0.0.1:PORT）恒满足；curl 不带 Origin 也能过 originAllowed，故必须另加这一道。
 * 用局域网 IP 打开桌面端时面板会 403——与写请求（M3 守卫）同口径。
 */
function loopbackHost(req) {
  const h = req.headers && req.headers.host
  if (typeof h !== 'string' || !h) return false
  try { return isLoopbackName(new URL('http://' + h).hostname) } catch { return false }
}

export const name = 'h-dsh-tokens-stats'
export const inject = ['webServer']

const ZSTD_MAGIC = Buffer.from([0x28, 0xb5, 0x2f, 0xfd])
const DAY_MS = 86400000

// ---------- 路径 ----------
function dshHome() {
  const env = process.env.DSH_HOME
  if (env && env.trim()) return env.trim()
  return join(homedir(), '.dsh')
}
const SESSIONS_DIR = () => join(dshHome(), 'sessions')
const LEDGER_DIR = () => join(dshHome(), 'storages', 'tokens-stats')
const LEDGER_FILE = () => join(LEDGER_DIR(), 'ledger.json')

// ---------- 0.1.5 会话分代日志：选定代号最大的日志文件 ----------
// 文件名规则（官方 dsh-session-format）：代 0 = session.jsonl[.zstd]，
// 代 N = session.vN.jsonl[.zstd]。物理编码按部署配置为 zstd 或明文。
const GENERATION_FILE_RE = /^session(?:\.v(\d+))?\.jsonl(?:\.zstd)?$/
function selectLogFile(sessionDir) {
  let bestName = null
  let bestVersion = -1
  let names = []
  try { names = readdirSync(sessionDir, { withFileTypes: true }) } catch (e) { return null }
  for (const entry of names) {
    const m = GENERATION_FILE_RE.exec(entry.name)
    if (!m) continue
    const version = m[1] === undefined ? 0 : Number(m[1])
    if (version > bestVersion) { bestVersion = version; bestName = entry.name }
  }
  return bestName
}

// ---------- zstd 多帧解压 ----------
function decompressFile(file) {
  const buf = readFileSync(file)
  if (buf.length === 0) return ''
  const parts = []
  let start = 0
  while (start < buf.length) {
    const idx = buf.indexOf(ZSTD_MAGIC, start)
    if (idx < 0) break
    const next = buf.indexOf(ZSTD_MAGIC, idx + 4)
    const end = next < 0 ? buf.length : next
    try {
      parts.push(zstdDecompressSync(buf.subarray(idx, end)).toString('utf8'))
    } catch (e) { /* 跳过损坏帧 */ }
    start = end
  }
  return parts.join('')
}

// ---------- 从日志文本提取用量样本 ----------
function extractSamples(text) {
  const samples = []
  for (const line of text.split('\n')) {
    if (!line || !line.trim()) continue
    let ev
    try { ev = JSON.parse(line) } catch (e) { continue }
    if (!ev || ev.type !== 'assistant/message') continue
    const d = ev.data
    if (!d || !d.message || !d.message.source || d.message.source.kind !== 'model') continue
    const u = d.usage
    if (!u || typeof u !== 'object') continue
    const input = u.inputTokens || 0
    const cacheRead = u.cacheReadTokens || 0
    const cacheWrite = u.cacheWriteTokens || 0
    const output = u.outputTokens || 0
    if (!input && !cacheRead && !cacheWrite && !output) continue
    samples.push({
      time: typeof ev.time === 'number' ? ev.time : 0,
      provider: String(d.message.source.provider || 'unknown'),
      model: String(d.message.source.model || 'unknown'),
      input,
      cacheRead,
      cacheWrite,
      output,
      reasoning: u.reasoningTokens || 0,
    })
  }
  return samples
}

// ---------- 账本 ----------
// ledger = { version: 1, sessions: { [sessionId]: { size, mtimeMs, samples: [...] } } }
function loadLedger() {
  try {
    const raw = readFileSync(LEDGER_FILE(), 'utf8')
    const j = JSON.parse(raw)
    if (j && j.version === 1 && j.sessions && typeof j.sessions === 'object') return j.sessions
  } catch (e) { /* 无账本或损坏 → 空 */ }
  return {}
}

function saveLedger(sessions) {
  try {
    mkdirSync(LEDGER_DIR(), { recursive: true })
    const tmp = LEDGER_FILE() + '.tmp'
    writeFileSync(tmp, JSON.stringify({ version: 1, sessions }))
    // 原子替换（Windows 上 rename 覆盖已存在文件可能失败，先删旧的）
    rmSync(LEDGER_FILE(), { force: true })
    renameSync(tmp, LEDGER_FILE())
  } catch (e) { console.error('[tokens-stats] 账本写入失败', e && e.message) }
}

// ---------- 扫描 + 账本合并 ----------
function scanAll() {
  const sessionsDir = SESSIONS_DIR()
  const ledger = loadLedger()
  const merged = {}   // sessionId -> samples
  const current = {}  // sessionId -> { size, mtimeMs }
  let sessionCount = 0
  let scannedFiles = 0
  let ledgerUsed = 0

  let wsDirs = []
  try { wsDirs = readdirSync(sessionsDir, { withFileTypes: true }) } catch (e) { /* sessions 目录不存在 */ }

  for (const ws of wsDirs) {
    if (!ws.isDirectory()) continue
    let sessionDirs = []
    try { sessionDirs = readdirSync(join(sessionsDir, ws.name), { withFileTypes: true }) } catch (e) { continue }
    for (const sd of sessionDirs) {
      if (!sd.isDirectory()) continue
      const fname = selectLogFile(join(sessionsDir, ws.name, sd.name))
      if (fname === null) continue
      const file = join(sessionsDir, ws.name, sd.name, fname)
      let st
      try { st = statSync(file) } catch (e) { continue }
      current[sd.name] = { size: st.size, mtimeMs: st.mtimeMs }
      sessionCount++

      // 命中账本且文件未变 → 直接复用
      const rec = ledger[sd.name]
      if (rec && rec.size === st.size && rec.mtimeMs === st.mtimeMs && Array.isArray(rec.samples)) {
        merged[sd.name] = rec.samples
        ledgerUsed++
        continue
      }
      // 否则重新解压扫描
      let samples = []
      try {
        const text = decompressFile(file)
        samples = extractSamples(text)
        scannedFiles++
      } catch (e) {
        console.error('[tokens-stats] 扫描失败', file, e && e.message)
        // 失败时若账本有旧数据，沿用旧数据
        if (rec && Array.isArray(rec.samples)) samples = rec.samples
      }
      merged[sd.name] = samples
    }
  }

  // 文件已消失但账本里有的会话（被手动删除/移动）→ 账本数据兜底
  for (const id of Object.keys(ledger)) {
    if (!(id in merged) && Array.isArray(ledger[id].samples)) {
      merged[id] = ledger[id].samples
      ledgerUsed++
    }
  }

  // 写回账本（只保留仍存在的会话 + 文件消失但账本有记录的兜底会话）
  const nextLedger = {}
  for (const id of Object.keys(merged)) {
    const st = current[id]
    if (st) {
      nextLedger[id] = { size: st.size, mtimeMs: st.mtimeMs, samples: merged[id] }
    } else {
      // 文件已消失：保留原账本条目（含原 size/mtime 以便将来恢复时比对）
      nextLedger[id] = ledger[id]
    }
  }
  saveLedger(nextLedger)

  // 摊平所有样本
  const samples = []
  for (const id of Object.keys(merged)) {
    for (const s of merged[id]) samples.push(s)
  }
  return { samples, sessionCount, scannedFiles, ledgerUsed }
}

// ---------- 缓存（签名 = 文件 mtime:size 列表，按会话最高代文件取值） ----------
let cache = { sig: '', samples: null, sessionCount: 0, scannedAt: 0 }

function sigOf() {
  const sessionsDir = SESSIONS_DIR()
  const parts = []
  try {
    const wsDirs = readdirSync(sessionsDir, { withFileTypes: true })
    for (const ws of wsDirs) {
      if (!ws.isDirectory()) continue
      const sdirs = readdirSync(join(sessionsDir, ws.name), { withFileTypes: true })
      for (const sd of sdirs) {
        if (!sd.isDirectory()) continue
        const fname = selectLogFile(join(sessionsDir, ws.name, sd.name))
        if (fname === null) continue
        const f = join(sessionsDir, ws.name, sd.name, fname)
        if (!existsSync(f)) continue
        const st = statSync(f)
        parts.push(sd.name + ':' + st.size + ':' + st.mtimeMs)
      }
    }
  } catch (e) { /* ignore */ }
  return parts.sort().join('|')
}

function getSamples() {
  const sig = sigOf()
  if (cache.sig !== sig || !cache.samples) {
    const r = scanAll()
    cache = { sig, samples: r.samples, sessionCount: r.sessionCount, scannedAt: Date.now() }
  }
  return cache
}

// ---------- 分桶 ----------
function startOfDay(t) { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime() }
function startOfHour(t) { const d = new Date(t); d.setMinutes(0, 0, 0, 0); return d.getTime() }

// 每个时间段留满全部槽位：当天 0-23 时、7天/30天整段、本月 1 号到月末、半年最近 6 个月
function bucketStarts(range, now) {
  const today = startOfDay(now)
  const arr = []
  if (range === 'today') {
    for (let h = 0; h < 24; h++) { const d = new Date(today); d.setHours(h, 0, 0, 0); arr.push(d.getTime()) }
  } else if (range === '7d') {
    for (let i = 6; i >= 0; i--) arr.push(today - i * DAY_MS)
  } else if (range === '30d') {
    for (let i = 29; i >= 0; i--) arr.push(today - i * DAY_MS)
  } else if (range === 'month') {
    const d = new Date(now)
    const first = new Date(d.getFullYear(), d.getMonth(), 1).getTime()
    const last = new Date(d.getFullYear(), d.getMonth() + 1, 0).getTime()
    for (let t = first; t <= last; t += DAY_MS) arr.push(t)
  } else if (range === 'halfyear') {
    const d = new Date(now)
    for (let i = 5; i >= 0; i--) arr.push(new Date(d.getFullYear(), d.getMonth() - i, 1).getTime())
  }
  return arr
}

function bucketOf(range, t) {
  if (range === 'today') return startOfHour(t)
  if (range === 'halfyear') { const d = new Date(t); return new Date(d.getFullYear(), d.getMonth(), 1).getTime() }
  return startOfDay(t)
}

function labelOf(range, t) {
  const d = new Date(t)
  if (range === 'today') return String(d.getHours()).padStart(2, '0') + '时'
  if (range === 'halfyear') {
    const mm = String(d.getMonth() + 1).padStart(2, '0')
    if (d.getFullYear() !== new Date().getFullYear()) return String(d.getFullYear()).slice(2) + '-' + mm
    return mm + '月'
  }
  const mm = String(d.getMonth() + 1).padStart(2, '0')
  const dd = String(d.getDate()).padStart(2, '0')
  if (d.getFullYear() !== new Date().getFullYear()) return d.getFullYear() + '-' + mm + '-' + dd
  return mm + '-' + dd
}

function buildSummary(range, now) {
  const starts = bucketStarts(range, now)
  if (!starts.length) return { ok: false, error: '未知时间范围: ' + range }
  const startsSet = new Set(starts)
  const { samples, sessionCount, scannedAt } = getSamples()

  const bucketMap = new Map() // key -> Map(modelKey -> usage)
  const modelMap = new Map()  // modelKey -> 累计
  const total = { input: 0, cacheRead: 0, cacheWrite: 0, output: 0, reasoning: 0 }

  for (const s of samples) {
    const bkey = bucketOf(range, s.time)
    if (!startsSet.has(bkey)) continue // 只归入桶列表内的槽位（未来/范围外丢弃）
    let b = bucketMap.get(bkey)
    if (!b) { b = new Map(); bucketMap.set(bkey, b) }
    const mk = s.provider + '|' + s.model
    let e = b.get(mk)
    if (!e) { e = { input: 0, cacheRead: 0, cacheWrite: 0, output: 0, reasoning: 0 }; b.set(mk, e) }
    e.input += s.input; e.cacheRead += s.cacheRead; e.cacheWrite += s.cacheWrite
    e.output += s.output; e.reasoning += s.reasoning

    let mm = modelMap.get(mk)
    if (!mm) { mm = { key: mk, provider: s.provider, model: s.model, input: 0, cacheRead: 0, cacheWrite: 0, output: 0, reasoning: 0 }; modelMap.set(mk, mm) }
    mm.input += s.input; mm.cacheRead += s.cacheRead; mm.cacheWrite += s.cacheWrite
    mm.output += s.output; mm.reasoning += s.reasoning

    total.input += s.input; total.cacheRead += s.cacheRead; total.cacheWrite += s.cacheWrite
    total.output += s.output; total.reasoning += s.reasoning
  }

  // 全槽位桶（空桶也保留，柱状图空间固定）
  const buckets = starts.map((t) => {
    const byModel = bucketMap.get(t)
    const items = byModel
      ? [...byModel.entries()].map(([k, v]) => ({ key: k, input: v.input, cacheRead: v.cacheRead, cacheWrite: v.cacheWrite, output: v.output, reasoning: v.reasoning }))
      : []
    const btotal = items.reduce((a, b) => a + b.input + b.cacheRead + b.cacheWrite + b.output, 0)
    return { label: labelOf(range, t), start: t, total: btotal, byModel: items }
  })

  const hitRate = total.cacheRead + total.input > 0 ? total.cacheRead / (total.cacheRead + total.input) : 0
  const modelList = [...modelMap.values()]
    .map((m) => ({ key: m.key, provider: m.provider, model: m.model, input: m.input, cacheRead: m.cacheRead, cacheWrite: m.cacheWrite, output: m.output, reasoning: m.reasoning, total: m.input + m.cacheRead + m.cacheWrite + m.output }))
    .sort((a, b) => b.total - a.total)

  return {
    ok: true,
    range,
    total,
    hitRate: Math.round(hitRate * 1000) / 1000,
    buckets,
    models: modelList,
    sessionCount,
    scannedAt,
    now,
  }
}

// ---------- HTTP API ----------
export function apply(ctx) {
  const { webServer } = ctx
  const handler = async (req, res) => {
    if (!originAllowed(req) || !loopbackHost(req)) {
      res.writeHead(403, { 'Content-Type': 'application/json; charset=utf-8' })
      res.end(JSON.stringify({ ok: false, error: 'request rejected: loopback only' }))
      return
    }
    try {
      if (req.method !== 'GET') {
        res.writeHead(405, { 'Content-Type': 'application/json; charset=utf-8' })
        res.end(JSON.stringify({ ok: false, error: 'method not allowed' }))
        return
      }
      let range = 'today'
      try {
        const url = new URL(req.url, 'http://localhost')
        const r = url.searchParams.get('range')
        if (r) range = r
      } catch (e) { /* ignore */ }
      const summary = buildSummary(range, Date.now())
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' })
      res.end(JSON.stringify(summary))
    } catch (e) {
      res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' })
      res.end(JSON.stringify({ ok: false, error: String((e && e.message) || e) }))
    }
  }
  ctx.effect(() => webServer.register({ kind: 'exact', path: '/api/tokens-stats/summary', handler }), 'tokens-stats: summary route')

  console.log('[tokens-stats] host 就绪：会话日志扫描（V3 分代）+ 账本兜底 + /api/tokens-stats/summary')
}