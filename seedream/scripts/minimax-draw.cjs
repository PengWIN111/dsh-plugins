#!/usr/bin/env node
/**
 * MiniMax 出图（MiniMax 开放平台 · MiniMax-H3-Image）
 * ---------------------------------------------------------------------------
 * 用法：
 *   node 工具\minimax-image\draw.cjs "一张……的海报" [选项]
 *
 * 关键事实（2026-12-14 核对官方文档 platform.minimax.cn/docs/api-reference/image-generation-h3-generations）：
 *   - 端点 文生图 POST https://api.minimax.cn/v1/images/generations
 *          图片编辑 POST https://api.minimax.cn/v1/images/edits（有参考图时自动切）
 *          海外账户把域名换成 https://api.minimax.io（--base 或 MINIMAX_API_BASE）
 *   - 鉴权 Authorization: Bearer <MINIMAX_API_KEY>
 *   - 模型：MiniMax-H3-Image / MiniMax-H3-Image-Highspeed（参数与限制相同）
 *     · prompt ≤ 32000 字符；默认开 Prompt 增强，增强结果见 data[].revised_prompt
 *     · 尺寸二选一：① size="宽x高"（面积 655,360 ～ 20,000,000 像素、比例 1:3 ～ 3:1）
 *                   ② size="auto"(默认) + area=1K|2K|4K（目标面积 1024²/2048²/4096²）+ aspect_ratio
 *     · n 1 ～ 10 张；output_format png | jpeg | webp（默认 jpeg）；response_format url | b64_json
 *     · 参考图（edits）：images[].image_url，支持公网 URL / data:image/…;base64 / mm_file://，最多 16 张
 *     · 服务端最长等待 600 秒 ⇒ 客户端超时不要低于 600；接口**不支持幂等**，
 *       超时/断开后服务端仍会生成并计费 ⇒ 本脚本默认**不自动重试**（--retry 才开）
 *     · 图片 URL 只活 24 小时 ⇒ 本脚本一律立刻下载落盘
 *   - 返回：{ created, data:[{url,size,revised_prompt,error?}], output_format, usage, request_id }
 *     部分失败仍返回 200；全部失败返回 402(余额)/422(内容安全)/500
 *   - 错误体：{ type:'error', error:{ type, message, http_code }, request_id }，
 *     message 末尾括号里的内部码：1008 余额不足 / 2053 积分不足 / 2067 套餐额度用完
 *     / 2068 套餐等级不支持该模型 / 1002 IPM 限流 / 1026·1027 内容安全
 *
 * key 不放这里、不进对话、不打印。读取顺序：
 *   1) 环境变量 MINIMAX_API_KEY / MINIMAX_CN_API_KEY
 *   2) ~/.dsh/.credentials.yaml 的 refs 块里 MINIMAX_CN_API_KEY / MINIMAX_API_KEY
 *   3) ~/.dsh/.env 里的同名变量
 *
 * 选项见 --help。
 */
'use strict'

const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')

// 工作区根由环境变量给出，缺省回退当前工作目录（插件调用时总会显式传 --out 绝对路径）。
const WORKSPACE_ROOT = process.env.DSH_WORKSPACE || process.env.DSH_WORKSPACE_ROOT || process.cwd()
const DEFAULT_BASE = (process.env.MINIMAX_API_BASE || 'https://api.minimax.cn').replace(/\/+$/, '')
// 落盘目录与 Seedream / 千问共用同一个默认目录（三后端产物集中一处，便于统一管理）。
const DEFAULT_OUT = path.join(WORKSPACE_ROOT, 'seedream-out')

/**
 * 模型档案。
 *   id       —— 发给 API 的模型名
 *   label    —— 人话名（日志/卡片用）
 *   areas    —— 支持的面积档（1K/2K/4K）
 *   maxN     —— 单次最多出几张（官方 1–10）
 *   maxRefs  —— 参考图上限（官方 edits 1–16 张）
 */
const MODELS = {
  'minimax-h3': {
    id: 'MiniMax-H3-Image',
    label: 'MiniMax H3 图像',
    areas: ['1K', '2K', '4K'],
    maxN: 10,
    maxRefs: 16,
    note: '16MP 出图；可组图≤10；参考图≤16',
  },
  'minimax-h3-fast': {
    id: 'MiniMax-H3-Image-Highspeed',
    label: 'MiniMax H3 图像 高速版',
    areas: ['1K', '2K', '4K'],
    maxN: 10,
    maxRefs: 16,
    note: '参数与标准版相同，出图更快',
  },
}
const MODEL_ALIAS = {
  'minimax-h3': 'minimax-h3', 'h3': 'minimax-h3', 'h3-image': 'minimax-h3', 'MiniMax-H3-Image': 'minimax-h3',
  'minimax-h3-fast': 'minimax-h3-fast', 'h3-fast': 'minimax-h3-fast', 'h3-highspeed': 'minimax-h3-fast',
  'MiniMax-H3-Image-Highspeed': 'minimax-h3-fast',
}

const AREA_TIERS = ['1K', '2K', '4K']
const AREA_PIXELS = { '1K': 1024 * 1024, '2K': 2048 * 2048, '4K': 4096 * 4096 }
const AREA_MIN = 655360
const AREA_MAX = 20000000
const RATIO_MAX = 3            // 宽高比上限 3:1 / 1:3
const MAX_REF_BYTES = 20 * 1024 * 1024    // 单张参考图提示阈值（官方限请求体总量 ≤64 MiB）
const MAX_REF_TOTAL = 40 * 1024 * 1024    // 本地参考图累计原文上限（base64 后约 ×4/3）

// ---------------------------------------------------------------------------
// 小工具
// ---------------------------------------------------------------------------

const C = {
  dim: (s) => `\x1b[2m${s}\x1b[0m`,
  ok: (s) => `\x1b[32m${s}\x1b[0m`,
  warn: (s) => `\x1b[33m${s}\x1b[0m`,
  err: (s) => `\x1b[31m${s}\x1b[0m`,
  bold: (s) => `\x1b[1m${s}\x1b[0m`,
}

function die(msg, code = 1) {
  console.error(C.err('✗ ' + msg))
  process.exit(code)
}

function human(bytes) {
  if (bytes < 1024) return bytes + ' B'
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB'
  return (bytes / 1024 / 1024).toFixed(2) + ' MB'
}

function stamp() {
  const d = new Date()
  const p = (n, w = 2) => String(n).padStart(w, '0')
  return (
    d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + '-' +
    p(d.getHours()) + p(d.getMinutes()) + p(d.getSeconds())
  )
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms))
}

/** 从字节头读图片真实像素（核验实际出图分辨率）；读不出返回 null。 */
function imageSize(buf) {
  try {
    if (buf.length > 24 && buf.toString('ascii', 1, 4) === 'PNG') {
      return { w: buf.readUInt32BE(16), h: buf.readUInt32BE(20), fmt: 'png' }
    }
    if (buf[0] === 0xff && buf[1] === 0xd8) {
      let i = 2
      while (i < buf.length - 9) {
        if (buf[i] !== 0xff) { i++; continue }
        const marker = buf[i + 1]
        if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
          return { h: buf.readUInt16BE(i + 5), w: buf.readUInt16BE(i + 7), fmt: 'jpeg' }
        }
        i += 2 + buf.readUInt16BE(i + 2)
      }
    }
    if (buf.length > 30 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') {
      const fourcc = buf.toString('ascii', 12, 16)
      if (fourcc === 'VP8X') {
        const w = 1 + buf.readUIntLE(24, 3)
        const h = 1 + buf.readUIntLE(27, 3)
        return { w, h, fmt: 'webp' }
      }
      if (fourcc === 'VP8 ') {
        return { w: buf.readUInt16LE(26) & 0x3fff, h: buf.readUInt16LE(28) & 0x3fff, fmt: 'webp' }
      }
      if (fourcc === 'VP8L') {
        const b = buf.readUInt32LE(21)
        return { w: (b & 0x3fff) + 1, h: ((b >> 14) & 0x3fff) + 1, fmt: 'webp' }
      }
    }
  } catch { /* 读不出不影响主流程 */ }
  return null
}

/** 把 "2720x1536" / "2720*1536" / "2720×1536" 归一成 {w,h}；非法返回 null。 */
function parsePixels(s) {
  const m = /^(\d{2,5})\s*[xX*×]\s*(\d{2,5})$/.exec(String(s).trim())
  if (!m) return null
  const w = Number(m[1])
  const h = Number(m[2])
  if (!(w > 0 && h > 0)) return null
  return { w, h }
}

const MIME = {
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp',
  '.heic': 'image/heic', '.heif': 'image/heif',
}

/** 从字节头嗅探真实图片格式（防「改扩展名」绕过白名单）；认不出返回 null */
function sniffImage(buf) {
  if (buf.length < 12) return null
  if (buf.length > 24 && buf.toString('ascii', 1, 4) === 'PNG') return 'png'
  if (buf[0] === 0xff && buf[1] === 0xd8) return 'jpeg'
  if (buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return 'webp'
  if (buf.toString('ascii', 4, 8) === 'ftyp') {
    const brand = buf.toString('ascii', 8, 12).toLowerCase()
    if (brand.startsWith('hei') || brand.startsWith('mif1') || brand.startsWith('msf1')) return 'heic'
  }
  return null
}

/** 扩展名 → sniffImage 的期望值 */
const EXPECT_FAMILY = {
  png: 'png', jpg: 'jpeg', jpeg: 'jpeg', webp: 'webp', heic: 'heic', heif: 'heic',
}

/** 路径是否落在工作区内（本地参考图默认只允许工作区内文件，防把本机任意文件读出去上传） */
function insideWorkspace(p) {
  try {
    const rel = path.relative(WORKSPACE_ROOT, p)
    return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel)
  } catch { return false }
}

// ---------------------------------------------------------------------------
// 参数解析
// ---------------------------------------------------------------------------

const USAGE = `
${C.bold('MiniMax 出图')} · MiniMax 开放平台 · MiniMax-H3-Image

用法
  node 工具\\minimax-image\\draw.cjs "提示词" [选项]

模型
  --model minimax-h3|minimax-h3-fast   默认 minimax-h3
                                       （= MiniMax-H3-Image / MiniMax-H3-Image-Highspeed）

出图
  --size 4K|2K|1K|auto|WxH      默认 4K（官方默认档，效果最好）；也可 "2720x1536" 显式像素
                                显式像素：面积 655,360 ～ 20,000,000、宽高比 1:3 ～ 3:1
  --aspect <X:Y>                仅档位模式可用（如 16:9）；默认 auto＝由 Prompt 增强决定
  --n <1-10>                    出图张数，默认 1
  --format png|jpeg|webp        输出格式，默认 png
  --image <路径|URL>            参考图（走 /v1/images/edits），可重复，最多 16 张；本地文件转 data URI
  --allow-outside               允许把工作区外的本地文件当参考图（默认拒绝，防误传本机文件）
  --no-enhance                  关闭 Prompt 增强（关闭时必须给显式像素或 --aspect）
  --timeout <秒>                单次请求超时，默认 600（官方建议不低于 600）
  --retry                       允许自动重试（⚠ 接口不幂等：超时后重试会重复生成并计费）

落盘
  --out <目录>                  默认 <工作区>\\seedream-out（与 Seedream/千问 同目录）
  --name <前缀>                 文件名前缀，默认 minimax

其它
  --base <URL>                  覆盖接口域名，如 https://api.minimax.io（海外账户）
  --dry-run                     只打印将发送的请求体，不调 API、不需要 key
  --check-key                   只报 key 是否就位（报来源名，绝不打印 key 本身）
  --probe                       只验端点可达性（无 key 探针；401 = 通路正常、属预期）
  --json                        把结果以单行 JSON 输出（便于脚本消费）
  --quiet                       只打印落盘路径
  --help                        本帮助

示例
  node 工具\\minimax-image\\draw.cjs "一只橘猫趴在窗台上晒太阳，午后暖光，胶片质感"
  node 工具\\minimax-image\\draw.cjs "水墨庐山云海，留白，竖幅" --size 2K --aspect 9:16
  node 工具\\minimax-image\\draw.cjs "四个节气海报" --n 4 --size 2720x1536
`

function parseArgs(argv) {
  const o = {
    prompt: '', model: 'minimax-h3', size: null, aspect: null, n: 1, images: [],
    format: 'png', enhance: true, timeout: 600, out: null, name: 'minimax', base: DEFAULT_BASE,
    dryRun: false, checkKey: false, probe: false, json: false, quiet: false, help: false,
    allowOutside: false, retry: false,
  }
  const rest = []
  for (let i = 0; i < argv.length; i++) {
    let a = argv[i]
    let inlineVal = null
    if (a.startsWith('--') && a.includes('=')) {
      const eq = a.indexOf('=')
      inlineVal = a.slice(eq + 1)
      a = a.slice(0, eq)
    }
    const take = () => {
      if (inlineVal !== null) return inlineVal
      const v = argv[++i]
      if (v === undefined) die(`选项 ${a} 缺少取值`)
      return v
    }
    switch (a) {
      case '--model': o.model = take(); break
      case '--size': o.size = take(); break
      case '--aspect': case '--aspect-ratio': o.aspect = take(); break
      case '--n': o.n = Number(take()); break
      case '--image': o.images.push(take()); break
      case '--format': o.format = String(take()).toLowerCase(); break
      case '--out': o.out = take(); break
      case '--name': o.name = take(); break
      case '--base': o.base = take(); break
      case '--allow-outside': o.allowOutside = true; break
      case '--timeout': o.timeout = Number(take()); break
      case '--no-enhance': o.enhance = false; break
      case '--retry': o.retry = true; break
      case '--dry-run': o.dryRun = true; break
      case '--check-key': o.checkKey = true; break
      case '--probe': o.probe = true; break
      case '--json': o.json = true; break
      case '--quiet': o.quiet = true; break
      case '-h': case '--help': o.help = true; break
      default:
        if (a.startsWith('--')) die(`未知选项 ${a}（--help 看用法）`)
        rest.push(a)
    }
  }
  o.prompt = rest.join(' ').trim()
  o.base = String(o.base || DEFAULT_BASE).replace(/\/+$/, '')
  return o
}

// ---------------------------------------------------------------------------
// key 读取（只报来源，不打印值）
// ---------------------------------------------------------------------------

const KEY_NAMES = ['MINIMAX_API_KEY', 'MINIMAX_CN_API_KEY']

function resolveKey() {
  for (const envName of KEY_NAMES) {
    const v = process.env[envName]
    if (v && v.trim()) return { key: v.trim(), source: `环境变量 ${envName}` }
  }
  const home = os.homedir()
  const credPath = path.join(home, '.dsh', '.credentials.yaml')
  try {
    const y = fs.readFileSync(credPath, 'utf8')
    for (const name of KEY_NAMES) {
      const re = new RegExp('^\\s*' + name + ':\\s*(.+)$', 'm')
      const m = y.match(re)
      if (m) {
        const v = m[1].trim().replace(/^["']|["']$/g, '')
        if (v) return { key: v, source: `~/.dsh/.credentials.yaml 的 ${name}` }
      }
    }
  } catch { /* 文件不存在＝正常情况之一 */ }
  const envPath = path.join(home, '.dsh', '.env')
  try {
    const t = fs.readFileSync(envPath, 'utf8')
    for (const name of KEY_NAMES) {
      const re = new RegExp('^\\s*(?:export\\s+)?' + name + '\\s*=\\s*(.+)$', 'm')
      const m = t.match(re)
      if (m) {
        const v = m[1].trim().replace(/^["']|["']$/g, '')
        if (v) return { key: v, source: `~/.dsh/.env 的 ${name}` }
      }
    }
  } catch { /* 同上 */ }
  return null
}

const KEY_HELP = `
没找到 MiniMax API Key（MINIMAX_API_KEY / MINIMAX_CN_API_KEY）。任选一种放法（${C.bold('不要把 key 发到对话里')}）：

  A) 写进 ~\\.dsh\\.credentials.yaml 的 refs: 块下（本机已按此约定放了 MINIMAX_CN_API_KEY）
     注意两空格缩进： refs:  /  （缩进）MINIMAX_CN_API_KEY: 你的key
     ⚠ 别放顶层！DSH 凭证文件只允许 version/refs/records 三个顶层键。

  B) 写进 ~\\.dsh\\.env
     加一行： MINIMAX_API_KEY=你的key

  C) 临时用环境变量（只在当前进程有效）
     $env:MINIMAX_API_KEY = "你的key"

key 在哪拿：MiniMax 开放平台 → 账户管理 → 接口密钥。
⚠ 国内站（platform.minimax.cn，域名 api.minimax.cn）与海外站（platform.minimax.io / api.minimax.io）
  的 key 不通用；用错域名会报鉴权失败，用 --base 切换。
`

// ---------------------------------------------------------------------------
// 请求
// ---------------------------------------------------------------------------

/** 从错误体里取可读错误（MiniMax 错误体：{ type, error:{type,message,http_code}, request_id }） */
function errorMessage(json, text) {
  if (json && json.error && typeof json.error === 'object' && json.error.message) {
    return String(json.error.message)
  }
  if (json && typeof json.message === 'string' && json.message) return json.message
  if (json && json.base_resp && json.base_resp.status_msg) return String(json.base_resp.status_msg)
  return (text || '').slice(0, 400)
}

/** 内部错误码 → 人话（关注「订阅/套餐」这一类，最容易让人误以为是 key 坏了） */
function codeHint(msg) {
  const m = /\((\d{4})\)/.exec(msg || '')
  const code = m ? m[1] : null
  const table = {
    '1002': '触发每分钟生成张数（IPM）上限，等一分钟再来。',
    '1008': '账户余额不足：去 MiniMax 开放平台充值。',
    '2053': '积分不足：账户积分用完（套餐外积分也需要余额）。',
    '2067': '套餐额度已用完，且未开启「积分自动消耗」：到控制台开启或用积分。',
    '2068': '当前套餐等级不支持该模型：升级套餐，或改用 MiniMax-H3-Image-Highspeed / 更早的 image-01。',
    '1026': '增强后的 prompt 未通过内容安全检查：改提示词。',
    '1027': '生成的图片未通过内容安全检查：改提示词，或换风格描述。',
  }
  return code && table[code] ? '\n  ' + table[code] : ''
}

async function callApi(endpoint, body, key, timeoutSec, quiet, allowRetry) {
  const maxAttempts = allowRetry ? 2 : 1
  let lastErr = null
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const ac = new AbortController()
    const timer = setTimeout(() => ac.abort(), timeoutSec * 1000)
    const t0 = Date.now()
    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${key}`,
        },
        body: JSON.stringify(body),
        signal: ac.signal,
      })
      const text = await res.text()
      clearTimeout(timer)
      let json = null
      try { json = JSON.parse(text) } catch { /* 非 JSON 响应，下面按原文报错 */ }

      const items = collectItems(json)
      const good = items.filter((it) => it.url || it.b64_json)
      if (res.ok && good.length) return { json, items, ms: Date.now() - t0 }

      const emsg = errorMessage(json, text)
      const failed = items.filter((it) => it.error)
      const failedMsg = failed.length
        ? '；失败张：' + failed.map((it) => (it.error && it.error.message) || '未知').join(' / ')
        : ''

      // 可重试：限流 / 服务端错误（且请求方显式允许 —— 接口不幂等，重试会重复计费）
      if (res.status === 429 || res.status >= 500) {
        lastErr = new Error(`HTTP ${res.status} · ${emsg}${failedMsg}${codeHint(emsg)}`)
        if (attempt < maxAttempts) {
          if (!quiet) console.error(C.warn('… HTTP ' + res.status + '，3s 后重试（' + (attempt + 1) + '/' + maxAttempts + '）'))
          await sleep(3000)
          continue
        }
      }
      const hint = res.status === 401 || res.status === 403
        ? '\n  鉴权失败：key 无效，或 key 属于另一个站点（api.minimax.cn / api.minimax.io 的 key 不通用，用 --base 切换）。'
        : res.status === 402
          ? '\n  余额/套餐不足：见上面的内部错误码。'
          : res.status === 400
            ? '\n  参数被拒：检查 --size 面积与比例、--n 是否 ≤10、参考图张数与体积。'
            : ''
      const e = new Error(
        (res.ok && good.length === 0 ? 'HTTP 200 但响应里没有可用图片：' : `HTTP ${res.status} · `) + emsg + failedMsg + codeHint(emsg) + hint)
      e.noRetry = true
      throw e
    } catch (err) {
      clearTimeout(timer)
      if (err.noRetry) throw err
      lastErr = err.name === 'AbortError'
        ? new Error(`请求超时（>${timeoutSec}s）。官方建议客户端超时不低于 600s；组图/大图更慢，可用 --timeout 加大。`
          + '⚠ 接口不幂等：此时服务端可能仍在生成并计费，先别急着重试。')
        : err
      if (attempt < maxAttempts) {
        if (!quiet) console.error(C.warn('… ' + lastErr.message + '，3s 后重试'))
        await sleep(3000)
        continue
      }
    }
  }
  throw lastErr || new Error('请求失败（原因未知）')
}

/** 从响应里收集每张图的信息：data[] 项 { url, b64_json, size, revised_prompt, error } */
function collectItems(json) {
  const out = []
  try {
    const data = json && Array.isArray(json.data) ? json.data : []
    for (const it of data) {
      if (!it || typeof it !== 'object') continue
      out.push({
        url: typeof it.url === 'string' ? it.url : null,
        b64_json: typeof it.b64_json === 'string' ? it.b64_json : null,
        size: typeof it.size === 'string' ? it.size : null,
        revised_prompt: typeof it.revised_prompt === 'string' ? it.revised_prompt : null,
        error: it.error && typeof it.error === 'object' ? it.error : null,
      })
    }
  } catch { /* 结构不符就当没有 */ }
  return out
}

async function downloadTo(url, file, timeoutSec) {
  let lastErr = null
  for (let attempt = 1; attempt <= 3; attempt++) {
    const ac = new AbortController()
    const timer = setTimeout(() => ac.abort(), timeoutSec * 1000)
    try {
      const res = await fetch(url, { signal: ac.signal })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const buf = Buffer.from(await res.arrayBuffer())
      clearTimeout(timer)
      if (!buf.length) throw new Error('下载到 0 字节')
      fs.writeFileSync(file, buf)
      return buf
    } catch (err) {
      clearTimeout(timer)
      lastErr = err
      if (attempt < 3) await sleep(attempt === 1 ? 1500 : 4000)
    }
  }
  throw lastErr
}

/** 校验参考图并把本地文件转 data URI（默认只允许工作区内文件） */
function prepareImages(rawList, allowOutside) {
  const refs = []
  let total = 0
  for (const raw of rawList) {
    if (/^https?:\/\//i.test(raw) || raw.startsWith('data:') || raw.startsWith('mm_file://')) {
      refs.push(raw)
      continue
    }
    const p = path.isAbsolute(raw) ? raw : path.resolve(process.cwd(), raw)
    if (!fs.existsSync(p)) die(`参考图不存在：${p}`)
    if (!allowOutside && !insideWorkspace(p)) {
      die(`参考图不在工作区内：${p}\n（默认只允许工作区内的文件；确要传工作区外文件，显式加 --allow-outside）`)
    }
    const st = fs.statSync(p)
    if (st.size > MAX_REF_BYTES) die(`参考图 ${path.basename(p)} 为 ${human(st.size)}，超过本脚本 20 MB 提示阈值`)
    total += st.size
    if (total > MAX_REF_TOTAL) die(`参考图累计 ${human(total)}，超过本地参考图总量上限（官方请求体 ≤64 MiB，base64 后约 ×4/3）`)
    const ext = path.extname(p).toLowerCase()
    const mime = MIME[ext]
    if (!mime) die(`参考图格式不支持：${ext}（支持 png/jpeg/webp/heic/heif）`)
    const head = Buffer.alloc(32)
    const fd = fs.openSync(p, 'r')
    let headLen = 0
    try { headLen = fs.readSync(fd, head, 0, 32, 0) } finally { fs.closeSync(fd) }
    const sniffed = sniffImage(head.subarray(0, headLen))
    const want = EXPECT_FAMILY[ext.slice(1)]
    if (!sniffed) die(`参考图内容不是可识别的图片：${path.basename(p)}（扩展名是 ${ext}，但文件头对不上）`)
    if (want && sniffed !== want) die(`参考图内容与扩展名不符：${path.basename(p)} 扩展名 ${ext}，实际是 ${sniffed}`)
    refs.push(`data:${mime};base64,${fs.readFileSync(p).toString('base64')}`)
  }
  return refs
}

// ---------------------------------------------------------------------------
// 主流程
// ---------------------------------------------------------------------------

async function main() {
  const o = parseArgs(process.argv.slice(2))

  if (o.help) { console.log(USAGE); return }

  const endpointT2I = o.base + '/v1/images/generations'
  const endpointI2I = o.base + '/v1/images/edits'

  // 端点可达性探针（不带有效 key；401 = 网络与路径都正确，属预期）
  if (o.probe) {
    const t0 = Date.now()
    try {
      const res = await fetch(endpointT2I, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer probe-no-key' },
        body: JSON.stringify({ model: 'MiniMax-H3-Image', prompt: 'probe' }),
        signal: AbortSignal.timeout(20000),
      })
      const text = (await res.text()).slice(0, 240)
      const ms = Date.now() - t0
      if (res.status === 401 || res.status === 403) {
        console.log(C.ok(`✓ 端点可达（HTTP ${res.status} · ${ms}ms）——网络与路径正确，探针无 key 故鉴权失败，属预期`))
        console.log(C.dim('  ' + text))
        return
      }
      console.log(C.warn(`… 端点返回 HTTP ${res.status} · ${ms}ms（既非 401 也非 403，值得看一眼）`))
      console.log(C.dim('  ' + text))
      return
    } catch (err) {
      console.log(C.err(`✗ 端点不可达 · ${Date.now() - t0}ms · ${err.name}: ${err.message}`))
      process.exit(3)
    }
  }

  // 模型归一
  const mkey = MODEL_ALIAS[String(o.model)] || MODEL_ALIAS[String(o.model).toLowerCase()]
  if (!mkey) die(`未知模型 ${o.model}（可选 minimax-h3 / minimax-h3-fast）`)
  const model = MODELS[mkey]

  // key 检查
  if (o.checkKey) {
    const k = resolveKey()
    if (k) {
      console.log(C.ok(`✓ key 已就位（来源：${k.source}，长度 ${k.key.length}，不打印内容）`))
      console.log(C.dim(`  默认模型：${model.label}  ${model.id}  · 端点 ${o.base}`))
      return
    }
    console.log(C.err('✗ 未找到 key'))
    console.log(KEY_HELP)
    process.exit(2)
  }

  if (o.format !== 'png' && o.format !== 'jpeg' && o.format !== 'jpg' && o.format !== 'webp') {
    die(`--format 只能是 png / jpeg / webp，收到 ${JSON.stringify(o.format)}`)
  }
  const outFormat = o.format === 'jpg' ? 'jpeg' : o.format
  const ext = outFormat === 'jpeg' ? '.jpg' : '.' + outFormat

  if (!o.prompt && !o.dryRun) die('缺少提示词。例：node 工具\\minimax-image\\draw.cjs "一只猫"')
  if (o.prompt && o.prompt.length > 32000) die(`提示词 ${o.prompt.length} 字符，超过官方 32000 上限`)

  // 尺寸：档位（area）或显式像素（size），二选一 —— 官方明确两者不能同时传
  let size = o.size === null ? '4K' : String(o.size).trim()
  const tier = size.toUpperCase()
  let body = { model: model.id, prompt: o.prompt, n: o.n, response_format: 'url', output_format: outFormat }
  let sizeLabel = ''

  if (AREA_TIERS.includes(tier)) {
    if (!model.areas.includes(tier)) die(`${model.label} 不支持 --size ${size}（支持：${model.areas.join(' / ')}）`)
    body.area = tier
    if (o.aspect) {
      const am = /^(\d{1,3})\s*:\s*(\d{1,3})$/.exec(String(o.aspect).trim())
      if (!am) die(`--aspect 格式应为 X:Y（如 16:9），收到 ${JSON.stringify(o.aspect)}`)
      const ratio = Number(am[1]) / Number(am[2])
      if (!(ratio >= 1 / RATIO_MAX && ratio <= RATIO_MAX)) die(`--aspect ${o.aspect} 超出官方 1:3 ～ 3:1`)
      body.aspect_ratio = am[1] + ':' + am[2]
    }
    sizeLabel = tier + (o.aspect ? ' · ' + body.aspect_ratio : ' · 比例 auto')
  } else if (tier === 'AUTO') {
    body.area = '4K'
    sizeLabel = 'auto · 4K'
  } else {
    const px = parsePixels(size)
    if (!px) die(`--size 格式不对：给档位（4K / 2K / 1K）或显式像素 "宽x高"（如 "2720x1536"），收到 ${JSON.stringify(o.size)}`)
    const area = px.w * px.h
    if (area < AREA_MIN || area > AREA_MAX) {
      die(`--size ${px.w}x${px.h} 总面积 ${area} 超出官方区间 ${AREA_MIN} ～ ${AREA_MAX} 像素`)
    }
    const ratio = Math.max(px.w / px.h, px.h / px.w)
    if (ratio > RATIO_MAX) die(`--size ${px.w}x${px.h} 宽高比 ${ratio.toFixed(2)}:1 超过官方 3:1`)
    body.size = `${px.w}x${px.h}`
    sizeLabel = body.size
  }
  // 关闭 Prompt 增强时，官方要求必须由请求指定比例：size 为宽x高，或 area + aspect_ratio
  if (!o.enhance) {
    if (!body.size && !body.aspect_ratio) {
      die('--no-enhance（关闭 Prompt 增强）时必须给显式像素（如 "2720x1536"）或 --aspect 16:9；否则官方返回 400')
    }
    body.disable_prompt_enhanced = true
  }

  if (!Number.isInteger(o.n) || o.n < 1 || o.n > model.maxN) die(`--n 必须是 1–${model.maxN} 的整数`)

  // 参考图（有图走 edits）
  const refImages = prepareImages(o.images, o.allowOutside)
  if (refImages.length > model.maxRefs) die(`参考图最多 ${model.maxRefs} 张（你给了 ${refImages.length} 张）`)
  const endpoint = refImages.length ? endpointI2I : endpointT2I
  if (refImages.length) {
    body.images = refImages.map((image_url) => ({ image_url }))
    delete body.disable_prompt_enhanced   // 图片编辑始终开启 Prompt 增强
  }

  if (o.dryRun) {
    const shown = JSON.parse(JSON.stringify(body))
    if (Array.isArray(shown.images)) {
      for (const c of shown.images) {
        if (typeof c.image_url === 'string' && c.image_url.startsWith('data:')) c.image_url = '<data-uri 已省略>'
      }
    }
    console.log(C.dim('— dry-run：不会调用 API、不需要 key —'))
    console.log(JSON.stringify({ url: endpoint, headers: { Authorization: 'Bearer <不打印>' }, body: shown }, null, 2))
    return
  }

  // key
  const k = resolveKey()
  if (!k) {
    console.error(C.err('✗ 未找到 MiniMax API Key（MINIMAX_API_KEY / MINIMAX_CN_API_KEY）'))
    console.error(KEY_HELP)
    process.exit(2)
  }

  // 落盘目录
  const outDir = o.out
    ? (path.isAbsolute(o.out) ? o.out : path.join(WORKSPACE_ROOT, o.out))
    : DEFAULT_OUT

  if (!o.quiet && !o.json) {
    console.log(C.dim(`模型 ${model.label}（${model.id}）· size=${sizeLabel} · n=${o.n} · ${outFormat}` +
      (refImages.length ? ` · 参考图 ${refImages.length} 张（edits）` : '') +
      (o.enhance ? ' · Prompt 增强开' : ' · Prompt 增强关')))
    console.log(C.dim('出图中…（H3 单张常见 10–60 秒；4K/组图更久；上限 ' + o.timeout + 's）'))
  }

  const t0 = Date.now()
  const { json, items, ms } = await callApi(endpoint, body, k.key, o.timeout, o.quiet, o.retry)

  fs.mkdirSync(outDir, { recursive: true })
  // --name 直接进文件名，消毒路径分隔符与前导点，防止把产物写出 outDir
  const safeName = String(o.name).replace(/[\\/:*?"<>|]/g, '_').replace(/^\.+/, '_') || 'minimax'
  const prefix = `${safeName}-${stamp()}`
  const saved = []
  const failed = []

  for (let i = 0; i < items.length; i++) {
    const it = items[i]
    if (!it.url && !it.b64_json) {
      failed.push(`第 ${i + 1} 张：${(it.error && it.error.message) || '未生成'}`)
      continue
    }
    const suffix = items.length > 1 ? `-${String(i + 1).padStart(2, '0')}` : ''
    const file = path.join(outDir, `${prefix}${suffix}${ext}`)
    let buf = null
    if (it.b64_json) {
      buf = Buffer.from(it.b64_json, 'base64')
      fs.writeFileSync(file, buf)
    } else {
      try {
        buf = await downloadTo(it.url, file, Math.min(o.timeout, 120))
      } catch (err) {
        console.error(C.warn(`⚠ 第 ${i + 1} 张下载失败：${err.message}`))
        console.error(C.warn(`  图片 URL（24 小时内有效，可手动下载）：${it.url}`))
        failed.push(`第 ${i + 1} 张下载失败`)
        continue
      }
    }
    const dim = imageSize(buf)
    // 像素读不出时（如 webp 某些形态）用响应里的 size 兜底
    let w = dim ? dim.w : null
    let h = dim ? dim.h : null
    if ((!w || !h) && it.size) {
      const p = parsePixels(it.size)
      if (p) { w = p.w; h = p.h }
    }
    saved.push({
      file,
      bytes: buf.length,
      width: w,
      height: h,
      url: it.url || null,
      revisedPrompt: it.revised_prompt || null,
    })
  }

  const elapsed = Date.now() - t0
  const usage = json.usage || null
  const requestId = json.request_id || null

  if (o.json) {
    console.log(JSON.stringify({
      ok: saved.length > 0,
      provider: 'minimax',
      model: model.id,
      modelKey: mkey,
      size: sizeLabel, n: o.n, format: outFormat,
      refCount: refImages.length,
      elapsedMs: elapsed,
      apiMs: ms,
      usage,
      requestId,
      revisedPrompts: saved.map((s) => s.revisedPrompt).filter(Boolean),
      files: saved.map((s) => s.file),
      images: saved.map(({ revisedPrompt, ...rest }) => rest),
      failed,
    }))
    return
  }

  if (o.quiet) {
    for (const s of saved) console.log(s.file)
    return
  }

  console.log('')
  console.log(C.ok(`✓ 出图完成：${saved.length} 张 · 用时 ${(elapsed / 1000).toFixed(1)}s`) +
    C.dim(usage ? ` · 计量 ${JSON.stringify(usage)}` : ''))
  for (const s of saved) {
    console.log(`  ${s.file}`)
    console.log(C.dim(`    ${s.width ? s.width + '×' + s.height : '分辨率未知'} · ${human(s.bytes)}`))
  }
  if (failed.length) console.log(C.warn('⚠ ' + failed.join('；')))
  console.log(C.dim(`\n落盘目录：${outDir}`))
}

main().catch((err) => {
  console.error(C.err('✗ ' + (err && err.message ? err.message : String(err))))
  process.exit(1)
})
