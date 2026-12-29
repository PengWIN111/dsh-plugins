/**
 * h-dsh-git-status · 宿主半边
 *
 * 只做一件事：被点的时候跑一次 `git status --porcelain -z`，回一个 JSON。
 * 自建 exact route（webServer.register，前缀 /api/gitstatus）。
 *
 * 两条硬纪律（本机实测，违反即静默失败）：
 *  ① git 的输出必须重定向到**文件 fd**，绝不用默认 pipe —— 沙箱/受限令牌下以 pipe 捕获子进程输出
 *     会 EPERM（status=null / stdout=undefined）。
 *  ② 绝不用 `process.cwd()` 推工作区 —— 宿主进程的 cwd 不一定是工作区目录。
 *
 * 安全边界：
 *  ① 固定仓列表：只查插件自己解析出的仓，**不接受调用方传仓路径**；
 *  ② 只读：只跑 `git status`，不 stage / 不 commit / 不写任何文件；
 *  ③ 限并发 / 防重入：同一时刻只允许一次快照在跑，后来的请求复用同一次结果；
 *  ④ 响应不泄露多余的绝对路径：只回仓根（用于草稿文本）＋显示文本。
 *  ⇒ 升级条件（评审设定）：若将来 handler 允许自选仓路径 / 返回文件内容 / 执行写操作，
 *     或被 Host 以更高权限调用，则按**阻断**重新处理。
 */

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'

import { createGitAddGuard } from './git-add-guard.js'

/** 跨站守卫：浏览器对同源 POST 也会带 Origin，故只认回环主机名；无 Origin（curl/同源 GET）放行 */
function originAllowed(req) {
  const o = req.headers && req.headers.origin
  if (!o) return true
  try { const h = new URL(o).hostname; return h === '127.0.0.1' || h === 'localhost' || h === '::1' || h === '[::1]' }
  catch { return false }
}

/**
 * git add 守卫自己的日志落点：`~\.dsh\state\h-dsh-git-status\guard.log`
 * （2026-11-03 口径：写**本插件自己的** state 目录，不跨插件耦合；
 *   原有字段逐字相同，2026-11-04 起追加 `at` 时间戳；判官两态都认）。
 */
export function guardLogPath() {
  const home = process.env.DSH_HOME || path.join(os.homedir(), '.dsh')
  return path.join(home, 'state', 'h-dsh-git-status', 'guard.log')
}

/** 同步 append 一行 JSON；**永不抛**（写不了日志不许影响业务）。 */
function logGuardLine(entry) {
  try {
    const file = guardLogPath()
    fs.mkdirSync(path.dirname(file), { recursive: true })
    // 追加 `at`（ISO 8601）：判官据此精确比较，不再退到文件 mtime；已有 at 的行原样保留。
    const row = entry && Object.prototype.hasOwnProperty.call(entry, 'at') ? entry : { at: new Date().toISOString(), ...entry }
    fs.appendFileSync(file, JSON.stringify(row) + '\n', 'utf8')
  } catch (e) { /* 日志失败不许影响业务 */ }
}

export const name = 'h-dsh-git-status'
export const inject = ['webServer', 'tools']

const ROUTE = '/api/gitstatus'
const MAX_FILES = 200
const REPO_TIMEOUT_MS = 8000
const LIST_TTL_MS = 30000   // 固定仓列表的缓存时长（**不是**状态缓存：状态每次请求现跑）
const STATUS_TTL_MS = 2000  // 同一快照的最小复用间隔（并发合并的兜底）

export function apply(ctx) {
  const { webServer } = ctx

  // ---------- git add 硬约束（2026-11-03 从 superagent 插件剥离而来）----------
  // 规则本体见 `lib/git-add-guard.js`（判定核心与 `工具\hooks\git-add-guard.cjs` 逐字同构）。
  // 登记 seam 是 `ctx.tools.guard(fn)`：同步、返回字符串即拒、`undefined` 放行、单调不可 force-allow。
  // 装不上只 warn：这条约束坏了不能把整个插件（连带未提交角标）拖下水。
  const warn = (msg) => {
    try {
      if (typeof ctx?.logger?.warn === 'function') ctx.logger.warn(`[git-status] ${msg}`)
      else console.warn(`[git-status] ${msg}`)
    } catch (e) { /* 日志失败不影响插件 */ }
  }

  ctx.effect(() => {
    let gitAddGuard = null
    /** 只在「拦了」或「读不懂 ⇒ fail-open」时落一行 guard.log；正常放行不刷。 */
    const onGuardDecision = (d) => {
      if (d.action !== 'deny' && d.unreadable !== true) return
      logGuardLine(gitAddGuard.describe())
    }
    let dispose = null
    try {
      // ⚠ `.install(` 必须紧邻构造行：`工具\hooks\git-add-guard.cjs` 的 `--native-probe` /
      //   `--check` 用「createGitAddGuard 之后 800 字符内出现 .install(」判「已接线」；
      //   把 onDecision 内联进构造调用会把距离撑长而**被漏检**（window 已由 300 放宽到 800）。
      gitAddGuard = createGitAddGuard({ mode: 'deny', onDecision: onGuardDecision, logger: warn })
      dispose = gitAddGuard.install(ctx.tools)
      logGuardLine({ event: 'native-guard', guard: 'git-add', action: 'install', ok: true, mode: gitAddGuard.mode })
    } catch (err) {
      warn(`原生 guard 装不上（git add 约束将不生效）：${err && err.message ? err.message : String(err)}`)
      logGuardLine({ event: 'native-guard', guard: 'git-add', action: 'install', ok: false, message: String(err && err.message ? err.message : err) })
    }
    return () => {
      try { if (typeof dispose === 'function') dispose() } catch (e) { /* 宿主可能已先收走 */ }
    }
  }, 'git-status: git-add guard')

  // ---------- 固定仓列表 ----------
  let repoCache = { at: 0, repos: [] }

  // 工作区根：官方 workspaceRegistry 优先（绝不用 cwd），环境变量兜底。
  function workspaceRoots() {
    const out = []
    try {
      const wr = ctx.get('workspaceRegistry')
      if (wr && typeof wr.list === 'function') {
        const list = wr.list()
        if (Array.isArray(list)) {
          for (const w of list) {
            let p = w && typeof w.path === 'string' ? w.path : ''
            // 2026-12-29: 当前 workspace 记录不带 path（只有 defaultEnvironmentId），
            // 真实目录要用官方 environments.mainDirectory(envId) 取；w.path 仅作旧数据兜底。
            if (!p && w && w.defaultEnvironmentId) {
              try {
                const envs = wr.environments
                if (envs && typeof envs.mainDirectory === 'function') {
                  const dir = envs.mainDirectory(w.defaultEnvironmentId)
                  if (typeof dir === 'string' && dir) p = dir
                }
              } catch (e) { /* 单个环境取不到 → 继续下一个工作区 */ }
            }
            if (p) out.push(path.resolve(p))
          }
        }
      }
    } catch (e) { /* 服务缺失 → 走环境变量 */ }
    if (out.length === 0) {
      for (const k of ['DSH_WORKSPACE', 'DSH_WORKSPACE_ROOT']) {
        const v = process.env[k]
        if (typeof v === 'string' && v) out.push(path.resolve(v))
      }
    }
    return out
  }

  function listRepos() {
    const now = Date.now()
    if (now - repoCache.at < LIST_TTL_MS) return repoCache.repos
    const repos = []
    const seen = new Set()
    const isRepo = (root) => {
      // 只报真 git 仓：worktree／submodule 用 `.git` 文件，普通仓用 `.git` 目录，两种都认
      try { fs.statSync(path.join(root, '.git')); return true } catch (e) { return false }
    }
    const push = (root, label) => {
      let key = ''
      try { key = path.resolve(root).toLowerCase() } catch (e) { return }
      if (seen.has(key)) return
      if (!isRepo(root)) return          // 非 git 工作区不报（workspaceRegistry 里常有多个非仓工作区）
      seen.add(key)
      repos.push({ id: label === '.dsh' ? 'dsh-home' : 'workspace-' + repos.length, label: label || path.basename(root), root: path.resolve(root) })
    }
    for (const ws of workspaceRoots()) {
      let label = ''
      try { label = path.basename(ws) } catch (e) { label = ws }
      push(ws, label)
    }
    const home = process.env.USERPROFILE || os.homedir() || ''
    if (home) push(path.join(home, '.dsh'), '.dsh')
    repoCache = { at: now, repos }
    return repos
  }

  // ---------- git：只读 + fd 重定向 ----------
  // ⚠ 与 DSH 生态其它 git 包装脚本同写法：stdout/stderr 指向文件 fd，绝不用默认 pipe。
  //   插件进程与沙箱化的 agent 命令不同，但这条写法已被本机实测钉死，不做「可能不需要」的假设。
  let SEQ = 0
  const scratchDir = path.join(os.tmpdir(), 'h-dsh-git-status')

  function gitBuf(args, cwd, timeoutMs) {
    return new Promise((resolve) => {
      let fdO = -1
      let fdE = -1
      let o = ''
      let e = ''
      try {
        fs.mkdirSync(scratchDir, { recursive: true })
        const tag = `${process.pid}-${SEQ++}`
        o = path.join(scratchDir, `out-${tag}.bin`)
        e = path.join(scratchDir, `err-${tag}.txt`)
        fdO = fs.openSync(o, 'w')
        fdE = fs.openSync(e, 'w')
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
            GIT_OPTIONAL_LOCKS: '0',              // 只读探查：不抢 index.lock
            GIT_TERMINAL_PROMPT: '0',
            GIT_PAGER: 'cat',
            GIT_CONFIG_COUNT: '1',
            GIT_CONFIG_KEY_0: 'core.quotepath',
            GIT_CONFIG_VALUE_0: 'false',
          }),
        })
      } catch (err) {
        try { fs.closeSync(fdO) } catch (x) { /* ignore */ }
        try { fs.closeSync(fdE) } catch (x) { /* ignore */ }
        try { fs.rmSync(o, { force: true }) } catch (x) { /* ignore */ }
        try { fs.rmSync(e, { force: true }) } catch (x) { /* ignore */ }
        return resolve({ status: null, out: Buffer.alloc(0), err: '', error: err })
      }
      let settled = false
      const finish = (status, error) => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        try { fs.closeSync(fdO) } catch (x) { /* ignore */ }
        try { fs.closeSync(fdE) } catch (x) { /* ignore */ }
        let out = Buffer.alloc(0)
        let err = ''
        try { out = fs.readFileSync(o) } catch (x) { /* ignore */ }
        try { err = fs.readFileSync(e, 'utf8') } catch (x) { /* ignore */ }
        try { fs.rmSync(o, { force: true }) } catch (x) { /* ignore */ }
        try { fs.rmSync(e, { force: true }) } catch (x) { /* ignore */ }
        resolve({ status, out, err, error })
      }
      const timer = setTimeout(() => {
        try { child.kill() } catch (x) { /* ignore */ }
        finish(null, new Error('timeout'))
      }, timeoutMs)
      child.on('error', (err) => finish(null, err))
      child.on('close', (code) => finish(code, undefined))
    })
  }

  // ---------- `-z` 记录解析（不是把非 -z 原始行照抄） ----------
  const RENAME_CODES = new Set(['R', 'C'])
  const CONTROL_RE = /[\u0000-\u001f]/g
  const clean = (s) => String(s).replace(CONTROL_RE, '?')

  /**
   * @param {Buffer} buf - `git status --porcelain -z` 的 stdout
   * @returns {{total:number, files:string[]}}
   * 记录形态：每条 = `XY <path>`，NUL 分隔；XY 含 R/C 时**下一条记录是原路径**（无 XY），
   * 故「状态条目数 = 带 XY 的记录数」，与 `git status --porcelain`（非 -z）的**行数**不同：
   * 已 stage 的 `git mv` 是 1 行却 2 个路径；未 stage 的 fs 改名是 2 行却 1 次改名。
   */
  function parsePorcelainZ(buf) {
    const parts = buf.toString('utf8').split('\u0000')
    const files = []
    let total = 0
    for (let i = 0; i < parts.length; i++) {
      const rec = parts[i]
      if (rec === '') continue
      const code = rec.slice(0, 2)
      const p1 = rec.slice(3)
      // XY 含 R/C ⇒ 紧接着那一条是原路径，跳过（不计数、不进列表）
      const isRename = RENAME_CODES.has(code[0]) || RENAME_CODES.has(code[1])
      if (isRename) i += 1
      total += 1
      if (files.length < MAX_FILES) files.push(clean(code + ' ' + p1))
    }
    return { total, files }
  }

  async function snapshotRepo(repo) {
    let st = null
    try { st = fs.statSync(repo.root) } catch (e) { st = null }
    if (!st || !st.isDirectory()) {
      return { id: repo.id, label: repo.label, root: repo.root, dirty: -1, files: [], error: '目录不存在' }
    }
    const started = Date.now()
    const r = await gitBuf(['status', '--porcelain', '-z', '--untracked-files=all'], repo.root, REPO_TIMEOUT_MS)
    if (r.error) {
      const why = r.error.message === 'timeout' ? `git 超时（>${REPO_TIMEOUT_MS}ms）` : '无法启动 git: ' + String(r.error.code || r.error.message)
      return { id: repo.id, label: repo.label, root: repo.root, dirty: -1, files: [], error: why }
    }
    if (r.status !== 0) {
      const msg = String(r.err || '').trim().split('\n').filter(Boolean).slice(-1)[0] || ''
      const why = /not a git repository/i.test(msg) ? '不是 git 仓库（或不是仓根）' : (msg || ('git status 退出码 ' + String(r.status)))
      return { id: repo.id, label: repo.label, root: repo.root, dirty: -1, files: [], error: why.slice(0, 200) }
    }
    const parsed = parsePorcelainZ(r.out)
    return {
      id: repo.id,
      label: repo.label,
      root: repo.root,
      dirty: parsed.total,
      files: parsed.files,
      truncated: parsed.total > parsed.files.length,
      ms: Date.now() - started,
    }
  }

  // ---------- 限并发 / 防重入（加固 ③） ----------
  let inFlight = null
  let last = null

  async function buildSnapshot() {
    const repos = listRepos()
    const out = []
    for (const repo of repos) out.push(await snapshotRepo(repo))   // 串行：不并发起多个 git
    const total = out.reduce((n, r) => n + (r.dirty > 0 ? r.dirty : 0), 0)
    const failed = out.filter((r) => r.dirty < 0).length
    return { at: Date.now(), total, failed, repos: out }
  }

  function getSnapshot() {
    if (inFlight) return inFlight
    if (last && Date.now() - last.at < STATUS_TTL_MS) return Promise.resolve(last)
    inFlight = buildSnapshot()
      .then((snap) => { last = snap; return snap })
      .catch((err) => ({ at: Date.now(), total: -1, failed: 1, repos: [], error: String((err && err.message) || err) }))
      .finally(() => { inFlight = null })
    return inFlight
  }

  // ---------- 路由 ----------
  const send = (res, code, obj) => {
    res.writeHead(code, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    })
    res.end(JSON.stringify(obj))
  }

  const handleStatus = async (req, res) => {
    if (!originAllowed(req)) return send(res, 403, { error: 'cross-origin request rejected' })
    try {
      if (req.method !== 'GET') return send(res, 405, { error: 'method not allowed' })
      const snap = await getSnapshot()
      send(res, 200, snap)
    } catch (err) {
      send(res, 500, { error: String((err && err.message) || err) })
    }
  }

  ctx.effect(() => webServer.register({ kind: 'exact', path: ROUTE, handler: handleStatus }), 'git-status: status route')
}
