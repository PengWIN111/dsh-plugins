#!/usr/bin/env node
/**
 * 千问出图（阿里云百炼 Model Studio · DashScope 同步接口）
 * ---------------------------------------------------------------------------
 * 用法：
 *   node scripts\qwen-draw.cjs "一张……的海报" [选项]
 *
 * 关键事实（2026-09-18 核对官方文档 help.aliyun.com/zh/model-studio/qwen-image-generation-and-editing-api-reference）：
 *   - 端点 POST https://dashscope.aliyuncs.com/api/v1/services/aigc/multimodal-generation/generation
 *     （同步调用；新域名 {WorkspaceId}.cn-beijing.maas.aliyuncs.com 是可选迁移，官方明说"现有域名仍可正常使用"）
 *   - 鉴权 Authorization: Bearer <DASHSCOPE_API_KEY>
 *   - 模型：qwen-image-3.0-pro / qwen-image-3.0（千问-图像生成与编辑 3.0）
 *     · 文生图 T2I + 图生图/编辑 I2I（参考图 1–3 张）
 *     · n 1–6 张；size 形如 "2048*2048"，总像素 512*512 ～ 2048*2048，宽高比 1:8 ～ 8:1
 *     · 输出固定 PNG；图片 URL 只保留 24 小时 ⇒ 本脚本一律立刻下载落盘
 *   - 返回结构：output.choices[].message.content[].image（URL）
 *
 * key 不放这里、不进对话、不打印。读取顺序：
 *   1) 环境变量 DASHSCOPE_API_KEY / QWEN_API_KEY / ALIYUN_API_KEY
 *   2) ~/.dsh/.credentials.yaml 里的 DASHSCOPE_API_KEY（与本机其它脚本同约定）
 *   3) ~/.dsh/.env 里的 DASHSCOPE_API_KEY=xxx
 *
 * 选项见 --help。
 */
'use strict'

const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')

// 2026-10-30 随插件发布：不再假设「脚本住在 <工作区>\工具\<子目录>\」，
// 工作区根由环境变量给出，缺省回退当前工作目录（插件调用时总会显式传 --out 绝对路径）。
const WORKSPACE_ROOT = process.env.DSH_WORKSPACE || process.env.DSH_WORKSPACE_ROOT || process.cwd()
const ENDPOINT = 'https://dashscope.aliyuncs.com/api/v1/services/aigc/multimodal-generation/generation'
// 落盘目录与 Seedream 一致（用户 2026-09-18 拍板「沿用 交付\Seedream出图」）。
const DEFAULT_OUT = path.join(WORKSPACE_ROOT, '交付', 'Seedream出图')

/**
 * 模型档案。
 *   id       —— 发给 API 的模型名
 *   label    —— 人话名（日志/卡片用）
 *   tiers    —— 支持的尺寸档位（脚本内映射成显式像素）
 *   maxN     —— 单次最多出几张（官方 1–6）
 *   maxRefs  —— 参考图上限（官方 I2I 支持 1–3 张）
 */
const MODELS = {
  'qwen-3.0-pro': {
    id: 'qwen-image-3.0-pro',
    label: '千问 图像生成与编辑 3.0 Pro',
    tiers: ['1K', '2K'],
    maxN: 6,
    maxRefs: 3,
    note: 'T2I/I2I；中文文字与图像编辑最强；输出 PNG',
  },
  'qwen-3.0': {
    id: 'qwen-image-3.0',
    label: '千问 图像生成与编辑 3.0',
    tiers: ['1K', '2K'],
    maxN: 6,
    maxRefs: 3,
    note: 'T2I/I2I；兼顾质量与速度；输出 PNG',
  },
}
const MODEL_ALIAS = {
  'qwen-3.0-pro': 'qwen-3.0-pro', 'qwen-3.0pro': 'qwen-3.0-pro', 'qwen-image-3.0-pro': 'qwen-3.0-pro',
  'qwen-3.0': 'qwen-3.0', 'qwen3.0': 'qwen-3.0', 'qwen-image-3.0': 'qwen-3.0',
}

/** 档位 → 官方推荐显式像素（1:1 方图）。 */
const TIER_PIXELS = { '1K': '1024*1024', '2K': '2048*2048' }
/** 官方推荐分辨率白名单（不在表里也能用，只是会提示一句）。 */
const RECOMMENDED = {
  '1024*1024': '1:1（1K）', '2048*2048': '1:1（2K，面积上限）',
  '1664*928': '16:9', '928*1664': '9:16',
  '1472*1104': '4:3', '1104*1472': '3:4',
  '2048*1152': '16:9（2K）', '1152*2048': '9:16（2K）',
}
const AREA_MIN = 512 * 512          // 262144
const AREA_MAX = 2048 * 2048        // 4194304
const RATIO_MAX = 8                 // 宽高比上限 8:1 / 1:8
const MAX_REF_BYTES = 10 * 1024 * 1024 // 官方单张参考图上限 10 MB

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
  } catch { /* 读不出不影响主流程 */ }
  return null
}

const MIME = {
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.webp': 'image/webp', '.bmp': 'image/bmp', '.gif': 'image/gif',
  '.tif': 'image/tiff', '.tiff': 'image/tiff',
}

/** 把 "2048x2048" / "2048*2048" / "2048×2048" 归一成 {w,h}；非法返回 null。 */
function parsePixels(s) {
  const m = /^(\d{2,5})\s*[xX*×]\s*(\d{2,5})$/.exec(String(s).trim())
  if (!m) return null
  const w = Number(m[1])
  const h = Number(m[2])
  if (!(w > 0 && h > 0)) return null
  return { w, h }
}

/** 从字节头嗅探真实图片格式（2026-10-30 安全加固：防「改扩展名」绕过白名单）；认不出返回 null */
function sniffImage(buf) {
  if (buf.length < 12) return null
  if (buf.length > 24 && buf.toString('ascii', 1, 4) === 'PNG') return 'png'
  if (buf[0] === 0xff && buf[1] === 0xd8) return 'jpeg'
  if (buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return 'webp'
  if (buf.toString('ascii', 0, 2) === 'BM') return 'bmp'
  if (buf.toString('ascii', 0, 4) === 'GIF8') return 'gif'
  if (buf[0] === 0x49 && buf[1] === 0x49 && buf[2] === 0x2a && buf[3] === 0x00) return 'tiff'
  if (buf[0] === 0x4d && buf[1] === 0x4d && buf[2] === 0x00 && buf[3] === 0x2a) return 'tiff'
  if (buf.toString('ascii', 4, 8) === 'ftyp') {
    const brand = buf.toString('ascii', 8, 12).toLowerCase()
    if (brand.startsWith('hei') || brand.startsWith('mif1') || brand.startsWith('msf1') || brand.startsWith('avif')) return 'heic'
  }
  return null
}

/** 扩展名 → sniffImage 的期望值（heif/avif 都按 heic 家族放行） */
const EXPECT_FAMILY = {
  png: 'png', jpg: 'jpeg', jpeg: 'jpeg', webp: 'webp', bmp: 'bmp', gif: 'gif',
  tif: 'tiff', tiff: 'tiff', heic: 'heic', heif: 'heic',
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
${C.bold('千问出图')} · 阿里云百炼 DashScope（同步接口）

用法
  node scripts\\qwen-draw.cjs "提示词" [选项]

模型
  --model qwen-3.0-pro|qwen-3.0   默认 qwen-3.0-pro
                                  （= qwen-image-3.0-pro / qwen-image-3.0）

出图
  --size 2K|1K|WxH           默认 2K（= 2048*2048）；也可 "2048x1152" 这类显式像素
                             总像素需在 512*512 ～ 2048*2048，宽高比 1:8 ～ 8:1
  --n <1-6>                  出图张数，默认 1
  --image <路径|URL>         参考图（图生图/编辑），可重复，最多 3 张；本地文件自动转 data URI
  --allow-outside            允许把工作区外的本地文件当参考图（默认拒绝，防误传本机文件）
  --negative <文本>          反向提示词（≤500 字符）
  --seed <整数>              随机种子 [0,2147483647]
  --watermark                加 "Qwen-Image" 水印（默认不加）
  --no-extend                关闭提示词智能改写（默认开启）
  --timeout <秒>             单次请求超时，默认 300

落盘
  --out <目录>               默认 交付\\Seedream出图（与 Seedream 同目录）
  --name <前缀>              文件名前缀，默认 qwen

其它
  --dry-run                  只打印将发送的请求体，不调 API、不需要 key
  --check-key                只报 key 是否就位（报来源名，绝不打印 key 本身）
  --probe                    只验端点可达性（无 key 探针；401 = 通路正常、属预期）
  --json                     把结果以单行 JSON 输出（便于脚本消费）
  --quiet                    只打印落盘路径
  --help                     本帮助

示例
  node scripts\\qwen-draw.cjs "水墨风格的庐山云海，留白，竖幅"
  node scripts\\qwen-draw.cjs "把背景换成雪天" --image 参考图.png --model qwen-3.0-pro
  node scripts\\qwen-draw.cjs "四个节气海报" --n 4 --size 2048x1152
`

function parseArgs(argv) {
  const o = {
    prompt: '', model: 'qwen-3.0-pro', size: null, n: 1, images: [], negative: null,
    seed: null, watermark: false, extend: true, timeout: 300, out: null, name: 'qwen',
    dryRun: false, checkKey: false, probe: false, json: false, quiet: false, help: false,
    allowOutside: false,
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
      case '--n': o.n = Number(take()); break
      case '--image': o.images.push(take()); break
      case '--negative': case '--negative-prompt': o.negative = take(); break
      case '--seed': o.seed = Number(take()); break
      case '--out': o.out = take(); break
      case '--name': o.name = take(); break
      case '--allow-outside': o.allowOutside = true; break
      case '--timeout': o.timeout = Number(take()); break
      case '--watermark': o.watermark = true; break
      case '--no-extend': o.extend = false; break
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
  return o
}

// ---------------------------------------------------------------------------
// key 读取（只报来源，不打印值）
// ---------------------------------------------------------------------------

function resolveKey() {
  for (const envName of ['DASHSCOPE_API_KEY', 'QWEN_API_KEY', 'ALIYUN_API_KEY']) {
    const v = process.env[envName]
    if (v && v.trim()) return { key: v.trim(), source: `环境变量 ${envName}` }
  }
  const home = os.homedir()
  const credPath = path.join(home, '.dsh', '.credentials.yaml')
  try {
    const y = fs.readFileSync(credPath, 'utf8')
    const m = y.match(/^\s*DASHSCOPE_API_KEY:\s*(.+)$/m)
    if (m) {
      const v = m[1].trim().replace(/^["']|["']$/g, '')
      if (v) return { key: v, source: '~/.dsh/.credentials.yaml 的 DASHSCOPE_API_KEY' }
    }
  } catch { /* 文件不存在＝正常情况之一 */ }
  const envPath = path.join(home, '.dsh', '.env')
  try {
    const t = fs.readFileSync(envPath, 'utf8')
    const m = t.match(/^\s*(?:export\s+)?DASHSCOPE_API_KEY\s*=\s*(.+)$/m)
    if (m) {
      const v = m[1].trim().replace(/^["']|["']$/g, '')
      if (v) return { key: v, source: '~/.dsh/.env 的 DASHSCOPE_API_KEY' }
    }
  } catch { /* 同上 */ }
  return null
}

const KEY_HELP = `
没找到阿里云百炼 API Key（DASHSCOPE_API_KEY）。任选一种放法（${C.bold('不要把 key 发到对话里')}）：

  A) 写进 ~\\.dsh\\.credentials.yaml 的 refs: 块下（推荐，与本机其它脚本同约定）
     注意两空格缩进： refs:  /  （缩进）DASHSCOPE_API_KEY: 你的key
     ⚠ 别放顶层！DSH 凭证文件只允许 version/refs/records 三个顶层键，
       顶层写 DASHSCOPE_API_KEY 会让 DSH 直接起不来。

  B) 写进 ~\\.dsh\\.env
     加一行： DASHSCOPE_API_KEY=你的key

  C) 临时用环境变量（只在当前进程有效）
     $env:DASHSCOPE_API_KEY = "你的key"

没有 key 的话：阿里云百炼控制台 → API-KEY 管理 → 创建；再在「模型广场」开通
「千问-图像生成与编辑 3.0」（qwen-image-3.0 / qwen-image-3.0-pro）。
`

// ---------------------------------------------------------------------------
// 请求
// ---------------------------------------------------------------------------

async function callApi(body, key, timeoutSec, quiet) {
  let lastErr = null
  for (let attempt = 1; attempt <= 3; attempt++) {
    const ac = new AbortController()
    const timer = setTimeout(() => ac.abort(), timeoutSec * 1000)
    const t0 = Date.now()
    try {
      const res = await fetch(ENDPOINT, {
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

      const images = collectImages(json)
      if (res.ok && images.length) return { json, images, ms: Date.now() - t0 }

      const emsg = json
        ? [json.code, json.message].filter(Boolean).join(' ').trim() || text.slice(0, 400)
        : (text || '').slice(0, 400)

      // 可重试：限流 / 服务端错误
      if (res.status === 429 || res.status >= 500) {
        lastErr = new Error(`HTTP ${res.status} ${emsg}`)
        if (attempt < 3) {
          const wait = attempt === 1 ? 2000 : 6000
          if (!quiet) console.error(C.warn(`… HTTP ${res.status}，${wait / 1000}s 后重试（第 ${attempt + 1}/3 次）`))
          await sleep(wait)
          continue
        }
      }
      const hint = res.status === 401 || res.status === 403
        ? `\n  鉴权失败：key 无效、未开通「千问-图像生成与编辑」，或该 key 属于另一个地域（北京/新加坡的 key 与端点不可混用）。`
        : res.status === 400
          ? `\n  参数被拒：检查 --size 是否在 512*512 ～ 2048*2048 面积区间、--n 是否 ≤6、参考图是否 ≤3 张。`
          : ''
      const e = new Error(
        (res.ok && images.length === 0 ? 'HTTP 200 但响应里没有图片 URL：' : `HTTP ${res.status} · `) + emsg + hint)
      e.noRetry = true
      throw e
    } catch (err) {
      clearTimeout(timer)
      if (err.noRetry) throw err
      lastErr = err.name === 'AbortError'
        ? new Error(`请求超时（>${timeoutSec}s）。组图/大图会慢，可用 --timeout 加大。`)
        : err
      if (attempt < 3) {
        const wait = attempt === 1 ? 2000 : 6000
        if (!quiet) console.error(C.warn(`… ${lastErr.message}，${wait / 1000}s 后重试（第 ${attempt + 1}/3 次）`))
        await sleep(wait)
        continue
      }
    }
  }
  throw lastErr || new Error('请求失败（原因未知）')
}

/**
 * 从响应里收集所有图片 URL。
 * 主线：output.choices[].message.content[].image（同步接口）。
 * 兜底：output.results[].url（老式 text2image 形态，容错而已）。
 */
function collectImages(json) {
  const out = []
  try {
    const choices = json && json.output && Array.isArray(json.output.choices) ? json.output.choices : []
    for (const ch of choices) {
      const content = ch && ch.message && Array.isArray(ch.message.content) ? ch.message.content : []
      for (const c of content) {
        if (c && typeof c.image === 'string' && c.image) out.push(c.image)
      }
    }
    const results = json && json.output && Array.isArray(json.output.results) ? json.output.results : []
    for (const r of results) {
      if (r && typeof r.url === 'string' && r.url) out.push(r.url)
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

// ---------------------------------------------------------------------------
// 主流程
// ---------------------------------------------------------------------------

async function main() {
  const o = parseArgs(process.argv.slice(2))

  if (o.help) { console.log(USAGE); return }

  // 端点可达性探针（不带有效 key；401/403 = 网络与路径都正确，属预期）
  if (o.probe) {
    const t0 = Date.now()
    try {
      const res = await fetch(ENDPOINT, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer probe-no-key' },
        body: JSON.stringify({ model: MODELS['qwen-3.0-pro'].id, input: { messages: [{ role: 'user', content: [{ text: 'probe' }] }] } }),
        signal: AbortSignal.timeout(20000),
      })
      const text = (await res.text()).slice(0, 200)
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
  const mkey = MODEL_ALIAS[String(o.model).toLowerCase()]
  if (!mkey) die(`未知模型 ${o.model}（可选 qwen-3.0-pro / qwen-3.0）`)
  const model = MODELS[mkey]

  // key 检查
  if (o.checkKey) {
    const k = resolveKey()
    if (k) {
      console.log(C.ok(`✓ key 已就位（来源：${k.source}，长度 ${k.key.length}，不打印内容）`))
      console.log(C.dim(`  默认模型：${model.label}  ${model.id}`))
      return
    }
    console.log(C.err('✗ 未找到 key'))
    console.log(KEY_HELP)
    process.exit(2)
  }

  if (!o.prompt && !o.dryRun) die('缺少提示词。例：node scripts\\qwen-draw.cjs "一只猫"')

  // 尺寸：档位 → 显式像素；显式像素 → 校验面积/比例
  let size = o.size || '2K'
  const tier = String(size).toUpperCase()
  if (TIER_PIXELS[tier]) {
    if (!model.tiers.includes(tier)) die(`${model.label} 不支持 --size ${size}（支持：${model.tiers.join(' / ')}）`)
    size = TIER_PIXELS[tier]
  } else {
    // 认得出是"档位写法但不是本家支持的档"时，给一句对症的话（千问最高 2K）
    if (/^\d+\s*K$/i.test(String(o.size || ''))) {
      die(`--size ${o.size} 千问不支持：千问 3.0 的输出上限是 2048*2048（总像素 ≤ ${AREA_MAX}），` +
        `只有 1K / 2K 两档，或直接给显式像素（如 "2048x1152"）。要 3K/4K 请用 Seedream 档位。`)
    }
    const px = parsePixels(size)
    if (!px) die(`--size 格式不对：给档位（1K / 2K）或显式像素 "宽x高"（如 "2048x1152"），收到 ${JSON.stringify(o.size)}`)
    const area = px.w * px.h
    if (area < AREA_MIN || area > AREA_MAX) {
      die(`--size ${px.w}x${px.h} 超出千问支持的总像素区间（512*512 ～ 2048*2048，即 ${AREA_MIN} ～ ${AREA_MAX} 像素；你给了 ${area}）`)
    }
    const ratio = Math.max(px.w / px.h, px.h / px.w)
    if (ratio > RATIO_MAX) die(`--size ${px.w}x${px.h} 宽高比 ${ratio.toFixed(2)}:1 超过官方上限 8:1`)
    size = `${px.w}*${px.h}`
    if (!RECOMMENDED[size] && !o.quiet && !o.json) {
      console.error(C.warn(`… 提示：${size} 不在官方推荐列表（${Object.keys(RECOMMENDED).join(' / ')}），可能被拒或效果一般`))
    }
  }

  if (!Number.isInteger(o.n) || o.n < 1 || o.n > model.maxN) die(`--n 必须是 1–${model.maxN} 的整数`)
  if (o.seed !== null && (!Number.isInteger(o.seed) || o.seed < 0 || o.seed > 2147483647)) {
    die('--seed 必须是 0–2147483647 的整数')
  }
  if (o.negative && o.negative.length > 500) die(`--negative 超过 500 字符（当前 ${o.negative.length}）`)

  // 参考图（I2I）：本地文件转 data URI
  const refImages = []
  for (const raw of o.images) {
    if (/^https?:\/\//i.test(raw) || raw.startsWith('data:')) {
      refImages.push(raw)
      continue
    }
    const p = path.isAbsolute(raw) ? raw : path.resolve(process.cwd(), raw)
    if (!fs.existsSync(p)) die(`参考图不存在：${p}`)
    // 2026-10-30 安全加固：本机图片会被 base64 上传到厂商端点 ⇒ 默认只接受工作区内的文件
    if (!o.allowOutside && !insideWorkspace(p)) {
      die(`参考图不在工作区内：${p}\n（默认只允许工作区内的文件；确要传工作区外文件，显式加 --allow-outside）`)
    }
    const st = fs.statSync(p)
    if (st.size > MAX_REF_BYTES) die(`参考图 ${path.basename(p)} 为 ${human(st.size)}，超过官方 10 MB 上限`)
    const ext = path.extname(p).toLowerCase()
    const mime = MIME[ext]
    if (!mime) die(`参考图格式不支持：${ext}（支持 jpeg/png/webp/bmp/gif/tiff）`)
    // 2026-10-30 安全加固：光看扩展名能被「改后缀」绕过 ⇒ 再按字节头核验真实格式
    const head = Buffer.alloc(32)
    const fd = fs.openSync(p, 'r')
    let headLen = 0
    try { headLen = fs.readSync(fd, head, 0, 32, 0) } finally { fs.closeSync(fd) }
    const sniffed = sniffImage(head.subarray(0, headLen))
    const want = EXPECT_FAMILY[ext.slice(1)]
    if (!sniffed) die(`参考图内容不是可识别的图片：${path.basename(p)}（扩展名是 ${ext}，但文件头对不上）`)
    if (want && sniffed !== want) die(`参考图内容与扩展名不符：${path.basename(p)} 扩展名 ${ext}，实际是 ${sniffed}`)
    refImages.push(`data:${mime};base64,${fs.readFileSync(p).toString('base64')}`)
  }
  if (refImages.length > model.maxRefs) {
    die(`参考图最多 ${model.maxRefs} 张（你给了 ${refImages.length} 张）——千问 3.0 的 I2I 只接受 1–3 张`)
  }

  // 组装请求体
  const content = []
  for (const img of refImages) content.push({ image: img })
  content.push({ text: o.prompt })
  const parameters = {
    n: o.n,
    size,
    watermark: o.watermark,
    prompt_extend: o.extend,
  }
  if (o.negative) parameters.negative_prompt = o.negative
  if (o.seed !== null) parameters.seed = o.seed

  const body = { model: model.id, input: { messages: [{ role: 'user', content }] }, parameters }

  if (o.dryRun) {
    const shown = JSON.parse(JSON.stringify(body))
    for (const c of shown.input.messages[0].content) {
      if (typeof c.image === 'string' && c.image.startsWith('data:')) c.image = '<data-uri 已省略>'
    }
    console.log(C.dim('— dry-run：不会调用 API、不需要 key —'))
    console.log(JSON.stringify({ url: ENDPOINT, headers: { Authorization: 'Bearer <不打印>' }, body: shown }, null, 2))
    return
  }

  // key
  const k = resolveKey()
  if (!k) {
    console.error(C.err('✗ 未找到阿里云百炼 API Key（DASHSCOPE_API_KEY）'))
    console.error(KEY_HELP)
    process.exit(2)
  }

  // 落盘目录
  const outDir = o.out
    ? (path.isAbsolute(o.out) ? o.out : path.join(WORKSPACE_ROOT, o.out))
    : DEFAULT_OUT

  if (!o.quiet && !o.json) {
    console.log(C.dim(`模型 ${model.label}（${model.id}）· size=${size} · n=${o.n} · png` +
      (refImages.length ? ` · 参考图 ${refImages.length} 张（I2I）` : '')))
    console.log(C.dim('出图中…（千问通常 10–40 秒；组图更久；上限 ' + o.timeout + 's）'))
  }

  const t0 = Date.now()
  const { json, images, ms } = await callApi(body, k.key, o.timeout, o.quiet)

  fs.mkdirSync(outDir, { recursive: true })
  // 2026-10-30 安全加固：--name 直接进文件名，消毒路径分隔符与前导点，防止把产物写出 outDir
  const safeName = String(o.name).replace(/[\\/:*?"<>|]/g, '_').replace(/^\.+/, '_') || 'qwen'
  const prefix = `${safeName}-${stamp()}`
  const saved = []

  for (let i = 0; i < images.length; i++) {
    const url = images[i]
    const suffix = images.length > 1 ? `-${String(i + 1).padStart(2, '0')}` : ''
    const file = path.join(outDir, `${prefix}${suffix}.png`)
    let buf = null
    try {
      buf = await downloadTo(url, file, Math.min(o.timeout, 120))
    } catch (err) {
      console.error(C.warn(`⚠ 第 ${i + 1} 张下载失败：${err.message}`))
      console.error(C.warn(`  图片 URL（24 小时内有效，可手动下载）：${url}`))
      continue
    }
    const dim = imageSize(buf)
    saved.push({
      file,
      bytes: buf.length,
      width: dim ? dim.w : null,
      height: dim ? dim.h : null,
      url,
    })
  }

  const elapsed = Date.now() - t0
  const usage = json.usage || null
  const requestId = json.request_id || null

  if (o.json) {
    console.log(JSON.stringify({
      ok: saved.length > 0,
      provider: 'dashscope',
      model: model.id,
      modelKey: mkey,
      size, n: o.n, format: 'png',
      refCount: refImages.length,
      elapsedMs: elapsed,
      apiMs: ms,
      usage,
      requestId,
      files: saved.map((s) => s.file),
      images: saved,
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
  console.log(C.dim(`\n落盘目录：${outDir}`))
}

main().catch((err) => {
  console.error(C.err('✗ ' + (err && err.message ? err.message : String(err))))
  process.exit(1)
})
