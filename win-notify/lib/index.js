import { defineTool } from '@deepseek-ai/dsh-tools'
import path from 'node:path'
import fs from 'node:fs'
import { fileURLToPath } from 'node:url'

/** 跨站守卫：浏览器对同源 POST 也会带 Origin，故只认回环主机名；无 Origin（curl/同源 GET）放行 */
function originAllowed(req) {
  const o = req.headers && req.headers.origin
  if (!o) return true
  try { const h = new URL(o).hostname; return h === '127.0.0.1' || h === 'localhost' || h === '::1' || h === '[::1]' }
  catch { return false }
}

export const name = 'h-dsh-notify'

// 插件自带脚本目录：<插件包>/scripts（随包发布，装上即可用，不依赖任何工作区布局）。
// 旧布局（<工作区>\scripts\win-notify\）只作为历史兼容的回退。
const pluginRoot = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
const bundledScripts = path.join(pluginRoot, 'scripts')
export const inject = ['webServer', 'subprocess', 'tools']

export function apply(ctx) {
  const { webServer, subprocess, tools } = ctx

  // ⚠ 纪律（2026-09-26 C 段实测结论，勿回退）：**禁止**用「进程 cwd」推导工作区/资源路径。
  // 旧代码里的 process.cwd 调用已全部删除，本节只留纪律说明（源码内不再出现该调用）。
  // 桌面端 app 的 cwd ＝ ~\.dsh\profiles\desktop，旧实现的
  //   -File <cwd>\scripts\win-notify\notify.ps1
  // 指向不存在的脚本 ⇒ exitCode=4294770688（-196608 的无符号 32 位），通知根本没走到发送。
  // 现主链路＝「宿主入队 → 渲染器 Web Notification → 回执」，零文件路径依赖；
  // 只有「旧通道兜底」（state.legacy）才需要脚本路径，且用官方 workspaceRegistry 解析。

  // 内存状态：默认开启 + 自动模式 + 提问/权限/出错提醒 + Reminder 音效 + 点击通知抬窗口
  const state = { enabled: true, auto: true, ask: true, approval: true, error: true, sound: 'Reminder', legacy: false, focus: true }
  let lastAuto = 0
  let lastAsk = 0
  let lastApproval = 0
  let lastErrorAt = 0
  let lastErrorCode = ''
  const pendingApprovals = new Map()

  // ---------- 待发队列（宿主 → 渲染器；客户端半身轮询取走并回执） ----------
  const QUEUE_MAX = 50               // 超限丢最旧
  const ITEM_TTL_MS = 5 * 60 * 1000  // 无人取走的条目 5 分钟后丢弃
  const ACK_TIMEOUT_MS = 4000        // 渲染器侧 2.5s 内不定论即回 shown:false，留 1.5s 余量
  const CLIENT_ALIVE_MS = 5000       // 最近一次轮询落在此窗口内 ＝ 客户端在线
  const pending = new Map()          // id -> { id, title, message, sound, ts }
  const waiters = new Map()          // id -> { resolve, timer }
  let seq = 0
  let lastPollAt = 0
  let clientInfo = { seen: false, permission: 'unknown', hasApi: null, at: 0 }
  const stats = { queued: 0, acked: 0, failed: 0, timeouts: 0, legacy: 0, focusCalls: 0, focusOk: 0 }
  let focusLast = { at: 0, ok: false, il: '', note: '', ms: 0 }

  function newId() { seq += 1; return Date.now().toString(36) + '-' + seq }

  // subprocess 的收集式输出必须经 handle.collected[which].readFrom(0) 读：
  // 本机实测 outcome.stdout 恒为空（notify.ps1 与 register-aumid.ps1 都有输出却读不到），
  // 只读 outcome.stdout 会把「通知已上屏」误判成「未上屏」——写法与 seedream 插件一致。
  function readCollected(handle, which) {
    try {
      const r = handle && handle.collected && handle.collected[which]
      if (!r || typeof r.readFrom !== 'function') return ''
      const got = r.readFrom(0)
      if (typeof got === 'string') return got
      if (got && typeof got.text === 'string') return got.text
      if (got && got.bytes !== undefined) return Buffer.from(got.bytes).toString('utf8')
      return String(got === undefined || got === null ? '' : got)
    } catch (e) {
      return ''
    }
  }

  function dropPending(id, reason) {
    pending.delete(id)
    const w = waiters.get(id)
    if (w) {
      clearTimeout(w.timer)
      waiters.delete(id)
      w.resolve({ shown: false, reason: String(reason || '') })
    }
  }

  function enqueue(item) {
    pending.set(item.id, item)
    if (pending.size > QUEUE_MAX) {
      const oldest = pending.keys().next()
      if (!oldest.done) dropPending(oldest.value, '队列溢出')
    }
    return item.id
  }

  function reapQueue() {
    const now = Date.now()
    for (const [id, it] of pending) {
      if (now - it.ts > ITEM_TTL_MS) dropPending(id, '过期未取走')
    }
  }
  const reaper = setInterval(reapQueue, 30000)
  if (reaper && typeof reaper.unref === 'function') reaper.unref()

  function waitForAck(id, timeoutMs) {
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        waiters.delete(id)
        pending.delete(id)
        stats.timeouts += 1
        resolve({ shown: false, reason: 'timeout' })
      }, timeoutMs)
      waiters.set(id, { resolve, timer })
    })
  }

  function settle(id, shown, reason) {
    const ok = shown === true
    const w = waiters.get(id)
    if (w) {
      clearTimeout(w.timer)
      waiters.delete(id)
      w.resolve({ shown: ok, reason: String(reason || '') })
    }
    if (ok) stats.acked += 1
    else stats.failed += 1
    pending.delete(id)
  }

  // ---------- 工作区根：官方 workspaceRegistry 优先（绝不用 cwd），环境变量兜底 ----------
  function resolveWorkspaceRoot() {
    try {
      const wr = ctx.get('workspaceRegistry')
      if (wr && typeof wr.list === 'function') {
        const list = wr.list()
        if (Array.isArray(list)) {
          for (const w of list) {
            if (w && typeof w.path === 'string' && w.path) return w.path
          }
        }
      }
    } catch (e) { /* 服务缺失 → 退环境变量 */ }
    const env = process.env.DSH_WORKSPACE || process.env.DSH_WORKSPACE_ROOT || ''
    return typeof env === 'string' ? env : ''
  }

  // ---------- 脚本目录解析：插件自带优先，回退旧工作区布局 ----------
  // 发布版自带 scripts/（与插件同包）⇒ 任何人装上就能用旧通道；只有本机历史布局才走回退。
  function resolveScriptsDir() {
    if (fs.existsSync(path.join(bundledScripts, 'notify.ps1'))) return bundledScripts
    const root = resolveWorkspaceRoot()
    return root ? path.join(root, 'scripts', 'win-notify') : ''
  }

  // ---------- 旧通道兜底（opt-in）：仅 state.legacy 为真时使用 ----------
  // 保留原因：窗口关闭即进程退出（C 段实测壳内无 Tray），渲染器轮询随之中断，
  // 那时只有 PowerShell 通道能响。但桌面端该通道**只能降级为气球通知**（toastOk=False），
  // 所以默认关闭、由用户在设置页显式开启。
  async function fireLegacy(item, why) {
    const root = resolveWorkspaceRoot()
    const scriptsDir = resolveScriptsDir()
    if (!scriptsDir) return { sent: false, note: '旧通道不可用：既无打包脚本也解析不到工作区根（' + why + '）' }
    const script = path.join(scriptsDir, 'notify.ps1')
    try {
      // 直接调 Windows PowerShell 5.1：notify.ps1 在 5.1 宿主下单进程内联 WinRT Toast
      // （不再经历 pwsh7 冷启动 + 5.1 子进程双进程），通知出现 ~4s -> ~0.6s。
      const exe = 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe'
      const handle = subprocess.spawn({
        argv: [
          exe, '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script,
          '-Title', String(item.title || '任务完成'),
          '-Message', String(item.message || ''),
          '-Sound', String(item.sound || 'Reminder'),
        ],
        cwd: root || pluginRoot,
        stdio: {
          stdin: 'ignore',
          stdout: { maxBytes: 2048 },
          stderr: { maxBytes: 2048 },
        },
        graceMs: 15000,
      })
      const outcome = await handle.done
      const stdoutText = readCollected(handle, 'stdout') || String(outcome.stdout || '')
      const stderrText = readCollected(handle, 'stderr') || String(outcome.stderr || '')
      try {
        const out = stdoutText.trim()
        const err = stderrText.trim()
        if (out) console.log('[win-notify] legacy-out: ' + out.replace(/\s*\n\s*/g, ' | '))
        if (err) console.log('[win-notify] legacy-err: ' + err.replace(/\s*\n\s*/g, ' | '))
      } catch (e) { /* ignore */ }
      stats.legacy += 1
      // notify.ps1 无论 Toast 成败都 exit 0（结果只写在 stdout），必须解析结果令牌，
      // 否则「已发送 ✅」是假阳性（2026-09-24 实测：exitCode=0 但内联 Toast 报 0x80073D54）。
      const m = /toastOk=(True|False)/.exec(stdoutText)
      if (m && m[1] === 'True') return { sent: true, note: '旧通道已上屏（' + why + '）' }
      if (/balloon=True/.test(stdoutText)) return { sent: true, note: '旧通道降级为气球通知（' + why + '）' }
      return { sent: false, note: '旧通道也未上屏（' + (m ? 'toastOk=' + m[1] : 'exitCode=' + String(outcome.exitCode)) + '；' + why + '）' }
    } catch (e) {
      return { sent: false, note: '旧通道失败：' + String((e && e.message) || e) + '（' + why + '）' }
    }
  }

  // ---------- 点击通知 → 把桌面端窗口抬到最前（宿主侧 Win32） ----------
  // 为什么必须走宿主：渲染器的 window.focus() 抢不到前台（2026-09-26 实测 hasFocus=false、
  // visibility=hidden），而渲染器暴露面（window.dshDesktop）里**没有任何聚焦/抬窗口能力**
  // （只有 browser / keyboard / shortcuts / updates 四组）。宿主用 PowerShell 调 user32 完成：
  // ShowWindow(SW_RESTORE) → SetForegroundWindow → 失败则 SetWindowPos(TOPMOST→NOTOPMOST) 抬 Z 序
  // → FlashWindowEx 闪任务栏。
  // ⚠ 前提（实测）：宿主进程须为 **Medium 完整性**。沙箱化的 agent 命令是 Low（S-1-16-4096），
  //    会被 UIPI 拦下（SetWindowPos=False、前台也抢不到）；插件由宿主 spawn，不经那条降权通道。
  //    Medium 下实测：真后台（记事本占前台）也能 SetForegroundWindow=True 且窗口回到最前。
  // 窗口匹配针：默认 'DeepSeek Harness'（改名/换发行版可用 DSH_WNOTIFY_FOCUS_MATCH 覆盖）。
  const FOCUS_MATCH = process.env.DSH_WNOTIFY_FOCUS_MATCH || 'DeepSeek Harness'

  function buildFocusScript() {
    const needle = String(FOCUS_MATCH).replace(/'/g, "''")
    return `
$ErrorActionPreference='SilentlyContinue'
Add-Type -Namespace W -Name U -MemberDefinition @'
public delegate bool EnumWindowsProc(System.IntPtr hWnd, System.IntPtr lParam);
[DllImport("kernel32.dll", SetLastError=true)] public static extern IntPtr OpenProcess(uint access, bool inherit, int pid);
[DllImport("kernel32.dll", SetLastError=true)] public static extern bool CloseHandle(IntPtr h);
[DllImport("advapi32.dll", SetLastError=true)] public static extern bool OpenProcessToken(IntPtr p, uint access, out IntPtr tok);
[DllImport("advapi32.dll", SetLastError=true)] public static extern bool GetTokenInformation(IntPtr tok, int cls, IntPtr buf, int len, out int ret);
[DllImport("advapi32.dll", SetLastError=true)] public static extern IntPtr GetSidSubAuthority(IntPtr sid, uint idx);
[DllImport("advapi32.dll", SetLastError=true)] public static extern IntPtr GetSidSubAuthorityCount(IntPtr sid);
[DllImport("user32.dll")] public static extern bool EnumWindows(EnumWindowsProc cb, IntPtr lParam);
[DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
[DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
[DllImport("user32.dll")] public static extern int GetWindowTextLength(IntPtr h);
[DllImport("user32.dll")] public static extern int GetWindowText(IntPtr h, System.Text.StringBuilder s, int max);
[DllImport("user32.dll", SetLastError=true)] public static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int cx, int cy, uint flags);
[DllImport("user32.dll", SetLastError=true)] public static extern bool SetForegroundWindow(IntPtr h);
[DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
[DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int n);
[DllImport("user32.dll")] public static extern bool FlashWindowEx(ref FLASHWINFO f);
public struct FLASHWINFO { public uint cbSize; public IntPtr hwnd; public uint dwFlags; public uint uCount; public uint dwTimeout; }
'@
$IL = @{ 0 = 'Untrusted'; 4096 = 'Low'; 8192 = 'Medium'; 12288 = 'High'; 16384 = 'System' }
function Get-IL([int]$procId) {
  $h = [W.U]::OpenProcess(4096, $false, $procId)
  if ($h -eq [IntPtr]::Zero) { return 'unknown' }
  try {
    $tok = [IntPtr]::Zero
    if (-not [W.U]::OpenProcessToken($h, 8, [ref]$tok)) { return 'unknown' }
    try {
      $len = 0
      [W.U]::GetTokenInformation($tok, 25, [IntPtr]::Zero, 0, [ref]$len) | Out-Null
      $buf = [System.Runtime.InteropServices.Marshal]::AllocHGlobal($len)
      try {
        [W.U]::GetTokenInformation($tok, 25, $buf, $len, [ref]$len) | Out-Null
        $sid = [System.Runtime.InteropServices.Marshal]::ReadIntPtr($buf)
        $cnt = [System.Runtime.InteropServices.Marshal]::ReadByte([W.U]::GetSidSubAuthorityCount($sid))
        $rid = [System.Runtime.InteropServices.Marshal]::ReadInt32([W.U]::GetSidSubAuthority($sid, [uint32]($cnt - 1)))
        $n = $IL[[int]$rid]
        if (-not $n) { $n = 'RID=' + $rid }
        return $n
      } finally { [System.Runtime.InteropServices.Marshal]::FreeHGlobal($buf) }
    } finally { [W.U]::CloseHandle($tok) | Out-Null }
  } finally { [W.U]::CloseHandle($h) | Out-Null }
}
$needle = '${needle}'
$script:hit = $null
$cb = [W.U+EnumWindowsProc]{
  param([IntPtr]$hwnd, [IntPtr]$lp)
  if ([W.U]::IsWindowVisible($hwnd)) {
    $len = [W.U]::GetWindowTextLength($hwnd)
    if ($len -gt 0) {
      $sb = New-Object System.Text.StringBuilder ($len + 2)
      [W.U]::GetWindowText($hwnd, $sb, $sb.Capacity) | Out-Null
      $t = $sb.ToString()
      if ($t.Contains($needle) -and -not $t.StartsWith('Developer Tools')) { $script:hit = [pscustomobject]@{ Hwnd = $hwnd; Title = $t } }
    }
  }
  return $true
}
[W.U]::EnumWindows($cb, [IntPtr]::Zero) | Out-Null
$il = Get-IL $PID
if ($null -eq $script:hit) { 'WN_TOKENS il=' + $il + ' focus=no-window setfg=False setpos=False'; exit 0 }
$h = $script:hit.Hwnd
[W.U]::ShowWindow($h, 9) | Out-Null
$setfg = [W.U]::SetForegroundWindow($h)
Start-Sleep -Milliseconds 80
$fg = ([W.U]::GetForegroundWindow() -eq $h)
$setpos = $false
if (-not $fg) {
  $setpos = [W.U]::SetWindowPos($h, [IntPtr](-1), 0, 0, 0, 0, 67)
  Start-Sleep -Milliseconds 120
  [W.U]::SetWindowPos($h, [IntPtr](-2), 0, 0, 0, 0, 67) | Out-Null
  [void][W.U]::SetForegroundWindow($h)
  Start-Sleep -Milliseconds 120
  $fg = ([W.U]::GetForegroundWindow() -eq $h)
}
$fi = New-Object W.U+FLASHWINFO
$fi.cbSize = [uint32][System.Runtime.InteropServices.Marshal]::SizeOf($fi)
$fi.hwnd = $h; $fi.dwFlags = 3; $fi.uCount = 3; $fi.dwTimeout = 0
[void][W.U]::FlashWindowEx([ref]$fi)
$mode = 'fail'
if ($fg) { $mode = 'fg' } elseif ($setpos) { $mode = 'raise' }
'WN_TOKENS il=' + $il + ' focus=' + $mode + ' setfg=' + $setfg + ' setpos=' + $setpos
`
  }

  // 官方 subprocess.spawn 的请求必须**完全显式**，cwd 是必填项（dsh-subprocess README：
  // "the program and arguments, the working directory, one stdio disposition per stream, ..."）。
  // 缺 cwd 会在校验里抛 "Cannot read properties of undefined (reading 'includes')"（2026-09-26 实测）。
  // 聚焦脚本走 -EncodedCommand、不依赖工作目录，这里只需给一个确定存在的绝对目录。
  function focusDir() {
    const root = resolveWorkspaceRoot()
    if (root) return root
    return process.env.USERPROFILE || process.env.TEMP || 'C:\\'
  }

  async function focusAppWindow() {
    const t0 = Date.now()
    stats.focusCalls += 1
    if (state.focus !== true) {
      const note = '已关闭（设置 → 系统通知 → 「点击通知时把窗口调到最前」）'
      focusLast = { at: Date.now(), ok: false, il: '', note: note, ms: 0 }
      return { ok: false, il: '', note: note, ms: 0 }
    }
    try {
      const exe = 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe'
      const encoded = Buffer.from(buildFocusScript(), 'utf16le').toString('base64')
      const handle = subprocess.spawn({
        argv: [exe, '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded],
        cwd: focusDir(),
        stdio: {
          stdin: 'ignore',
          stdout: { maxBytes: 4096 },
          stderr: { maxBytes: 4096 },
        },
        graceMs: 10000,
      })
      const outcome = await handle.done
      const out = (readCollected(handle, 'stdout') || String(outcome.stdout || '')).trim()
      const ms = Date.now() - t0
      const m = /WN_TOKENS il=(\S+) focus=(\S+) setfg=(\S+) setpos=(\S+)/.exec(out)
      if (!m) {
        const note = '未解析到结果令牌（' + (out || 'exitCode=' + String(outcome.exitCode)) + '）'
        focusLast = { at: Date.now(), ok: false, il: '', note: note, ms: ms }
        return { ok: false, il: '', note: note, ms: ms }
      }
      const il = m[1]
      const mode = m[2]
      const ok = mode === 'fg' || mode === 'raise'
      if (ok) stats.focusOk += 1
      let note
      if (mode === 'fg') note = '已聚焦并把窗口调到最前（IL=' + il + '）'
      else if (mode === 'raise') note = '已把窗口抬到最前，但未抢到键盘焦点（IL=' + il + '）'
      else if (mode === 'no-window') note = '没找到桌面端窗口（匹配针 "' + FOCUS_MATCH + '"，可用 DSH_WNOTIFY_FOCUS_MATCH 覆盖）'
      else note = '聚焦失败（IL=' + il + (il === 'Low' || il === 'Untrusted' ? '；沙箱降权导致 UIPI 拦截，须从宿主进程派生才有效' : '') + '）'
      focusLast = { at: Date.now(), ok: ok, il: il, note: note, ms: ms }
      console.log('[win-notify] focus: ' + note + ' setfg=' + m[3] + ' setpos=' + m[4] + ' ms=' + ms)
      return { ok: ok, il: il, note: note, ms: ms }
    } catch (e) {
      const ms = Date.now() - t0
      let spot = ''
      try {
        const lines = String((e && e.stack) || '').split('\n')
        if (lines.length > 1) spot = '@' + lines[1].trim().replace(/^at\s+/, '').replace(/\s*\(.*$/, '')
      } catch (e2) { /* ignore */ }
      const note = '聚焦调用失败：' + String((e && e.message) || e) + spot
      focusLast = { at: Date.now(), ok: false, il: '', note: note, ms: ms }
      return { ok: false, il: '', note: note, ms: ms }
    }
  }

  // ---------- 通知主链路：入队 → 等渲染器回执（sent:true 只在拿到回执后给） ----------
  async function fireNotify(title, message, sound) {
    if (!state.enabled) return { sent: false, note: '系统通知已关闭（可在 设置 → 系统通知 中开启）' }
    const item = {
      id: newId(),
      title: String(title || '任务完成'),
      message: String(message || ''),
      sound: String(sound || state.sound || 'Reminder'),
      ts: Date.now(),
    }
    const clientAlive = (Date.now() - lastPollAt) < CLIENT_ALIVE_MS

    if (clientAlive) {
      enqueue(item)
      stats.queued += 1
      const r = await waitForAck(item.id, ACK_TIMEOUT_MS)
      if (r.shown) return { sent: true, note: '已上屏（渲染器回执：' + (r.reason || 'onshow') + '）' }
      const detail = r.reason === 'timeout' ? '渲染器回执超时 ' + ACK_TIMEOUT_MS + 'ms' : '渲染器上报未上屏（' + r.reason + '）'
      const banner = /^(permission-|no-api|ctor:)/.test(String(r.reason || ''))
      if (state.legacy) return await fireLegacy(item, detail)
      if (banner) return { sent: false, note: '系统通知不可用，已降级为应用内横幅（' + r.reason + '）' }
      return { sent: false, note: detail + '；窗口是否已关闭？' }
    }

    // 没有客户端在轮询（窗口关着 / 客户端半身未加载）→ 旧通道或补弹
    if (state.legacy) return await fireLegacy(item, '渲染器未轮询')
    enqueue(item)
    stats.queued += 1
    return { sent: false, note: '客户端未轮询（窗口未开）；已入队，窗口打开后补弹（5 分钟内有效）' }
  }

  function readBody(req, maxChars) {
    return new Promise((resolve, reject) => {
      const chunks = []
      let total = 0
      let done = false
      try { req.setEncoding('utf8') } catch (e) { /* ignore */ }
      req.on('data', (chunk) => {
        if (done) return
        total += chunk.length
        if (total > maxChars) {
          done = true
          reject(new Error('请求体过大'))
          try { req.destroy() } catch (e) { /* ignore */ }
          return
        }
        chunks.push(chunk)
      })
      req.on('end', () => { if (!done) { done = true; resolve(chunks.join('')) } })
      req.on('error', (err) => { if (!done) { done = true; reject(err) } })
    })
  }

  const send = (res, code, obj) => {
    res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' })
    res.end(JSON.stringify(obj))
  }

  const stateView = () => ({
    enabled: state.enabled,
    auto: state.auto,
    ask: state.ask,
    approval: state.approval,
    error: state.error,
    sound: state.sound,
    legacy: state.legacy,
    focus: state.focus === true,
    focusLast: { at: focusLast.at, ok: focusLast.ok, il: focusLast.il, note: focusLast.note, ms: focusLast.ms },
    pending: pending.size,
    client: { seen: clientInfo.seen, permission: clientInfo.permission, hasApi: clientInfo.hasApi, at: clientInfo.at },
    stats: { queued: stats.queued, acked: stats.acked, failed: stats.failed, timeouts: stats.timeouts, legacy: stats.legacy, focusCalls: stats.focusCalls, focusOk: stats.focusOk },
  })

  // ---------- 旧通道注册（AUMID / dshfocus）：仅在开启兜底时执行，默认跳过 ----------
  let legacyRegRunning = false
  async function ensureLegacyRegistration() {
    if (legacyRegRunning) return
    legacyRegRunning = true
    try {
      const root = resolveWorkspaceRoot()
      const scriptsDir = resolveScriptsDir()
      if (!scriptsDir) {
        console.log('[win-notify] 旧通道注册跳过：既无打包脚本也解析不到工作区根')
        return
      }
      const scripts = [
        ['register-aumid.ps1', 'AUMID 注册'],
        ['register-focus-protocol.ps1', 'dshfocus 协议注册'],
      ]
      for (const entry of scripts) {
        const file = entry[0]
        const label = entry[1]
        try {
          let exe
          try {
            exe = await subprocess.resolveExecutable('pwsh')
          } catch (e) {
            exe = 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe'
          }
          const handle = subprocess.spawn({
            argv: [exe, '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(scriptsDir, file)],
            cwd: root || pluginRoot,
            stdio: {
              stdin: 'ignore',
              stdout: { maxBytes: 2048 },
              stderr: { maxBytes: 2048 },
            },
            graceMs: 20000,
          })
          const outcome = await handle.done
          const out = (readCollected(handle, 'stdout') || String(outcome.stdout || '')).trim().replace(/\s*\n\s*/g, ' | ')
          if (outcome.exitCode === 0) console.log('[win-notify] ' + label + ' OK' + (out ? ': ' + out : ''))
          else console.log('[win-notify] ' + label + '失败（退出码 ' + String(outcome.exitCode) + '）')
        } catch (e) {
          console.log('[win-notify] ' + label + '跳过：' + String((e && e.message) || e))
        }
      }
    } finally {
      legacyRegRunning = false
    }
  }

  // ---------- 路由：设置页状态 / 客户端轮询 / 回执 / 能力上报 / 测试 ----------
  const handleState = async (req, res) => {
    if (!originAllowed(req)) return send(res, 403, { error: 'cross-origin request rejected' })
    if (req.method === 'POST' && !/^application\/json\b/i.test(String((req.headers && req.headers['content-type']) || ''))) {
      return send(res, 415, { error: 'expected application/json' })
    }
    try {
      if (req.method === 'GET') return send(res, 200, stateView())
      if (req.method === 'POST') {
        const raw = await readBody(req, 1024 * 1024)
        let body = {}
        try { body = JSON.parse(raw || '{}') } catch (e) { /* ignore */ }
        const wasLegacy = state.legacy === true
        if (typeof body.enabled === 'boolean') state.enabled = body.enabled
        if (typeof body.auto === 'boolean') state.auto = body.auto
        if (typeof body.ask === 'boolean') state.ask = body.ask
        if (typeof body.approval === 'boolean') state.approval = body.approval
        if (typeof body.error === 'boolean') state.error = body.error
        if (typeof body.sound === 'string') state.sound = body.sound
        if (typeof body.legacy === 'boolean') state.legacy = body.legacy
        if (typeof body.focus === 'boolean') state.focus = body.focus
        if (!wasLegacy && state.legacy === true) {
          console.log('[win-notify] 用户开启「旧通道兜底」→ 补跑 AUMID / dshfocus 注册')
          ensureLegacyRegistration().catch(() => {})
        }
        return send(res, 200, stateView())
      }
      return send(res, 405, { error: 'method not allowed' })
    } catch (e) {
      send(res, 400, { error: String((e && e.message) || e) })
    }
  }

  const handlePending = async (req, res) => {
    if (!originAllowed(req)) return send(res, 403, { error: 'cross-origin request rejected' })
    if (req.method !== 'GET') return send(res, 405, { error: 'method not allowed' })
    lastPollAt = Date.now()
    reapQueue()
    const items = []
    for (const it of pending.values()) {
      items.push({ id: it.id, title: it.title, message: it.message, sound: it.sound, ts: it.ts })
    }
    send(res, 200, { items, legacy: state.legacy === true, serverTs: Date.now() })
  }

  const handleAck = async (req, res) => {
    if (!originAllowed(req)) return send(res, 403, { error: 'cross-origin request rejected' })
    if (req.method !== 'POST') return send(res, 405, { error: 'method not allowed' })
    if (!/^application\/json\b/i.test(String((req.headers && req.headers['content-type']) || ''))) {
      return send(res, 415, { error: 'expected application/json' })
    }
    try {
      const raw = await readBody(req, 64 * 1024)
      let body = {}
      try { body = JSON.parse(raw || '{}') } catch (e) { /* ignore */ }
      const id = body && body.id !== undefined && body.id !== null ? String(body.id) : ''
      if (!id) return send(res, 400, { error: 'missing id' })
      settle(id, body.shown === true, typeof body.reason === 'string' ? body.reason : '')
      send(res, 200, { ok: true })
    } catch (e) {
      send(res, 400, { error: String((e && e.message) || e) })
    }
  }

  const handleClient = async (req, res) => {
    if (!originAllowed(req)) return send(res, 403, { error: 'cross-origin request rejected' })
    if (req.method !== 'POST') return send(res, 405, { error: 'method not allowed' })
    if (!/^application\/json\b/i.test(String((req.headers && req.headers['content-type']) || ''))) {
      return send(res, 415, { error: 'expected application/json' })
    }
    try {
      const raw = await readBody(req, 64 * 1024)
      let body = {}
      try { body = JSON.parse(raw || '{}') } catch (e) { /* ignore */ }
      clientInfo = {
        seen: true,
        permission: typeof body.permission === 'string' ? body.permission : 'unknown',
        hasApi: body.hasApi === true,
        at: Date.now(),
      }
      send(res, 200, { ok: true })
    } catch (e) {
      send(res, 400, { error: String((e && e.message) || e) })
    }
  }

  const handleFocus = async (req, res) => {
    if (!originAllowed(req)) return send(res, 403, { error: 'cross-origin request rejected' })
    if (req.method !== 'POST') return send(res, 405, { error: 'method not allowed' })
    if (!/^application\/json\b/i.test(String((req.headers && req.headers['content-type']) || ''))) {
      return send(res, 415, { error: 'expected application/json' })
    }
    const r = await focusAppWindow()
    send(res, 200, { ok: r.ok, note: r.note, il: r.il, ms: r.ms })
  }

  const handleTest = async (req, res) => {
    if (!originAllowed(req)) return send(res, 403, { error: 'cross-origin request rejected' })
    if (req.method !== 'POST') return send(res, 405, { error: 'method not allowed' })
    if (!/^application\/json\b/i.test(String((req.headers && req.headers['content-type']) || ''))) {
      return send(res, 415, { error: 'expected application/json' })
    }
    const r = await fireNotify('🔔 通知测试', '来自 DSH 系统通知插件', state.sound)
    send(res, 200, { sent: r.sent, note: r.note })
  }

  ctx.effect(() => webServer.register({ kind: 'exact', path: '/api/wnotify/state', handler: handleState }), 'wnotify: state route')
  ctx.effect(() => webServer.register({ kind: 'exact', path: '/api/wnotify/test', handler: handleTest }), 'wnotify: test route')
  ctx.effect(() => webServer.register({ kind: 'exact', path: '/api/wnotify/pending', handler: handlePending }), 'wnotify: pending route')
  ctx.effect(() => webServer.register({ kind: 'exact', path: '/api/wnotify/ack', handler: handleAck }), 'wnotify: ack route')
  ctx.effect(() => webServer.register({ kind: 'exact', path: '/api/wnotify/client', handler: handleClient }), 'wnotify: client route')
  ctx.effect(() => webServer.register({ kind: 'exact', path: '/api/wnotify/focus', handler: handleFocus }), 'wnotify: focus route')

  // ---------- 模型工具：任务完成时主动弹通知 ----------
  ctx.effect(() => tools.register(defineTool({
    name: 'win_notify',
    description: '在 Windows 上弹出系统通知（桌面端由客户端界面弹出原生通知）并播放音效，用于任务真正完成、需要提醒用户注意时调用（如长时间任务、批量处理完成）。闲聊或普通问答不需要调用。',
    parameters: {
      title: { type: 'string', description: '通知标题，默认「任务完成」' },
      message: { type: 'string', description: '通知正文，一句话说明完成的内容' },
      sound: { type: 'string', enum: ['Default', 'Reminder', 'Mail', 'Alarm', 'None'], description: '音效类型，默认跟随设置' },
    },
    output: {
      schema: {
        type: 'object',
        properties: {
          sent: { type: 'boolean', description: '通知是否已发出' },
          note: { type: 'string', description: '结果说明' },
        },
        additionalProperties: false,
      },
      render: (args, value) => [{ type: 'text', text: '系统通知：' + (value.sent ? '已发送 ✅' : '发送失败 ❌ ' + value.note) }],
    },
    execute: async (args) => {
      if (!state.enabled) return { sent: false, note: '系统通知已关闭（可在 设置 → 系统通知 中开启）' }
      const a = (args && typeof args === 'object') ? args : {}
      const title = typeof a.title === 'string' && a.title ? a.title : '任务完成'
      const message = typeof a.message === 'string' ? a.message : ''
      const sound = typeof a.sound === 'string' ? a.sound : state.sound
      const r = await fireNotify(title, message, sound)
      return { sent: r.sent, note: r.note }
    },
  })), 'wnotify: tool')

  function truncate(text, max) {
    const s = String(text || '').replace(/\s+/g, ' ').trim()
    return s.length > max ? s.slice(0, max) + '…' : s
  }

  // ---------- 只通知根会话（子代理不弹） ----------
  // 拿不到 agents 服务时保持「照发」：宁可多弹，不要静默漏掉。
  function isRootSession(session) {
    try {
      const agents = ctx.get('agents')
      if (agents === undefined || typeof agents.roots !== 'function') return true
      const roots = agents.roots()
      if (!Array.isArray(roots) || roots.length === 0) return true
      return roots.some((a) => a && a.session === session)
    } catch (e) {
      return true
    }
  }

  // ---------- 会话事件：轮次结局（turn/end）+ 权限申请 ----------
  // v1.3.0：轮次结局改用 `turn/end` 统一收口（一轮恰好一次、带结构化 reason）。
  // 旧实现挂 `agent/turn-stopping`，它只在成功路径触发（agent-loop/src/agent.ts:341-344），
  // 出错时控制流从 :348 进 catch 直接跳走 ⇒ 跑挂的轮次一条通知都没有。
  ctx.on('session/event', (session, event) => {
    if (!state.enabled) return
    const d = event && event.data
    const now = Date.now()

    if (event && event.type === 'turn/end') {
      const reason = d && d.reason
      if (!reason || typeof reason.kind !== 'string') return
      if (!isRootSession(session)) return

      if (reason.kind === 'error') {
        if (!state.error) return
        const code = (reason.error && reason.error.code) ? String(reason.error.code) : 'UNKNOWN'
        const msg = (reason.error && reason.error.message) ? String(reason.error.message) : '未知错误'
        // 同一 code 5 秒内合并，避免连续失败刷屏；不套用 30 秒完成去抖
        if (code === lastErrorCode && now - lastErrorAt < 5000) return
        lastErrorAt = now
        lastErrorCode = code
        fireNotify('❗ AI 任务出错', truncate(msg + ' [' + code + ']', 100), 'Alarm').catch(() => {})
        return
      }

      // completed / max-tokens / blocked 共用 30 秒去抖
      if (reason.kind !== 'completed' && reason.kind !== 'max-tokens' && reason.kind !== 'blocked') return
      if (!state.auto) return
      if (now - lastAuto < 30000) return
      lastAuto = now
      if (reason.kind === 'completed') {
        fireNotify('AI 任务完成', '本轮任务已处理完毕', state.sound).catch(() => {})
      } else if (reason.kind === 'max-tokens') {
        fireNotify('⚠ 任务被长度截断', '达到输出上限，本轮未跑完', state.sound).catch(() => {})
      } else {
        fireNotify('⏸ AI 被阻塞', '需要你介入才能继续', state.sound).catch(() => {})
      }
      return
    }

    if (event && event.type === 'approval/asked') {
      // 权限申请（沙箱升级/审批）→ 提醒用户批准；延迟 300ms 聚合同批多个申请
      if (!state.approval) return
      pendingApprovals.set(d.id, d.toolName)
      if (now - lastApproval < 5000) return
      lastApproval = now
      setTimeout(() => {
        const count = pendingApprovals.size
        if (count === 0) return
        const names = [...new Set(pendingApprovals.values())]
        const reason = d.reason ? '（' + truncate(d.reason, 50) + '）' : ''
        const msg = (count > 1 ? count + ' 个权限申请待处理：' : '') + names.join('、') + reason
        fireNotify('🔐 权限申请待批准', truncate(msg, 100), state.sound).catch(() => {})
      }, 300)
      return
    }

    if (event && event.type === 'approval/decided') {
      // 申请已批准/拒绝/取消 → 移出待处理集合
      if (d && d.id !== undefined) pendingApprovals.delete(d.id)
    }
  })

  // ---------- 问答卡片全覆盖：user-questions waterfall ----------
  // 平台凡「阻塞等人」的问答都走 `ctx.userQuestions.ask()` → waterfall 'user-questions/request'
  // （官方 packages/interaction/user-questions/src/index.ts:135-142）。旧实现只嗅探
  // session/event 里的 tool/call = ask_user_question，**只有内置工具会留这条事件**，
  // 任何插件直接调服务的问答（本机 seedream 出图弹窗）全部漏报。
  //
  // ⚠ 两条纪律：
  //   ① 必须 return next()：这是 waterfall，不调即短路整条问答链 —— 所有插件的弹窗全废。
  //   ② 必须 { prepend: true }：api-remotes 已在根 ctx 抢先注册转发监听器，浏览器答上时不调
  //      next()；默认 push 到队尾的监听器在真实会话里一次都不会执行（探针会断言这一项）。
  ctx.on('user-questions/request', (request, next) => {
    try {
      if (state.enabled && state.ask) {
        const now = Date.now()
        if (now - lastAsk >= 5000) {
          lastAsk = now
          const list = (request && Array.isArray(request.questions)) ? request.questions : []
          const q = list[0]
          const head = q && q.header ? String(q.header) + '：' : ''
          const text = q ? head + String(q.question || '') : ''
          const extra = list.length > 1 ? '（共 ' + list.length + ' 问）' : ''
          fireNotify('🤔 需要你确认', truncate(text + extra, 100) || '有一个弹窗在等你', state.sound).catch(() => {})
        }
      }
    } catch (e) {
      // 通知失败绝不能影响问答链
      console.log('[win-notify] 问答提醒失败（不影响问答链）：' + String((e && e.message) || e))
    }
    return next()
  }, { prepend: true })

  console.log('[win-notify] 桌面端通知已改用渲染器通道（客户端 Web Notification + 回执）；旧 PowerShell 注册链路默认跳过，需要时在 设置 → 系统通知 开启「旧通道兜底」')
  console.log('[win-notify] 静态插件就绪：设置页 + 拖拽手柄 + win_notify 工具 + 轮次结局通知（含出错）+ 问答/权限提醒')
}
