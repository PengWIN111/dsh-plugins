#!/usr/bin/env node
/**
 * Seedream 出图（火山方舟 Ark · Images API）
 * ---------------------------------------------------------------------------
 * 用法：
 *   node scripts\draw.cjs "一张……的海报" [选项]
 *
 * 关键事实（2026-09-15 核对）：
 *   - 端点 POST https://ark.cn-beijing.volces.com/api/v3/images/generations
 *   - 鉴权 Authorization: Bearer <ARK_API_KEY>
 *   - 返回的图片 URL 只保留 24 小时 ⇒ 本脚本一律立刻下载落盘
 *   - 模型：pro = doubao-seedream-5-0-pro-260628（单张终稿，1K/2K）
 *           lite = doubao-seedream-5-0-260128（默认｜2K/3K/4K｜组图｜联网搜索）
 *   - 5.0 Pro 拒绝 sequential_image_generation / stream / tools，传了会报错
 *
 * key 不放这里、不进对话、不打印。读取顺序：
 *   1) 环境变量 ARK_API_KEY / SEEDREAM_API_KEY
 *   2) ~/.dsh/.credentials.yaml 里的 ARK_API_KEY（与 DSH 生态其它脚本同约定）
 *   3) ~/.dsh/.env 里的 ARK_API_KEY=xxx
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
const ENDPOINT = 'https://ark.cn-beijing.volces.com/api/v3/images/generations'
const DEFAULT_OUT = path.join(WORKSPACE_ROOT, 'seedream-out')

/** 模型档案：id / 支持的尺寸档 / 是否支持组图 / 输出格式 */
const MODELS = {
  pro: {
    id: 'doubao-seedream-5-0-pro-260628',
    label: 'Seedream 5.0 Pro',
    sizes: ['1K', '2K'],
    sets: false,
    formats: ['png', 'jpeg'],
    outputFormatParam: true,
    note: '单张终稿；画质最好；不支持组图/联网搜索',
  },
  lite: {
    id: 'doubao-seedream-5-0-260128',
    label: 'Seedream 5.0 Lite',
    sizes: ['2K', '3K', '4K'],
    sets: true,
    formats: ['png', 'jpeg'],
    outputFormatParam: true,
    note: '默认档；支持组图(最多15张)/4K/联网搜索；最便宜',
  },
  '4-5': {
    id: 'doubao-seedream-4-5-251128',
    label: 'Seedream 4.5',
    sizes: ['2K', '4K'],
    sets: true,
    formats: ['jpeg'],
    outputFormatParam: false, // 官方：output_format 仅 5.0 Pro/Lite 支持，4.5 默认 jpeg
    note: '多图融合一致性最稳（上一代）',
  },
  '4-0': {
    id: 'doubao-seedream-4-0-250828',
    label: 'Seedream 4.0',
    sizes: ['1K', '2K', '4K'],
    sets: true,
    formats: ['jpeg'],
    outputFormatParam: false,
    note: '最便宜的 4K 档（上一代）',
  },
}
const MODEL_ALIAS = {
  pro: 'pro', '5.0-pro': 'pro', '5-pro': 'pro', '5.0pro': 'pro',
  lite: 'lite', '5.0': 'lite', '5.0-lite': 'lite', '5-lite': 'lite',
  '4.5': '4-5', '4-5': '4-5', '4.0': '4-0', '4-0': '4-0',
}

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

/** 从字节头读图片真实像素（用于核验实际出图分辨率）；读不出返回 null */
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
      if (buf.toString('ascii', 12, 16) === 'VP8X') {
        return { w: 1 + buf.readUIntLE(24, 3), h: 1 + buf.readUIntLE(27, 3), fmt: 'webp' }
      }
    }
  } catch { /* 读不出就算了，不影响主流程 */ }
  return null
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

const MIME = {
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.webp': 'image/webp', '.bmp': 'image/bmp', '.gif': 'image/gif',
  '.tif': 'image/tiff', '.tiff': 'image/tiff', '.heic': 'image/heic', '.heif': 'image/heif',
}
const MAX_REF_BYTES = 30 * 1024 * 1024 // 官方单张参考图上限 30 MB

// ---------------------------------------------------------------------------
// 参数解析
// ---------------------------------------------------------------------------

const USAGE = `
${C.bold('Seedream 出图')} · 火山方舟 Ark Images API

用法
  node scripts\\draw.cjs "提示词" [选项]

模型
  --model pro|lite|4-5|4-0    默认 lite（= doubao-seedream-5-0-260128）
                              pro = 5.0 Pro 单张终稿；lite = 5.0 Lite 组图/4K

出图
  --size 2K|3K|4K|1K|WxH     引号包住（如 "2048x2048"）；默认 2K
  --n <1-15>                 组图张数，>1 时自动开 sequential（仅 lite/4.5/4.0）
  --image <路径|URL>         参考图，可重复；本地文件自动转 data URI
  --allow-outside            允许把工作区外的本地文件当参考图（默认拒绝，防误传本机文件）
  --format png|jpeg          默认跟随模型（5.0 系 png；4.x 只有 jpeg）
  --watermark                加「AI 生成」水印（默认不加）
  --b64                      要求 b64_json 返回（不占 24h URL，流量更大）
  --timeout <秒>             单次请求超时，默认 300

落盘
  --out <目录>               默认 <工作区>\\seedream-out（相对路径按工作区根解析）
  --name <前缀>              文件名前缀，默认 seedream

其它
  --dry-run                  只打印将发送的请求体，不调 API、不需要 key
  --check-key                只报 key 是否就位（报来源名，绝不打印 key 本身）
  --probe                    只验端点可达性（无 key 探针；401=通路正常、属预期）
  --json                     把结果以单行 JSON 输出（便于脚本消费）
  --quiet                    只打印落盘路径
  --help                     本帮助

示例
  node scripts\\draw.cjs "深海霓虹风格的鲸鱼，极简，16:10"
  node scripts\\draw.cjs "产品海报" --model pro --size 2K
  node scripts\\draw.cjs "同一角色的四种表情" --n 4 --size 4K
  node scripts\\draw.cjs "换蓝色外套" --image 参考图.png --model pro
`

function parseArgs(argv) {
  const o = {
    prompt: '', model: 'lite', size: null, n: 1, images: [], format: null,
    watermark: false, b64: false, timeout: 300, out: null, name: 'seedream',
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
      case '--format': o.format = take(); break
      case '--out': o.out = take(); break
      case '--name': o.name = take(); break
      case '--allow-outside': o.allowOutside = true; break
      case '--timeout': o.timeout = Number(take()); break
      case '--watermark': o.watermark = true; break
      case '--b64': o.b64 = true; break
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
  for (const envName of ['ARK_API_KEY', 'SEEDREAM_API_KEY', 'VOLC_ARK_API_KEY']) {
    const v = process.env[envName]
    if (v && v.trim()) return { key: v.trim(), source: `环境变量 ${envName}` }
  }
  const home = os.homedir()
  const credPath = path.join(home, '.dsh', '.credentials.yaml')
  try {
    const y = fs.readFileSync(credPath, 'utf8')
    const m = y.match(/^\s*ARK_API_KEY:\s*(.+)$/m) || y.match(/^\s*SEEDREAM_API_KEY:\s*(.+)$/m)
    if (m) {
      const v = m[1].trim().replace(/^["']|["']$/g, '')
      if (v) return { key: v, source: '~/.dsh/.credentials.yaml 的 ARK_API_KEY' }
    }
  } catch { /* 文件不存在＝正常情况之一 */ }
  const envPath = path.join(home, '.dsh', '.env')
  try {
    const t = fs.readFileSync(envPath, 'utf8')
    const m = t.match(/^\s*(?:export\s+)?ARK_API_KEY\s*=\s*(.+)$/m)
    if (m) {
      const v = m[1].trim().replace(/^["']|["']$/g, '')
      if (v) return { key: v, source: '~/.dsh/.env 的 ARK_API_KEY' }
    }
  } catch { /* 同上 */ }
  return null
}

const KEY_HELP = `
没找到 Ark API Key。任选一种放法（${C.bold('不要把 key 发到对话里')}）：

  A) 写进 ~\\.dsh\\.credentials.yaml 的 refs: 块下（推荐，与本机其它脚本同约定）
     注意两空格缩进： refs:  /  （缩进）ARK_API_KEY: 你的key
     ⚠ 别放顶层！DSH 凭证文件只允许 version/refs/records 三个顶层键，
       顶层写 ARK_API_KEY 会让 DSH 直接起不来（本脚本的正则不锚定缩进，放 refs: 下同样可读）。

  B) 写进 ~\\.dsh\\.env
     加一行： ARK_API_KEY=你的key

  C) 临时用环境变量（只在当前进程有效）
     $env:ARK_API_KEY = "你的key"

没有 key 的话：火山方舟控制台 → 开通「豆包·Seedream」图像生成 → API Key 管理 → 新建。
`

// ---------------------------------------------------------------------------
// 请求
// ---------------------------------------------------------------------------

async function callApi(body, key, timeoutSec, quiet) {
  const url = ENDPOINT
  let lastErr = null
  for (let attempt = 1; attempt <= 3; attempt++) {
    const ac = new AbortController()
    const timer = setTimeout(() => ac.abort(), timeoutSec * 1000)
    const t0 = Date.now()
    try {
      const res = await fetch(url, {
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

      if (res.ok && json && Array.isArray(json.data) && json.data.length) {
        return { json, ms: Date.now() - t0 }
      }

      const emsg = json && json.error
        ? `${json.error.code || ''} ${json.error.message || ''}`.trim()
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
      // 不可重试：4xx 参数/鉴权问题，直接把上游原话抛出来
      const hint = res.status === 401 || res.status === 403
        ? `\n  鉴权失败：key 无效、未开通「豆包·Seedream」图像生成，或该 key 未授权此模型。`
        : res.status === 400
          ? `\n  参数被拒：检查 --size 是否超出该模型档位、--n 是否用在 Pro 上（Pro 不支持组图）。`
          : ''
      const e = new Error(`HTTP ${res.status} · ${emsg}${hint}`)
      e.noRetry = true
      throw e
    } catch (err) {
      clearTimeout(timer)
      if (err.noRetry) throw err
      lastErr = err.name === 'AbortError'
        ? new Error(`请求超时（>${timeoutSec}s）。组图/4K 会慢，可用 --timeout 加大。`)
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

  // 端点可达性探针（不带 key；401/403 = 网络与路径都正确，属预期结果）
  if (o.probe) {
    const t0 = Date.now()
    try {
      const res = await fetch(ENDPOINT, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer probe-no-key' },
        body: JSON.stringify({ model: MODELS.lite.id, prompt: 'probe', size: '2K' }),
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
  if (!mkey) die(`未知模型 ${o.model}（可选 pro / lite / 4-5 / 4-0）`)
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

  if (!o.prompt && !o.dryRun) die('缺少提示词。例：node scripts\\draw.cjs "一只鲸鱼"')

  // 尺寸 / 张数 / 格式校验
  const size = o.size || '2K'
  const isPreset = ['1K', '2K', '3K', '4K'].includes(size.toUpperCase())
  if (isPreset && !model.sizes.includes(size.toUpperCase())) {
    die(`${model.label} 不支持 --size ${size}（支持：${model.sizes.join(' / ')}，或直接写 WxH 像素）`)
  }
  if (!Number.isInteger(o.n) || o.n < 1 || o.n > 15) die('--n 必须是 1–15 的整数')
  if (o.n > 1 && !model.sets) {
    die(`${model.label} 不支持组图（--n ${o.n}）。组图请用 --model lite / 4-5 / 4-0。`)
  }
  // 输出格式：默认跟随模型（5.0 系 png，4.x 只有 jpeg）
  const format = o.format || (model.formats.includes('png') ? 'png' : model.formats[0])
  if (!model.formats.includes(format)) {
    die(`${model.label} 的输出格式只支持 ${model.formats.join(' / ')}（你给了 --format ${format}）`)
  }

  // 参考图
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
    if (st.size > MAX_REF_BYTES) die(`参考图 ${path.basename(p)} 为 ${human(st.size)}，超过官方 30 MB 上限`)
    const ext = path.extname(p).toLowerCase()
    const mime = MIME[ext]
    if (!mime) die(`参考图格式不支持：${ext}（支持 jpeg/png/webp/bmp/tiff/gif/heic/heif）`)
    // 2026-10-30 安全加固：光看扩展名能被「改后缀」绕过 ⇒ 再按字节头核验真实格式
    const head = Buffer.alloc(32)
    const fd = fs.openSync(p, 'r')
    let headLen = 0
    try { headLen = fs.readSync(fd, head, 0, 32, 0) } finally { fs.closeSync(fd) }
    const sniffed = sniffImage(head.subarray(0, headLen))
    const want = EXPECT_FAMILY[ext.slice(1)]
    if (!sniffed) die(`参考图内容不是可识别的图片：${path.basename(p)}（扩展名是 ${ext}，但文件头对不上）`)
    if (want && sniffed !== want) die(`参考图内容与扩展名不符：${path.basename(p)} 扩展名 ${ext}，实际是 ${sniffed}`)
    const b64 = fs.readFileSync(p).toString('base64')
    refImages.push(`data:${mime};base64,${b64}`)
  }

  // 组装请求体（只放该模型支持的字段——Pro 传多余字段会被拒）
  const body = {
    model: model.id,
    prompt: o.prompt,
    size,
    response_format: o.b64 ? 'b64_json' : 'url',
    watermark: o.watermark,
  }
  if (model.outputFormatParam) body.output_format = format
  if (refImages.length) body.image = refImages.length === 1 ? refImages[0] : refImages
  if (o.n > 1) {
    body.sequential_image_generation = 'auto'
    body.sequential_image_generation_options = { max_images: o.n }
  }

  if (o.dryRun) {
    const shown = JSON.parse(JSON.stringify(body))
    if (typeof shown.image === 'string' && shown.image.startsWith('data:')) shown.image = '<data-uri 已省略>'
    if (Array.isArray(shown.image)) shown.image = shown.image.map((s) => (s.startsWith('data:') ? '<data-uri 已省略>' : s))
    console.log(C.dim('— dry-run：不会调用 API、不需要 key —'))
    console.log(JSON.stringify({ url: ENDPOINT, headers: { Authorization: 'Bearer <不打印>' }, body: shown }, null, 2))
    return
  }

  // key
  const k = resolveKey()
  if (!k) {
    console.error(C.err('✗ 未找到 Ark API Key'))
    console.error(KEY_HELP)
    process.exit(2)
  }

  // 落盘目录
  const outDir = o.out
    ? (path.isAbsolute(o.out) ? o.out : path.join(WORKSPACE_ROOT, o.out))
    : DEFAULT_OUT

  if (!o.quiet && !o.json) {
    console.log(C.dim(`模型 ${model.label}（${model.id}）· size=${size} · n=${o.n} · ${format}` +
      (refImages.length ? ` · 参考图 ${refImages.length} 张` : '')))
    console.log(C.dim('出图中…（单张通常 5–20 秒，4K/组图更久；上限 ' + o.timeout + 's）'))
  }

  const t0 = Date.now()
  const { json, ms } = await callApi(body, k.key, o.timeout, o.quiet)
  const items = json.data.filter((d) => d && (d.url || d.b64_json))
  if (!items.length) die('接口返回成功但没有图片数据：' + JSON.stringify(json).slice(0, 300))

  fs.mkdirSync(outDir, { recursive: true })
  // 2026-10-30 安全加固：--name 直接进文件名，消毒路径分隔符与前导点，防止把产物写出 outDir
  const safeName = String(o.name).replace(/[\\/:*?"<>|]/g, '_').replace(/^\.+/, '_') || 'seedream'
  const prefix = `${safeName}-${stamp()}`
  const saved = []

  for (let i = 0; i < items.length; i++) {
    const it = items[i]
    const suffix = items.length > 1 ? `-${String(i + 1).padStart(2, '0')}` : ''
    const file = path.join(outDir, `${prefix}${suffix}.${format === 'jpeg' ? 'jpg' : format}`)
    let buf = null
    let fromUrl = null
    if (it.b64_json) {
      buf = Buffer.from(it.b64_json, 'base64')
      fs.writeFileSync(file, buf)
    } else {
      fromUrl = it.url
      try {
        buf = await downloadTo(it.url, file, Math.min(o.timeout, 120))
      } catch (err) {
        console.error(C.warn(`⚠ 第 ${i + 1} 张下载失败：${err.message}`))
        console.error(C.warn(`  图片 URL（24 小时内有效，可手动下载）：${it.url}`))
        continue
      }
    }
    const dim = imageSize(buf)
    saved.push({
      file,
      bytes: buf.length,
      width: dim ? dim.w : null,
      height: dim ? dim.h : null,
      url: fromUrl,
      revised_prompt: it.revised_prompt || null,
    })
  }

  const elapsed = Date.now() - t0
  const usage = json.usage || null

  if (o.json) {
    console.log(JSON.stringify({
      ok: saved.length > 0,
      model: model.id,
      size, n: o.n, format,
      refCount: refImages.length,
      elapsedMs: elapsed,
      apiMs: ms,
      usage,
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
    C.dim(usage ? ` · token ${JSON.stringify(usage)}` : ''))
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
