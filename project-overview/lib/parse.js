/**
 * h-dsh-project-overview · 页面契约与纯函数
 *
 * 本文件是「项目一览」的**唯一契约真源**：host 扫描/写操作、client 渲染、体检脚本、
 * test\run.cjs 全部以这里导出的函数为准。**不碰 fs、不碰网络、不读全局状态**（只有 node:crypto）。
 *
 * 页格式：页内一行「> 工作：<四词状态>（原因） · 复查 YYYY-MM-DD · 复核 YYYY-MM-DD」，
 * 本文件是解析 / 组装 / 改写这一行的唯一真源。
 */

import { createHash } from 'node:crypto'

// ───────────────────────────────── §1 常量 ─────────────────────────────────

/** 工作状态四词（唯一口径，顺序即看板顺序）。 */
export const STATUSES = ['在做', '在等', '做完了', '弃用了']

/** 排序权重：在做 → 在等 → 其他（做完了/弃用了 同级，靠后面字段再排）。 */
export const STATUS_RANK = { 在做: 0, 在等: 1, 做完了: 2, 弃用了: 3 }

/** 页软上限（§2.6）：新页硬拦、旧页只 warn。 */
export const MAX_PAGE_LINES = 120

/** 「复核」超过这么多天 ⇒ 超期（§2.1）。 */
export const OVERDUE_DAYS = 90

/** 详情分区挑选表：键 = 详情卡片的一块，值 = 命中该块的 H2 标题正则。 */
export const SECTION_KEYS = [
  { key: 'overview', label: '现状', re: /一句话现状|一句话总结|当前进展|本轮进展|现状/ },
  { key: 'decisions', label: '决策', re: /已定决策|关键结论|结论与决策|决策/ },
  { key: 'conclusions', label: '结论废案', re: /结论与废案|废案|结论|否决/ },
  { key: 'pointers', label: '指针', re: /关键文件索引|指针|权威口径|关键文件|易过期/ },
]

/**
 * 工作行解析器（执行书 §2.1 原文，带 `m` 标志）。
 * ⚠ 不要假设它是文件第 1 行：交接页约第 3–4 行、卡约第 7–8 行 ⇒ 一律按行扫描前 20 行。
 */
export const WORK_RE =
  /^>\s*工作\s*[:：]\s*(在做|在等|做完了|弃用了)\s*[（(](.*?)[）)]\s*(?:·\s*复查\s*[:：]?\s*(\d{4}-\d{2}-\d{2}))?\s*(?:·\s*复核\s*[:：]?\s*(\d{4}-\d{2}-\d{2}))?\s*$/

/** 宽松探测：这一行是「想写工作行」但格式不对（体检要能点名，而不是当没写）。 */
const WORK_LOOSE_RE = /^>\s*工作\s*[:：]/

/** 交接页第二条状态行：`> 状态：当前有效 · 链：X`（h-handoff 探针要认它，**不许动**）。 */
const STATUS_LINE_RE = /^>\s*状态\s*[:：]/

/** 扫描时默认只读前 20 行找工作行。 */
export const SCAN_LINES = 20

// ───────────────────────────────── §2 基础工具 ─────────────────────────────────

/** 页内容 sha256 前 16 位（`expectedUpdated` 令牌，§4.3：不是 git 提交日）。 */
export function sha16(text) {
  return createHash('sha256').update(String(text), 'utf8').digest('hex').slice(0, 16)
}

/** 行尾风格探测：CRLF / LF（写回必须保留原行尾，§4.4）。 */
export function detectEol(text) {
  return String(text).includes('\r\n') ? '\r\n' : '\n'
}

/** 按 `\n` 切行，剥掉 `\r`（返回的行**不含**行尾，写回时按 detectEol 拼）。 */
export function splitLines(text) {
  return String(text).split('\n').map((l) => (l.endsWith('\r') ? l.slice(0, -1) : l))
}

/** 今天（本地时区）YYYY-MM-DD。 */
export function today(now = new Date()) {
  const d = now instanceof Date ? now : new Date(now)
  const p = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}

/** `YYYY-MM-DD` → 距今天数；非法/缺失 ⇒ null。 */
export function daysSince(dateStr, now = new Date()) {
  if (typeof dateStr !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return null
  const t = Date.parse(dateStr + 'T00:00:00')
  if (!Number.isFinite(t)) return null
  const base = now instanceof Date ? now.getTime() : new Date(now).getTime()
  return Math.floor((base - t) / 86400000)
}

/** 一行摘要在 UI 里的安全长度（不截断语义，只是别把整段正文塞进列表）。 */
export function clip(s, max = 120) {
  const t = String(s == null ? '' : s).replace(/\s+/g, ' ').trim()
  return t.length > max ? t.slice(0, max - 1) + '…' : t
}

// ───────────────────────────────── §3 工作行 ─────────────────────────────────

/**
 * 扫描前 `maxLines` 行找工作行。
 * @returns {{
 *   present: boolean,            // 有 `> 工作：` 这一行（哪怕格式不合）
 *   valid: boolean,             // 严格匹配 WORK_RE
 *   status: string|null, reason: string, review: string|null, reviewed: string|null,
 *   line: string|null, lineNo: number,  // lineNo 从 1 起；无 ⇒ 0
 *   error: string
 * }}
 */
export function parseWork(text, maxLines = SCAN_LINES) {
  const lines = splitLines(text).slice(0, Math.max(1, maxLines))
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i]
    if (!WORK_LOOSE_RE.test(raw)) continue
    const m = WORK_RE.exec(raw)
    if (!m) {
      return {
        present: true, valid: false, status: null, reason: '', review: null, reviewed: null,
        line: raw, lineNo: i + 1, error: '工作行格式不符（必须是「> 工作：四词（原因） · 复查 YYYY-MM-DD · 复核 YYYY-MM-DD」）',
      }
    }
    return {
      present: true,
      valid: true,
      status: m[1],
      reason: (m[2] || '').trim(),
      review: m[3] || null,
      reviewed: m[4] || null,
      line: raw.trim(),
      lineNo: i + 1,
      error: '',
    }
  }
  return { present: false, valid: false, status: null, reason: '', review: null, reviewed: null, line: null, lineNo: 0, error: '' }
}

/** 状态 ⇒ 原因前缀（§2.1 的「括号原因」列）。已有的不加第二遍。 */
const REASON_PREFIX = { 在做: '下一步：', 在等: '等 ', 做完了: '结论：', 弃用了: '理由：' }

/** 按状态规范化「括号原因」。空原因只在 做完了/弃用了 容忍（做/等 ⇒ 由调用方判卡住）。 */
export function composeReason(status, next) {
  const body = String(next == null ? '' : next).replace(/\s+/g, ' ').trim()
  if (!body) return ''
  const p = REASON_PREFIX[status]
  if (!p) return body
  if (p === '等 ') return /^等/.test(body) ? body : '等 ' + body
  return body.startsWith(p) ? body : p + body
}

/** 去掉原因前缀，只留「下一步 / 等谁」的可读内容（列表里显示用）。 */
export function stripReasonPrefix(reason) {
  return String(reason || '')
    .replace(/^(下一步|结论|理由)\s*[:：]\s*/, '')
    .replace(/^等\s*[:：]?\s*/, '')
    .trim()
}

/** 组装一行工作行（不含行尾）。 */
export function buildWorkLine({ status, reason, review, reviewed }) {
  if (!STATUSES.includes(status)) throw new Error('非法状态：' + String(status))
  const parts = [`> 工作：${status}（${String(reason == null ? '' : reason).trim()}）`]
  if (review) parts.push(`复查 ${review}`)
  if (reviewed) parts.push(`复核 ${reviewed}`)
  return parts.join(' · ')
}

/**
 * 把工作行换进正文：**有就原位替换，没有就按页类型插入**（§2.0）。
 * 插入锚点：交接页在 `> 状态：` 行之后；卡在 H1 之后的第一段引用块之后。
 * @returns {{text: string, changed: boolean, lineNo: number, inserted: boolean}}
 */
export function putWorkLine(text, newLine, { kind = 'auto' } = {}) {
  const src = String(text)
  const eol = detectEol(src)
  const lines = splitLines(src)
  const cur = parseWork(src)
  if (cur.present && cur.lineNo > 0) {
    const idx = cur.lineNo - 1
    if (lines[idx].trim() === newLine.trim()) return { text: src, changed: false, lineNo: cur.lineNo, inserted: false }
    lines[idx] = newLine
    return { text: lines.join(eol), changed: true, lineNo: idx + 1, inserted: false }
  }
  const at = insertAnchor(lines, kind)
  lines.splice(at, 0, newLine)
  return { text: lines.join(eol), changed: true, lineNo: at + 1, inserted: true }
}

/** 计算插入点（0 基下标，插在该下标之前）。 */
export function insertAnchor(lines, kind = 'auto') {
  const h1 = lines.findIndex((l) => /^#\s+/.test(l))
  // ① 交接页：紧跟 `> 状态：` 行（h-handoff 探针认这一行，工作行放它下一行）
  for (let i = 0; i < lines.length; i++) {
    if (STATUS_LINE_RE.test(lines[i])) return i + 1
  }
  // ② 卡（或没有状态行）：H1 之后的第一段引用块之后
  if (h1 < 0) return 0
  let i = h1 + 1
  while (i < lines.length && lines[i].trim() === '') i++
  const runStart = i
  while (i < lines.length && /^>\s?/.test(lines[i])) i++
  if (i > runStart) return i
  // ③ 连引用块都没有：H1 之后空一行
  return h1 + 1
}

/** 归档（§4.3 archive）：改弃用了，保留原「下一步」，回传可撤销的原行。 */
export function archiveFields(prev, now = new Date()) {
  const day = today(now)
  const keep = stripReasonPrefix(prev && prev.reason)
  const why = keep ? `用户归档 · ${day} · 原下一步：${keep}` : `用户归档 · ${day}`
  return { status: '弃用了', reason: why, review: (prev && prev.review) || null, reviewed: (prev && prev.reviewed) || null }
}

// ───────────────────────────────── §4 页分类与扫描过滤 ─────────────────────────────────

/** 顶层排除文件（不是项目页）。 */
export const EXCLUDED_NAMES = new Set(['README.md', '索引.md', '模板.md'])

/**
 * 相对路径是否是要扫的项目页（§4.2）。
 * 只收 `记忆库\*.md`（顶层）与 `交接\当前-*.md`；其余交接件（带日期旧件、执行状态更新-*）一律忽略。
 */
export function isPagePath(relPath) {
  const rel = String(relPath || '').replace(/\\/g, '/')
  if (!rel || rel.startsWith('../') || rel.startsWith('/')) return false
  if (!rel.toLowerCase().endsWith('.md')) return false
  const parts = rel.split('/')
  if (parts.length !== 2) return false            // 只要顶层：排除 `归档\` 等子目录
  const [dir, name] = parts
  const base = name.toLowerCase()
  if (EXCLUDED_NAMES.has(name)) return false
  if (base.startsWith('~$')) return false
  if (dir === '记忆库') return true
  if (dir === '交接') return /^当前-.+\.md$/.test(name)
  return false
}

/** 页来源：`card`（记忆库卡）| `handoff`（交接页）。 */
export function pageSource(relPath) {
  return String(relPath).replace(/\\/g, '/').split('/')[0] === '交接' ? 'handoff' : 'card'
}

/** 页面标题：H1 去掉「交接 · / 记忆移交卡：」前缀；取不到就用文件名。 */
export function pageTitle(text, relPath) {
  for (const line of splitLines(text).slice(0, 40)) {
    const m = /^#\s+(.+)$/.exec(line)
    if (!m) continue
    return m[1]
      .replace(/^交接\s*[·:：]\s*/, '')
      .replace(/^记忆移交卡\s*[:：]\s*/, '')
      .replace(/（[^）]*）\s*$/, '')
      .trim()
  }
  const base = String(relPath || '').replace(/\\/g, '/').split('/').pop() || ''
  return base.replace(/\.md$/i, '').replace(/^当前-/, '')
}

/** frontmatter 里的 `status:`（只用于体检的漂移 warn，不参与工作轴）。 */
export function frontmatterStatus(text) {
  const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(String(text))
  if (!m) return null
  const s = /^status\s*:\s*(\S+)/m.exec(m[1])
  return s ? s[1].trim() : null
}

// ───────────────────────────────── §5 详情分区 ─────────────────────────────────

/** 拆 H2 区块：[{title, body}]（H1 与代码块里的 `## ` 不算）。 */
export function sections(text) {
  const lines = splitLines(text)
  const out = []
  let cur = null
  let fence = false
  for (const line of lines) {
    if (/^\s*(```|~~~)/.test(line)) fence = !fence
    if (!fence) {
      const m = /^##\s+(.+)$/.exec(line)
      if (m) {
        cur = { title: m[1].trim(), body: [] }
        out.push(cur)
        continue
      }
    }
    if (cur) cur.body.push(line)
  }
  return out.map((s) => ({ title: s.title, body: s.body.join('\n').trim() }))
}

/**
 * 详情四块（现状 / 决策 / 结论废案 / 指针）——按 SECTION_KEYS 命中，命中即取该 H2 正文。
 * 没命中的块给空串（client 决定不渲染）。
 */
export function digest(text, { maxPerKey = 4000 } = {}) {
  const all = sections(text)
  const out = {}
  for (const { key, label, re } of SECTION_KEYS) {
    const hit = all.filter((s) => re.test(s.title))
    const body = hit.map((s) => `### ${s.title}\n\n${s.body}`).join('\n\n').trim()
    out[key] = { label, body: body.length > maxPerKey ? body.slice(0, maxPerKey) + '\n\n…（已截断）' : body }
  }
  return out
}

// ───────────────────────────────── §6 派生字段（列表行） ─────────────────────────────────

/**
 * 由工作行派生出列表需要的字段（§4.2）。
 * @param {{status:string,reason:string,review:string|null,reviewed:string|null}} w
 */
export function derived(w, now = new Date()) {
  const status = w && w.status ? w.status : null
  const reason = (w && w.reason) || ''
  const next = stripReasonPrefix(reason)
  const stuck = status === '在做' && next === ''
  const age = daysSince((w && w.reviewed) || null, now)
  return {
    status,
    next,
    review: (w && w.review) || null,
    reviewed: (w && w.reviewed) || null,
    stuck,
    overdue: age !== null && age > OVERDUE_DAYS,
    overdueDays: age !== null && age > OVERDUE_DAYS ? age : 0,
  }
}

/**
 * 排序（§4.2）：在做 → 在等 → 其他；同状态按复查日升序（无复查日排后面）；再按更新时间倒序。
 * @param {Array<{status:string|null, review?:string|null, updated?:number}>} pages
 */
export function sortPages(pages, now = new Date()) {
  const rk = (s) => (s in STATUS_RANK ? STATUS_RANK[s] : 9)
  return pages.slice().sort((a, b) => {
    const d = rk(a.status) - rk(b.status)
    if (d !== 0) return d
    const ra = a.review || '9999-12-31'
    const rb = b.review || '9999-12-31'
    if (ra !== rb) return ra < rb ? -1 : 1
    const ua = typeof a.updated === 'number' ? a.updated : 0
    const ub = typeof b.updated === 'number' ? b.updated : 0
    return ub - ua
  })
}

/** 四词计数（统计卡直接吃这个）。 */
export function counts(pages) {
  const out = { 在做: 0, 在等: 0, 做完了: 0, 弃用了: 0, 卡住: 0, 超期: 0, total: 0 }
  for (const p of pages) {
    out.total += 1
    if (p.status in out) out[p.status] += 1
    if (p.stuck) out.卡住 += 1
    if (p.overdue) out.超期 += 1
  }
  return out
}

/** 引用文案（§5.3）——host 只提供路径，文案在 client；这里留一份便于测试与体检复用。 */
export function quoteContinue(relPath) {
  return `@${relPath} 继续这个项目：从「现状 → 下一步」接着干；干完更新工作行与现状。`
}
export function quoteReplan(relPath) {
  return `@${relPath} 重新规划这个项目：**保留**「结论与废案」，只换下一步；干完更新工作行与现状。`
}
export function quoteFallback(relPath, mode) {
  return `读 ${relPath} 接手：${mode === 'replan' ? '重新规划' : '继续'}`
}
