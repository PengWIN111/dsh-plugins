// h-dsh-seedream - host half（Phase 1：接真出图）。
//
// 设计要点：**复用已验证的脚本，不重复实现 Ark 调用**。
//   本文件经 ctx.subprocess 执行包内自带的 `scripts\draw.cjs <prompt> --json`，
//   解析其 JSON 输出拿到落盘路径与实测像素，再投影成
//   ① output.render（模型可见的自然语言）② output.presentationMeta（卡片回放数据）。
//
// 图片显示（设计取舍：出图后自动出现在会话里，不用手动打开）：仿 dsh-tool-fs 的 read_image——
//   用 ctx.attachments.saveImage() 把落盘的 PNG 存成附件，output.render 返回
//   [文本信封, image 块]，平台持久化后下发给 client，会话里自动出现图。
//
// ⚠ 两条加载期陷阱（踩过一次，代价是整个服务起不来）：
//
//   ① **配置必须走 `apply(ctx, config)` 的第二参数，不能读 `ctx.config`**。
//      cordis 的上下文代理对未注入的属性直接抛
//      `cannot get property "config" without inject`（cordis/lib/index.js:675），
//      而插件加载期抛错 = **整个服务器起不来**。
//      官方范式（参考内置插件 `dsh-agent-tool-presentation`、`dsh-doc`）：
//      用 schemastery 声明并**导出 `Config`**，`apply(ctx, config)` 接收已校验的配置。
//
//   ② **input 的 parameters 与 output.schema 是两套 DSL，`required` 待遇不同**：
//      - `parameters` 是「属性平铺 DSL」，属性上写 `required: true` **合法**（官方文档示例写法）；
//      - `output.schema` 是 value-schema DSL（JSON Schema 子集），**不支持 `required`**（数组形式会抛
//        `UNSUPPORTED_SCHEMA`）。
//      ⇒ output.schema 只写 type/properties/additionalProperties/items/enum/const；
//        必填性在 execute 里自己校验。
//
// 扩展：**一个工具、两个后端**（千问档位并进 seedream_draw 的 model 枚举，不另起一套工具）。
//   model 枚举里除 Seedream 档位，另加千问档位（qwen-3.0-pro / qwen-3.0，走
//   包内自带的 `scripts\qwen-draw.cjs` → 阿里云百炼 DashScope）。host 只按前缀路由脚本，
//   两条链路的 JSON 输出契约完全一致（ok/model/size/n/elapsedMs/files/images）。
//
// 「**出图前弹窗确认**」（设计取舍：型号与分辨率当场定下来，避免非法组合与误扣费）：
//   工具内部直接调平台问答 seam `ctx.userQuestions.ask()`（与内置 ask_user_question 同一个 seam），
//   先问型号、再按该型号给合法分辨率选项（两问两弹窗，避免出现非法组合）。
//   依据：`dsh-user-questions\README.zh.md:29`（`ask(request)` 派发回答者 waterfall）、
//   `dsh-tool-ask-user\lib\index.js:97-106`（官方就是 `ctx.userQuestions.ask({questions, agent: exec.agent, signal: exec.signal})`）。
//   ⚠ 没有交互通道时（无 userQuestions 服务 / 无 exec.agent / 子代理）**不报错**，
//     降级成「按请求参数出图」并在结果里注明——保证 headless 下工具仍可用。

import path from 'node:path'
import fs from 'node:fs'
import os from 'node:os'
import { fileURLToPath } from 'node:url'
import z from '@deepseek-ai/schemastery'
import { defineTool } from '@deepseek-ai/dsh-tools'

export const name = 'h-dsh-seedream'

// 插件自带出图脚本：<插件包>/scripts/draw.cjs（Seedream）与 qwen-draw.cjs（千问）。
// 装上即可用，不需要用户另外准备脚本目录；config 里显式给了路径则完全以 config 为准。
const pluginRoot = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
const bundledScripts = path.join(pluginRoot, 'scripts')
export const inject = ['tools', 'subprocess']

/**
 * 模型档案：**一个工具、三个后端**。
 *   family   —— 'seedream'（火山方舟 Ark）| 'qwen'（阿里云百炼 DashScope）
 *               | 'minimax'（MiniMax 开放平台 H3），决定调哪个脚本
 *   label    —— 弹窗与日志里的人话名
 *   sizes    —— 弹窗可选的分辨率/尺寸：(值, 说明)；值就是传给脚本 --size 的原文
 *   maxN     —— 单次张数上限；1 表示不支持组图
 *   maxRefs  —— 参考图张数上限
 * 语义校验（尺寸区间、面积、格式）由各自脚本裁决，这里只管交互与明显的错配。
 */
const MODELS = {
  lite: {
    family: 'seedream',
    label: 'Seedream 5.0 Lite',
    sizes: [
      { v: '2K', d: '默认档，比例由模型按提示词定' },
      { v: '3K', d: '更清晰' },
      { v: '4K', d: '最高清，最慢' },
      { v: '3072x1920', d: '16:10，正好 3072×1920 桌面' },
    ],
    maxN: 15,
    maxRefs: 10,
    note: '最快最便宜｜可组图≤15｜可 4K',
  },
  pro: {
    family: 'seedream',
    label: 'Seedream 5.0 Pro',
    sizes: [
      { v: '2K', d: '单张终稿，画质最好' },
      { v: '1K', d: '更快一些' },
    ],
    maxN: 1,
    maxRefs: 10,
    note: '画质最好｜单张｜慢约 4 倍',
  },
  '5-5': {
    family: 'seedream',
    label: 'Seedream 5.5',
    sizes: [
      { v: '2K', d: '默认档，比例由模型按提示词定' },
      { v: '3K', d: '更清晰' },
      { v: '4K', d: '最高清，最慢' },
      { v: '1280x2832', d: '竖版手机壁纸 1280×2832' },
    ],
    maxN: 15,
    maxRefs: 10,
    note: '最新一代｜画质最好｜可组图≤15｜约 18s/张',
  },
  '4-0': {
    family: 'seedream',
    label: 'Seedream 4.0',
    sizes: [
      { v: '2K', d: '默认档（仅 jpeg）' },
      { v: '4K', d: '最便宜的 4K（仅 jpeg）' },
      { v: '1K', d: '更快' },
    ],
    maxN: 15,
    maxRefs: 10,
    note: '最便宜的 4K 档（上一代，仅 jpeg）',
  },
  'qwen-3.0-pro': {
    family: 'qwen',
    label: '千问 图像生成与编辑 3.0 Pro',
    sizes: [
      { v: '2K', d: '2048×2048 方图（面积上限）' },
      { v: '2048x1152', d: '16:9 横版' },
      { v: '1152x2048', d: '9:16 竖版' },
      { v: '1664x928', d: '16:9 轻量，更快' },
      { v: '928x1664', d: '9:16 轻量，更快' },
      { v: '1K', d: '1024×1024' },
    ],
    maxN: 6,
    maxRefs: 3,
    note: '中文文字与图像编辑最强｜PNG｜参考图≤3',
  },
  'qwen-3.0': {
    family: 'qwen',
    label: '千问 图像生成与编辑 3.0',
    sizes: [
      { v: '2K', d: '2048×2048 方图（面积上限）' },
      { v: '2048x1152', d: '16:9 横版' },
      { v: '1152x2048', d: '9:16 竖版' },
      { v: '1664x928', d: '16:9 轻量，更快' },
      { v: '928x1664', d: '9:16 轻量，更快' },
      { v: '1K', d: '1024×1024' },
    ],
    maxN: 6,
    maxRefs: 3,
    note: '兼顾质量与速度｜PNG｜参考图≤3',
  },
  // 2026-12-14 新增：MiniMax 开放平台（MiniMax-H3-Image / Highspeed），走工作区脚本
  // 工具\minimax-image\draw.cjs（端点 api.minimax.cn/v1/images/generations，参考图走 /v1/images/edits）。
  // 官方推荐 4K 档效果最好；实测 4K 单张 PNG 约 24MB 会超会话附件 20MB 上限，
  // 故本档默认 output_format=jpeg（见 validateArgs 里的 format 默认值），4K 也就能正常内嵌。
  'minimax-h3': {
    family: 'minimax',
    label: 'MiniMax H3 图像',
    sizes: [
      { v: '4K', d: '官方推荐档，效果最好（约 4096² 面积，比例由提示词定）' },
      { v: '2K', d: '更快更省，仍清晰' },
      { v: '1K', d: '最快最省，适合草稿/组图' },
      { v: '2720x1536', d: '16:9 横版（2K 面积）' },
      { v: '1536x2720', d: '9:16 竖版（2K 面积）' },
    ],
    maxN: 10,
    maxRefs: 16,
    note: '16MP 出图｜可组图≤10｜参考图≤16｜默认 jpeg',
  },
  'minimax-h3-fast': {
    family: 'minimax',
    label: 'MiniMax H3 图像 高速版',
    sizes: [
      { v: '4K', d: '官方推荐档（参数与标准版相同，出图更快）' },
      { v: '2K', d: '更快更省' },
      { v: '1K', d: '最快' },
      { v: '2720x1536', d: '16:9 横版（2K 面积）' },
      { v: '1536x2720', d: '9:16 竖版（2K 面积）' },
    ],
    maxN: 10,
    maxRefs: 16,
    note: '同参数的高速版｜可组图≤10｜参考图≤16',
  },
}
/** 允许的模型档位（= MODELS 的键，顺序即弹窗选项顺序）。 */
const MODEL_KEYS = Object.keys(MODELS)
/** 尺寸档位（显式像素如 "3072x1920" 走另一支）。 */
const SIZE_TIERS = ['1K', '2K', '3K', '4K']
/** 单张图片的字节上限：与 dsh-attachment-local 的 maxImageBytes 默认值一致（硬上限，超了直接拒）。 */
const MAX_IMAGE_BYTES = 20 * 1024 * 1024

/**
 * 会话内嵌图片的附件引用（output.schema 里**必须声明**，见下）。
 *
 * ⚠ 2026-09-15 第三次踩坑（Phase 1 验收时实测到的）：
 *   我原本在 `execute` 的返回值里直接塞 `content: [{type:'image',...}]`，
 *   而 `output.schema` 是 `additionalProperties: false` ⇒ 平台回
 *   `tool "seedream_draw" returned invalid output: "value.content" is not a declared property`。
 *   **图照样出了、也落盘了，只是工具结果被判非法**（照样计费，白花一次）。
 *
 *   官方范式（`dsh-tool-fs` 的 `read_image`，lib/index.js:901/1022/1058）：
 *   把附件引用作为**已声明的 schema 属性**返回（那里叫 `image`），
 *   再在 `render` 里把它投影成 `{type:'image', attachment}` 内容块。
 *   ⇒ 本插件照做：属性名 `images`（数组，支持组图），引用形状与官方 IMAGE_VALUE_SCHEMA 一致。
 */
const IMAGE_REF_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    attachmentId: { type: 'string', required: true, description: '附件服务返回的图片 id。' },
    mediaType: {
      type: 'string',
      enum: ['image/png', 'image/jpeg', 'image/webp', 'image/gif'],
      required: true,
      description: '图片 MIME 类型。',
    },
    bytes: { type: 'integer', required: true, description: '附件字节数。' },
    width: { type: 'integer', required: true, description: '图片像素宽。' },
    height: { type: 'integer', required: true, description: '图片像素高。' },
    name: { type: 'string', description: '文件名（可选）。' },
  },
}

/**
 * 插件配置（部署期可变项一律走 cordis.yml / patch 的 config 字段，不硬编码）。
 * 形状校验由 schemastery 在装载期完成；路径是否存在等语义校验在 resolveConfig 里做。
 */
export const Config = z.object({
  scriptPath: z.string().description('Seedream 的 draw.cjs 路径（相对 workspaceRoot 或绝对路径）。留空＝用插件自带的 scripts/draw.cjs。'),
  qwenScriptPath: z.string().description('千问的 draw.cjs 路径（相对 workspaceRoot 或绝对路径）。留空＝用插件自带的 scripts/qwen-draw.cjs。'),
  minimaxScriptPath: z.string().description('MiniMax 的 draw.cjs 路径（相对 workspaceRoot 或绝对路径）。留空＝用插件自带的 scripts/minimax-draw.cjs。'),
  workspaceRoot: z.string().description('工作区根目录，相对路径的解析基准。留空＝按 workspaceRegistry / DSH_WORKSPACE 自动解析。'),
  outDir: z.string().description('出图落盘目录（两个后端共用），相对 workspaceRoot 或绝对路径。'),
  defaultModel: z.string().description('未显式传 model 时使用，见 MODELS 的键。'),
  defaultSize: z.string().description('未显式传 size 时使用，如 2K 或 "3072x1920"。'),
  timeoutSec: z.number().description('单次出图超时（秒）。'),
  confirmBeforeDraw: z.boolean().description('出图前是否弹窗让用户确认型号与分辨率（默认 true）。'),
})

/**
 * 解析工作区根：config → workspaceRegistry → 环境变量 → 当前工作目录。
 * 发布版不写死任何绝对路径；相对路径（outDir 等）都相对它解析。
 */
function resolveWorkspaceRoot(ctx, configured) {
  const candidates = []
  if (typeof configured === 'string' && configured.trim()) candidates.push(configured.trim())
  try {
    const registry = ctx && typeof ctx.get === 'function' ? ctx.get('workspaceRegistry') : null
    if (registry && typeof registry.list === 'function') {
      const list = registry.list()
      if (Array.isArray(list)) for (const w of list) if (w && typeof w.path === 'string' && w.path) candidates.push(w.path)
    }
  } catch (e) { /* 服务缺失 → 走环境变量 */ }
  for (const key of ['DSH_WORKSPACE', 'DSH_WORKSPACE_ROOT']) {
    const v = process.env[key]
    if (typeof v === 'string' && v) candidates.push(v)
  }
  candidates.push(process.cwd())
  for (const c of candidates) {
    try {
      const abs = path.resolve(c)
      if (fs.statSync(abs).isDirectory()) return abs
    } catch (e) { /* 换下一个候选 */ }
  }
  return process.cwd()
}

/**
 * 解析出图脚本的解释器：**安装目录之外的 node.exe**。
 *
 * why（不能再使用 process.execPath）：argv[0] 拿 `process.execPath` 当解释器，等于用主程序自己的 exe 起子进程，
 * 子进程的进程名随之变成 `DeepSeek Harness`，它的 exe/dll 就一直占着 `...\Programs\DeepSeek Harness`。
 * 主程序退出后只要这个子进程没收干净，安装器给该目录改名腾位时就必撞 **Windows error 32**（文件被占用）
 * ⇒ rc.2 升级静默失败（已连挂 3 次）。换成运行时自带、且位于安装目录之外的 node.exe，出图子进程就不再碰安装目录。
 *
 * 顺序：DSH_NODE_EXE 环境变量 → 运行时自带 node → 兜底回退 process.execPath。
 * 兜底只是「宁可照常出图也别直接报错」；回退时往 stderr 写一行警告，免得这个毛病又悄悄回来。
 */
function resolveNodeExe() {
  const candidates = [
    process.env.DSH_NODE_EXE,
    path.join(process.env.DSH_HOME || path.join(os.homedir(), '.dsh'), 'dsh-runtimes', 'dsh-primary-runtime', 'dependencies', 'node', 'bin', 'node.exe'),
  ]
  for (const c of candidates) {
    if (!c) continue
    try {
      if (fs.existsSync(c)) return c
    } catch (e) { /* 换下一个候选 */ }
  }
  try {
    process.stderr.write('[h-dsh-seedream] 未找到安装目录之外的 node.exe，回退用 process.execPath 起脚本；'
      + '这会让子进程重新占住安装目录，升级改名可能撞 Windows error 32。请把 DSH_NODE_EXE 指向运行时 node.exe\n')
  } catch (e) { /* stderr 不可写就只回退，不抛 */ }
  return process.execPath
}

/**
 * 把（已由 Config 校验过形状的）配置解析成运行时形态。
 * 缺失项按内置默许值兜底；明显错配在**加载期**就 fail loud（官方：misconfiguration fails loud）。
 * @param raw - `apply` 第二参数收到的配置对象。
 */
function resolveConfig(raw, ctx) {
  const c = (raw && typeof raw === 'object') ? raw : {}
  const pick = (v, fallback) => (typeof v === 'string' && v.trim() !== '' ? v.trim() : fallback)
  const cfg = {
    // 空串 = 用插件自带脚本（发布版的默认形态）
    scriptPath: pick(c.scriptPath, ''),
    qwenScriptPath: pick(c.qwenScriptPath, ''),
    minimaxScriptPath: pick(c.minimaxScriptPath, ''),
    workspaceRoot: pick(c.workspaceRoot, ''),
    outDir: pick(c.outDir, 'seedream-out'),
    defaultModel: pick(c.defaultModel, 'lite'),
    defaultSize: pick(c.defaultSize, '2K'),
    timeoutSec: Number.isFinite(c.timeoutSec) ? c.timeoutSec : 300,
    // 默认开：出图前弹窗确认（防误扣费）；显式 false 才关。
    confirmBeforeDraw: c.confirmBeforeDraw === undefined ? true : c.confirmBeforeDraw !== false,
  }
  if (!MODEL_KEYS.includes(cfg.defaultModel)) {
    throw new Error('[h-dsh-seedream] 配置错误：defaultModel 必须是 ' + MODEL_KEYS.join(' / ')
      + ' 之一，当前为 ' + JSON.stringify(c.defaultModel))
  }
  if (!(cfg.timeoutSec > 0)) {
    throw new Error('[h-dsh-seedream] 配置错误：timeoutSec 必须是正数，当前为 ' + JSON.stringify(c.timeoutSec))
  }
  // 相对路径一律相对 workspaceRoot 解析（部署期 cwd 可能与工作区不同）。
  // 脚本路径留空 ⇒ 用插件自带 scripts/ 下的同名脚本（发布形态的默认）。
  cfg.workspaceRoot = resolveWorkspaceRoot(ctx, cfg.workspaceRoot)
  const resolveScript = (p, bundledName) => {
    if (!p) return path.join(bundledScripts, bundledName)
    return path.isAbsolute(p) ? p : path.resolve(cfg.workspaceRoot, p)
  }
  cfg.scriptAbs = resolveScript(cfg.scriptPath, 'draw.cjs')
  cfg.qwenScriptAbs = resolveScript(cfg.qwenScriptPath, 'qwen-draw.cjs')
  cfg.minimaxScriptAbs = resolveScript(cfg.minimaxScriptPath, 'minimax-draw.cjs')
  cfg.outDirAbs = path.isAbsolute(cfg.outDir) ? cfg.outDir : path.resolve(cfg.workspaceRoot, cfg.outDir)
  // Seedream 脚本缺失＝致命（老通路，fail loud）；千问脚本缺失留到真用到时报可读错误
  // （不然新链路会把已验收的老链路一起拖垮）。
  if (!fs.existsSync(cfg.scriptAbs)) {
    throw new Error('[h-dsh-seedream] 配置错误：scriptPath 不存在 -> ' + cfg.scriptAbs)
  }
  return cfg
}

/** 人类可读的字节数。 */
function humanBytes(n) {
  if (!Number.isFinite(n) || n <= 0) return '体积未知'
  if (n < 1024) return n + ' B'
  if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KB'
  return (n / 1048576).toFixed(2) + ' MB'
}

/** 把模型给的尺寸参数规范化成给脚本的 argv 值；非法值返回 null（由调用方转可读错误）。 */
function normalizeSize(size) {
  if (typeof size !== 'string' || size.trim() === '') return null
  const s = size.trim()
  const upper = s.toUpperCase()
  if (SIZE_TIERS.includes(upper)) return upper
  // 千问文档写 "2048*2048"、Seedream 写 "3072x1920"，分隔符三种都收。
  const m = /^(\d{2,5})\s*[xX×*]\s*(\d{2,5})$/.exec(s)
  if (m) return m[1] + 'x' + m[2]
  return undefined   // 语法不认识
}

// ---------------------------------------------------------------------------
// 出图前弹窗确认（设计取舍：型号与分辨率都由用户当场定，流程见下）
//
// 走平台问答 seam `ctx.userQuestions.ask()`（与内置 ask_user_question 同一个 seam）：
//   - 第 1 问型号：列全部档位（两族都列），请求里给的型号排首位并标「推荐」；
//   - 第 2 问分辨率：**按第 1 问选中的型号**生成选项 ⇒ 不可能出现「千问 + 4K」这类非法组合；
//   - 两问分两次 ask()，即两次弹窗；用户可在选项里选，也可自己填（custom 优先）。
//
// 降级纪律：没有问答通道（无 userQuestions 服务 / 无 exec.agent / 子代理）时**不报错**，
// 退回「按请求参数出图」并在结果 note 里写明——不给 headless 会话添堵。
// ---------------------------------------------------------------------------

/** 从问答结果里取出某个问题的回答对象。 */
function firstAnswer(result, id) {
  const list = result && Array.isArray(result.answers) ? result.answers : []
  return list.find((a) => a && a.id === id)
}

/**
 * 取用户选的值。选项 label 约定为 `值 — 人话说明`，取 `—` 之前的部分；
 * 自由填写（custom）非空时优先（与官方语义一致：单选下 custom 覆盖 selected）。
 */
function answerValue(answer) {
  if (!answer || typeof answer !== 'object') return undefined
  if (typeof answer.custom === 'string' && answer.custom.trim() !== '') return answer.custom.trim()
  const selected = Array.isArray(answer.selected) ? answer.selected : []
  for (const s of selected) {
    if (typeof s !== 'string' || s.trim() === '') continue
    const cut = s.split(/\s+—\s+/)[0]
    return cut.trim()
  }
  return undefined
}

/** 型号选项：请求里给的型号排首位（标「推荐」），其余按 MODELS 声明顺序。 */
function modelOptions(current) {
  const keys = MODEL_KEYS.includes(current) ? [current, ...MODEL_KEYS.filter((k) => k !== current)] : MODEL_KEYS
  return keys.map((k) => {
    const m = MODELS[k]
    const where = m.family === 'qwen' ? '千问' : (m.family === 'minimax' ? 'MiniMax' : 'Seedream')
    return {
      label: k + ' — ' + m.label + '［' + where + '］' + (k === current ? '（推荐）' : ''),
      description: m.note + '；单次最多 ' + m.maxN + ' 张，参考图最多 ' + m.maxRefs + ' 张。',
    }
  })
}

/** 分辨率选项：按该型号支持的表生成，请求里给的值排首位（标「推荐」）。 */
function sizeOptions(model, current) {
  const list = (MODELS[model] && MODELS[model].sizes) || MODELS.lite.sizes
  const norm = normalizeSize(current)
  const ordered = [...list].sort((a, b) => (a.v === norm || a.v === current ? -1 : 0) - (b.v === norm || b.v === current ? -1 : 0))
  return ordered.map((s) => ({
    label: s.v + ' — ' + s.d + ((s.v === norm || s.v === current) ? '（推荐）' : ''),
    description: '传给出图脚本的 --size 值是 ' + s.v + '。',
  }))
}

/**
 * 弹窗确认型号 + 分辨率。
 * @returns {{model,size,n,confirmed,note}} —— 无通道/出错时 confirmed=false 且 model/size 回落到请求参数。
 */
async function confirmWithUser(ctx, exec, cfg, proposed) {
  const fallback = { model: proposed.model, size: proposed.size, n: proposed.n, confirmed: false, note: '' }
  if (!cfg.confirmBeforeDraw) return fallback
  const uq = ctx.get('userQuestions')
  if (uq === undefined || typeof uq.ask !== 'function' || !exec || exec.agent === undefined) {
    return { ...fallback, note: '未弹窗确认（当前会话没有用户问答通道，如子代理/无人值守会话），按请求参数出图。' }
  }
  const askOpts = () => ({ ...(exec.agent !== undefined ? { agent: exec.agent } : {}), signal: exec.signal })
  try {
    const brief = proposed.prompt.length > 80 ? proposed.prompt.slice(0, 80) + '…' : proposed.prompt
    const extra = (proposed.refImages.length > 0 ? '；含参考图 ' + proposed.refImages.length + ' 张' : '')
    const a1 = await uq.ask({
      questions: [{
        id: 'model',
        header: '出图型号',
        question: '这次用哪个模型出图？',
        detail: '提示词：' + brief + '\n张数：' + proposed.n + ' 张' + extra,
        options: modelOptions(proposed.model),
      }],
      ...askOpts(),
    })
    const pickedModel = answerValue(firstAnswer(a1, 'model'))
    const model = (typeof pickedModel === 'string' && MODEL_KEYS.includes(pickedModel)) ? pickedModel : proposed.model

    const a2 = await uq.ask({
      questions: [{
        id: 'size',
        header: '出图分辨率',
        question: '用哪个分辨率/比例？',
        detail: '当前型号：' + MODELS[model].label + '（' + MODELS[model].note + '）\n'
          + '没有合意的选项就自己填，例：2048x1152',
        options: sizeOptions(model, proposed.size),
      }],
      ...askOpts(),
    })
    const rawSize = answerValue(firstAnswer(a2, 'size'))
    const size = normalizeSize(rawSize === undefined ? proposed.size : rawSize)
    if (size === undefined || size === null) {
      throw new Error('弹窗里填的分辨率 ' + JSON.stringify(rawSize) + ' 认不出来：请给档位（1K/2K/3K/4K）'
        + '或 "宽x高"（如 2048x1152）')
    }
    // 选了 1 张也不支持的档（如 Pro + n>1）由后面的 validateArgs 兜住。
    return { model, size, n: proposed.n, confirmed: true, note: '' }
  } catch (e) {
    const msg = String((e && e.message) || e)
    // 用户在弹窗里填了非法值 ⇒ 原样报错（不静默兜底，否则用户以为按他填的出了）
    if (msg.startsWith('弹窗里填的分辨率')) throw new Error(msg)
    // 轮次被取消 ⇒ 别装作无事发生，直接放弃本次出图
    if ((exec.signal && exec.signal.aborted) || /abort|cancel/i.test(msg)) {
      throw new Error('出图已取消：弹窗未作答（' + msg + '）')
    }
    return { ...fallback, note: '未弹窗确认（' + msg + '），按请求参数出图。' }
  }
}

/** 从脚本 JSON 输出里取落盘文件（兼容 files 路径数组 + images 元数据数组两种形态）。 */
function fileEntries(parsed) {
  const images = Array.isArray(parsed.images) ? parsed.images : []
  const paths = Array.isArray(parsed.files) ? parsed.files : []
  const out = []
  for (let i = 0; i < Math.max(images.length, paths.length); i += 1) {
    const img = (images[i] && typeof images[i] === 'object') ? images[i] : {}
    const p = typeof img.file === 'string' && img.file !== ''
      ? img.file
      : (typeof paths[i] === 'string' ? paths[i] : undefined)
    if (p === undefined) continue
    out.push({
      path: p,
      width: Number.isInteger(img.width) ? img.width : 0,
      height: Number.isInteger(img.height) ? img.height : 0,
      bytes: Number.isInteger(img.bytes) ? img.bytes : 0,
    })
  }
  return out
}

/**
 * 把已落盘的图片存成会话附件，返回**已声明的 schema 属性** `images`（附件引用数组）。
 * 纪律（验收记录 §"由此定的实现纪律"）：
 *   ① 先落盘再存附件 ⇒ 附件失败也不丢图；
 *   ② 单张失败不让整批失败（saveImages 是全通过才提交，组图会被一张图拖垮）
 *      ⇒ 谁失败谁跳过，并把原因回给卡片；
 *   ③ 超 20MB 直接跳过（attachment 是硬上限，存了也是白费）。
 * @returns { refs, note } —— refs 为 IMAGE_REF_SCHEMA 形状的引用；note 为降级说明（无降级时为空串）。
 */
async function attachImages(ctx, exec, files) {
  const attachments = ctx.get('attachments')
  if (attachments === undefined) {
    return { refs: [], note: '本次未内嵌图片：未挂载附件服务（图已正常落盘）。' }
  }
  const refs = []
  const skipped = []
  for (const f of files) {
    if (f.bytes > MAX_IMAGE_BYTES) {
      const cap = Math.round(MAX_IMAGE_BYTES / 1048576)
      skipped.push(path.basename(f.path) + '（' + humanBytes(f.bytes) + '，超出单张 ' + cap + 'MB 上限，建议降到 2K 或改用 jpeg）')
      continue
    }
    try {
      const data = fs.readFileSync(f.path)
      const mediaType = /\.jpe?g$/i.test(f.path) ? 'image/jpeg' : 'image/png'
      const ref = await attachments.saveImage({ data, mediaType, name: path.basename(f.path) })
      refs.push({
        attachmentId: ref.attachmentId,
        mediaType: ref.mediaType,
        bytes: ref.bytes,
        width: ref.width,
        height: ref.height,
        ...(ref.name === undefined ? {} : { name: ref.name }),
      })
    } catch (e) {
      // 附件失败绝不能连累出图结果本身（图已经在盘上了）。
      skipped.push(path.basename(f.path) + '（' + String((e && e.message) || e) + '）')
    }
  }
  if (skipped.length === 0) return { refs, note: '' }
  return {
    refs,
    note: '以下图片未内嵌到会话（已正常落盘，可用路径打开）：' + skipped.join('；'),
  }
}

/** 校验模型给的参数（schema DSL 表达不了的部分：非空字符串、范围、跨字段约束）。 */
function validateArgs(args, cfg) {
  const a = (args && typeof args === 'object') ? args : {}
  if (typeof a.prompt !== 'string' || a.prompt.trim() === '') {
    throw new Error('prompt 不能为空：请给出具体的出图提示词。')
  }
  const model = a.model === undefined ? cfg.defaultModel : a.model
  if (!MODEL_KEYS.includes(model)) {
    throw new Error('model 必须是 ' + MODEL_KEYS.join(' / ') + ' 之一，收到 ' + JSON.stringify(a.model))
  }
  const meta = MODELS[model]
  const sizeResolved = a.size === undefined ? cfg.defaultSize : a.size
  const size = normalizeSize(sizeResolved)
  if (size === undefined) {
    throw new Error('size 格式不对：请给档位（1K/2K/3K/4K）或显式像素 "宽x高"（如 "3072x1920"），收到 '
      + JSON.stringify(a.size))
  }
  if (size === null) {
    throw new Error('size 不能为空字符串：请给档位（1K/2K/3K/4K）或显式像素 "宽x高"。')
  }
  // 档位是否被该型号支持：Seedream / 千问 各有自己的档（千问上限 2K）。
  if (SIZE_TIERS.includes(size) && !meta.sizes.some((s) => s.v === size)) {
    const tiers = meta.sizes.filter((s) => SIZE_TIERS.includes(s.v)).map((s) => s.v)
    throw new Error(model + '（' + meta.label + '）不支持 ' + size + ' 档，只支持 '
      + (tiers.length ? tiers.join(' / ') : '显式像素') + '，或直接给显式像素（如 "3072x1920"）。')
  }
  const n = a.n === undefined ? 1 : a.n
  if (!Number.isInteger(n) || n < 1 || n > 15) {
    throw new Error('n 必须是 1–15 的整数，收到 ' + JSON.stringify(a.n))
  }
  // 单次张数上限按模型走（Pro 只有 1 张；千问 3.0 最多 6 张）——脚本侧也会报 400，这里提前拦成可读错误。
  if (n > meta.maxN) {
    throw new Error(model + '（' + meta.label + '）单次最多 ' + meta.maxN + ' 张，收到 n=' + n
      + (meta.maxN === 1 ? '（该档只出单张，组图请选 5-5 / lite / 4-0 / qwen-3.0）' : '。'))
  }
  const refImages = a.refImages === undefined ? [] : a.refImages
  if (!Array.isArray(refImages) || refImages.some((r) => typeof r !== 'string' || r.trim() === '')) {
    throw new Error('refImages 必须是「非空字符串」数组（本地路径或 URL）。')
  }
  if (refImages.length > meta.maxRefs) {
    throw new Error(model + '（' + meta.label + '）参考图最多 ' + meta.maxRefs + ' 张，收到 ' + refImages.length + ' 张。')
  }
  if (a.format !== undefined && a.format !== 'png' && a.format !== 'jpeg') {
    throw new Error('format 只能是 png 或 jpeg，收到 ' + JSON.stringify(a.format))
  }
  if (a.format !== undefined && meta.family === 'qwen' && a.format !== 'png') {
    throw new Error('千问出图固定 PNG：不要传 format=' + JSON.stringify(a.format) + '。')
  }
  // MiniMax 默认 jpeg：4K PNG 单张约 24MB，会超会话附件 20MB 上限（图能落盘但内嵌不进对话）。
  const format = a.format === undefined && meta.family === 'minimax' ? 'jpeg' : a.format
  return { prompt: a.prompt, model, size, n, refImages, format }
}

export function apply(ctx, config) {
  // ⚠ 配置来自第二参数（不是 ctx.config —— 那会抛 "cannot get property ... without inject"）。
  const cfg = resolveConfig(config, ctx)

  ctx.effect(() => ctx.tools.register(defineTool({
    name: 'seedream_draw',
    description: [
      '生成图片并立刻下载落盘到工作区。三个后端任选：',
      '· Seedream（火山方舟）：5-5 / pro / lite / 4-0；',
      '· 千问（阿里云百炼）：qwen-3.0-pro / qwen-3.0，支持图生图/编辑（参考图≤3）；',
      '· MiniMax（开放平台）：minimax-h3 / minimax-h3-fast（MiniMax-H3-Image），可组图≤10、参考图≤16，官方推荐 4K 档。',
      '何时用：需要产出一张（或一组）图片、插画、海报、壁纸时。',
      (cfg.confirmBeforeDraw
        ? '⚠ 本工具**出图前会自动弹窗**让用户确认「型号 + 分辨率」，以用户在弹窗里的选择为准；'
          + '你给的 model/size 只是弹窗里的推荐项，不要因为用户已在对话里说过型号就以为会被跳过。'
        : ''),
      '副作用：真实调用计费 API，并在 ' + cfg.outDir + ' 下写入 PNG/JPEG 文件。',
      '参数：prompt 必填；model 默认 ' + cfg.defaultModel + '（pro 画质最好但慢约 4 倍且不支持组图）；'
        + 'size 默认 ' + cfg.defaultSize + '（要精确比例必须给显式像素，如 "3072x1920"）。',
      '注意：接口返回的图片 URL 只活 24 小时，本工具已代为立刻下载，返回的路径就是落盘位置。',
      '⚠ 出图成功后**必须**把本次生成的每一张图内嵌进最终回复正文：`![一句话说明](绝对路径)`，路径逐字用结果里给的那行。',
      '为什么：DSH 0.2.1 起，工具卡片会随本轮结束被折叠成一行「已调用工具」（设置「工作步骤展示」=简洁/标准/详细时），卡片里的图用户看不到；只有正文里的 Markdown 图片能长期显示。只回一句「出图完成」等于用户看不到图。',
    ].join(''),
    parameters: {
      prompt: { type: 'string', required: true, description: '出图提示词。' },
      model: {
        type: 'string',
        enum: MODEL_KEYS,
        description: '模型档位（默认 ' + cfg.defaultModel + '）。Seedream 走火山方舟；qwen-* 走阿里云百炼（需 DASHSCOPE_API_KEY）；minimax-* 走 MiniMax 开放平台（需 MINIMAX_CN_API_KEY）。',
      },
      size: { type: 'string', description: '尺寸档位 1K/2K/3K/4K，或显式像素 "宽x高"（如 "3072x1920"；千问上限 2048x2048）。' },
      n: { type: 'integer', description: '组图张数：Seedream 5-5/lite/4-0 ≤15、Pro 只能 1；千问 ≤6。' },
      refImages: {
        type: 'array',
        items: { type: 'string' },
        description: '参考图，本地路径或 URL；Seedream 多张，千问最多 3 张。',
      },
      format: { type: 'string', enum: ['png', 'jpeg'], description: '输出格式：Seedream 5.0 系 png、4.x 只有 jpeg；千问固定 png。' },
    },
    output: {
      // ⚠ 这里**不能**写 `required: [...]`：output.schema 走 value-schema DSL，不支持 required。见文件头。
      schema: {
        type: 'object',
        properties: {
          files: {
            type: 'array',
            description: '落盘文件，按生成顺序。',
            items: {
              type: 'object',
              properties: {
                path: { type: 'string', description: '落盘绝对路径。' },
                width: { type: 'integer', description: '实测像素宽。' },
                height: { type: 'integer', description: '实测像素高。' },
                bytes: { type: 'integer', description: '文件字节数。' },
              },
              additionalProperties: false,
            },
          },
          // ⚠ 图片块**必须**声明在这里（`additionalProperties: false` 会拒绝未声明的返回值）。
          //    形状对齐官方 dsh-tool-fs 的 IMAGE_VALUE_SCHEMA；render 把它投影成 image 内容块。
          images: {
            type: 'array',
            description: '会话内嵌图片的附件引用（render 用它拼 image 块；组图时多个）。',
            items: IMAGE_REF_SCHEMA,
          },
          model: { type: 'string', description: '实际使用的模型档位。' },
          size: { type: 'string', description: '实际使用的尺寸参数。' },
          n: { type: 'integer', description: '实际生成张数。' },
          confirmed: { type: 'boolean', description: '模型与分辨率是否由用户在弹窗中确认。' },
          elapsedMs: { type: 'integer', description: '出图耗时（毫秒）。' },
          note: { type: 'string', description: '非致命提示（例如某张图未内嵌到会话的原因）。' },
          error: { type: 'string', description: '失败原因；为空/缺省表示成功。' },
          errorDetail: { type: 'string', description: '失败细节（脚本 stderr 尾部），便于排查。' },
          exitCode: { type: 'integer', description: '脚本退出码（仅失败时）。' },
        },
        additionalProperties: false,
      },
      // 模型可见内容：纯自然语言 + 图片块（UI 格式不进这里）。
      render: (_args, value) => {
        if (value.error) {
          const detail = value.errorDetail ? '\n' + value.errorDetail : ''
          return [{ type: 'text', text: '出图失败：' + value.error + detail }]
        }
        const lines = value.files.map((f) => f.path
          + '（' + f.width + '×' + f.height + '，' + humanBytes(f.bytes) + '）')
        const head = '出图完成：' + value.n + ' 张 · ' + value.model + ' · ' + value.size
          + ' · 用时 ' + (value.elapsedMs / 1000).toFixed(1) + 's'
          + (value.confirmed === true ? '（参数已由你在弹窗中确认）' : '')
        const tail = value.note ? '\n注意：' + value.note : ''
        // 图片块由**已声明的** value.images 投影而来（官方 read_image 同法；不要再直塞 content）。
        const imageBlocks = Array.isArray(value.images)
          ? value.images.map((img) => ({ type: 'image', attachment: img }))
          : []
        // 2026-10-19：DSH 0.2.1 起出图卡会随轮次被折叠成「已调用工具」⇒ 结果里直接给可原样复制的
        //   正文内嵌行，让模型不必自己拼路径（正文图片不受折叠影响）。
        const inlineLines = value.files.map((f, i) => '![' + (value.n > 1 ? '出图结果 ' + (i + 1) : '出图结果') + '](' + f.path + ')')
        return [
          { type: 'text', text: head + '\n' + lines.join('\n') + tail },
          {
            type: 'text',
            text: '【必须】把下面每行原样复制进最终回复正文，图才能在正文里长期显示（工具卡片会随本轮结束被折叠）：\n'
              + inlineLines.join('\n'),
          },
          ...imageBlocks,
        ]
      },
      // 卡片回放用的有界 JSON（与规范值派生自同一份数据；不放 React props / base64）。
      presentationMeta: (_args, value) => ({
        files: value.files,
        model: value.model,
        size: value.size,
        n: value.n,
        elapsedMs: value.elapsedMs,
        ...(value.confirmed === undefined ? {} : { confirmed: value.confirmed }),
        ...(value.note ? { note: value.note } : {}),
        ...(value.error ? { error: value.error } : {}),
      }),
    },
    // 出图有副作用（写盘 + 计费），保持独占。
    isConcurrencySafe: () => false,
    async execute(args, exec) {
      const requested = validateArgs(args, cfg)

      // ① 出图前弹窗确认（型号 + 分辨率）；无问答通道时降级为请求参数。
      const picked = await confirmWithUser(ctx, exec, cfg, requested)
      // 张数不在弹窗里问 ⇒ 若弹窗选中的档位出不了这么多张（如 Pro 只能 1 张），
      // 收敛到该档上限并注明（让用户为「忘了 n」再答一次弹窗不值当）。
      const nFixed = Math.min(requested.n, MODELS[picked.model].maxN)
      // ② 用**确认后**的值再验一遍（越界/非法组合在这里拦成可读错误）
      const a = validateArgs({ ...args, model: picked.model, size: picked.size, n: nFixed }, cfg)
      const notes = []
      if (picked.note) notes.push(picked.note)
      if (picked.confirmed && a.model !== requested.model) {
        notes.push('型号按弹窗选择从 ' + requested.model + ' 改为 ' + a.model + '。')
      }
      if (picked.confirmed && a.size !== requested.size) {
        notes.push('分辨率按弹窗选择从 ' + requested.size + ' 改为 ' + a.size + '。')
      }
      if (nFixed !== requested.n) {
        notes.push(a.model + ' 单次最多 ' + MODELS[a.model].maxN + ' 张，张数已从 ' + requested.n + ' 收敛为 ' + nFixed + '。')
      }

      // ③ 路由到对应后端脚本（三族共用同一套 JSON 输出契约）
      const family = MODELS[a.model].family
      const scriptAbs = family === 'qwen' ? cfg.qwenScriptAbs
        : (family === 'minimax' ? cfg.minimaxScriptAbs : cfg.scriptAbs)
      if (!fs.existsSync(scriptAbs)) {
        return {
          files: [], model: a.model, size: a.size, n: a.n, elapsedMs: 0, confirmed: picked.confirmed, note: '',
          error: '出图脚本不存在：' + scriptAbs,
          errorDetail: '请检查插件 config 里的 scriptPath（Seedream）/ qwenScriptPath（千问）/ minimaxScriptPath（MiniMax）。',
        }
      }

      // argv[0] 走安装目录外的 node：用 process.execPath 会让子进程占住安装目录，升级改名撞 Windows error 32。
      const argv = [resolveNodeExe(), scriptAbs, a.prompt, '--json',
        '--model', a.model, '--size', a.size, '--n', String(a.n)]
      for (const ref of a.refImages) argv.push('--image', ref)
      // 千问脚本固定 PNG，没有 --format 选项；Seedream 与 MiniMax 支持显式格式才传。
      if (family !== 'qwen' && a.format !== undefined) argv.push('--format', a.format)
      argv.push('--out', cfg.outDirAbs)

      // MiniMax 官方：服务端最长等待 600 秒、建议客户端超时不低于 600 ⇒ 用 max(config, 600) 兜住
      // （config 的 300s 是 Seedream 口径；H3 的 4K/组图经常超过 5 分钟）。
      const timeoutSec = family === 'minimax' ? Math.max(cfg.timeoutSec, 600) : cfg.timeoutSec
      const timeoutMs = timeoutSec * 1000
      const timer = new AbortController()
      const onAbort = () => timer.abort()
      if (exec && exec.signal) {
        if (exec.signal.aborted) timer.abort()
        else exec.signal.addEventListener('abort', onAbort, { once: true })
      }

      let handle
      try {
        handle = ctx.subprocess.spawn({
          argv,
          cwd: cfg.workspaceRoot,
          stdio: {
            stdin: 'ignore',
            stdout: { maxBytes: 1024 * 1024 },
            stderr: { maxBytes: 64 * 1024 },
          },
          graceMs: 5000,
          signal: timer.signal,
        })
      } catch (e) {
        throw new Error('无法启动出图脚本：' + String((e && e.message) || e))
      }

      let exitCode
      let outcome
      try {
        outcome = await withTimeout(handle.done, timeoutMs, () => {
          try { handle.terminate() } catch { /* 已退出 */ }
        })
        exitCode = outcome.exitCode
      } catch (e) {
        try { handle.terminate() } catch { /* 已退出 */ }
        if (exec && exec.signal && exec.signal.aborted) throw new Error('出图已取消。')
        throw new Error('出图超时（>' + timeoutSec + 's）或子进程失败：' + String((e && e.message) || e))
      } finally {
        if (exec && exec.signal) exec.signal.removeEventListener('abort', onAbort)
      }

      const stdout = readStream(handle, 'stdout').trim()
      const stderr = readStream(handle, 'stderr').trim()
      const stderrTail = tailLines(stderr, 12)

      // 脚本非零退出 ⇒ 可读错误（含 stderr 尾部），不吞掉。
      if (exitCode !== 0) {
        return {
          files: [], model: a.model, size: a.size, n: a.n, elapsedMs: 0, confirmed: picked.confirmed, note: '',
          error: '出图脚本退出码 ' + exitCode + '（' + explainExit(exitCode, family) + '）',
          errorDetail: stderrTail,
          exitCode,
        }
      }

      let parsed
      try {
        parsed = JSON.parse(stdout)
      } catch (e) {
        return {
          files: [], model: a.model, size: a.size, n: a.n, elapsedMs: 0, confirmed: picked.confirmed, note: '',
          error: '出图脚本输出不是合法 JSON，无法解析落盘结果。',
          errorDetail: (stderrTail ? stderrTail + '\n' : '') + 'stdout 尾部：' + stdout.slice(-400),
          exitCode,
        }
      }

      const files = fileEntries(parsed)
      if (parsed.ok !== true || files.length === 0) {
        return {
          files: [], model: a.model, size: a.size, n: a.n, elapsedMs: 0, confirmed: picked.confirmed, note: '',
          error: '出图未成功：脚本返回 ok=' + JSON.stringify(parsed.ok) + '，落盘文件数 ' + files.length + '。',
          errorDetail: stderrTail,
          exitCode,
        }
      }

      // 图已落盘 —— 以下失败都不影响出图结果本身。
      const { refs, note } = await attachImages(ctx, exec, files)
      if (note) notes.push(note)
      return {
        files,
        images: refs,
        model: typeof parsed.model === 'string' ? parsed.model : a.model,
        size: typeof parsed.size === 'string' ? parsed.size : a.size,
        n: Number.isInteger(parsed.n) ? parsed.n : files.length,
        confirmed: picked.confirmed,
        elapsedMs: Number.isInteger(parsed.elapsedMs) ? parsed.elapsedMs : 0,
        note: notes.join(' '),
      }
    },
  })), 'seedream: tool')

  console.log('[h-dsh-seedream] 就绪：seedream_draw -> ' + cfg.scriptAbs
    + '（千问 -> ' + cfg.qwenScriptAbs
    + '；MiniMax -> ' + cfg.minimaxScriptAbs + '；默认 ' + cfg.defaultModel + '/' + cfg.defaultSize
    + '；出图前弹窗确认=' + (cfg.confirmBeforeDraw ? '开' : '关') + '，落盘 ' + cfg.outDirAbs + '）')
  // 热重载探针（2026-09-15）：apply() 每次执行都打一行带 ISO 时间戳的日志。
  // 用途：日志里**多出这一行**即证明 cordis hmr 真的重载了本插件（且服务器未重启）。
  console.log('[h-dsh-seedream] apply() @ ' + new Date().toISOString() + '（热重载探针）')
}

/** 读 subprocess 的收集式输出（偏移式读取器，不消费字节）。 */
function readStream(handle, which) {
  try {
    const r = handle.collected && handle.collected[which]
    if (!r || typeof r.readFrom !== 'function') return ''
    const got = r.readFrom(0)
    if (typeof got === 'string') return got
    if (got && typeof got.text === 'string') return got.text
    if (got && got.bytes !== undefined) return Buffer.from(got.bytes).toString('utf8')
    return String(got === undefined || got === null ? '' : got)
  } catch {
    return ''
  }
}

/** 取尾部若干行（报错时给用户看最有用的那几行）。 */
function tailLines(text, n) {
  if (!text) return ''
  const lines = text.split(/\r?\n/).filter((l) => l.trim() !== '')
  return lines.slice(-n).join('\n')
}

/** 退出码人话解释（按后端分开：两家脚本的 2 各自代表自己的 key 没配）。 */
function explainExit(code, family) {
  if (code === 2) {
    if (family === 'qwen') {
      return '多为缺少 DASHSCOPE_API_KEY（阿里云百炼），可跑 qwen-draw.cjs --check-key 核对'
    }
    if (family === 'minimax') {
      return '多为缺少 MINIMAX_CN_API_KEY（MiniMax 开放平台），可跑 工具\\minimax-image\\draw.cjs --check-key 核对'
    }
    return '多为缺少 ARK_API_KEY，可跑 draw.cjs --check-key 核对'
  }
  if (code === 1) return '脚本报错，细节见下面 stderr'
  return '非预期退出码'
}

/** 给 handle.done 加超时；超时回调负责终止子进程。 */
function withTimeout(promise, ms, onTimeout) {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => {
      try { onTimeout() } catch { /* ignore */ }
      reject(new Error('超时 ' + Math.round(ms / 1000) + 's'))
    }, ms)
    promise.then(
      (v) => { clearTimeout(t); resolve(v) },
      (e) => { clearTimeout(t); reject(e) },
    )
  })
}
