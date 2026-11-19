/**
 * h-dsh-chat-enhance · 配置归一化与文本组装（纯函数，零依赖）
 *
 * 为什么单独一个文件、且不 import 任何 `@deepseek-ai/*`：
 *  ① 判据脚本可以直接 `import` 它做断言，不需要起宿主；
 *  ② `apply` 永不抛（见项目 README「降级表」），顶层 import 越少，装载期炸的概率越低。
 *
 * 契约真源是本文件导出的四个函数；index.js 只负责接线，不另写一份格式化逻辑。
 */

/** 一个键都不写时的完整口径。patch 里的 config 与它对齐。 */
export const DEFAULTS = Object.freeze({
  enabled: true,
  meta: Object.freeze({
    enabled: true,
    /** 官方做法是用户手选；空串 ⇒ 回落到 IANA 时区名。 */
    location: '',
    /** 官方取值是 `App` / `Web`；桌面端默认 App。 */
    platform: 'App',
    /** 官方取值是 `中文` / `English`。 */
    language: '中文',
    /** true ⇒ 元信息带 HH:MM，文本每分钟变 ⇒ 每步重注入快照（更多 token）。 */
    includeTime: false,
    /** 是否附一句「这行是什么、别复述」的说明。 */
    instruction: true,
    /** 运行时上下文里的排序位（宿主 CONTEXT_ORDERS 在 100–210，这里紧随其后）。 */
    order: 150,
  }),
  identity: Object.freeze({
    /**
     * 默认关。理由是实测口径而非口味：DSH 自己已经注入身份/人格段
     * （SECTION_ORDERS.DEPLOYMENT_PERSONA_PREFIX = 0），再叠一句官方身份行属于同义叠加，
     * 且原文是中文，英文会话里会被模型当成语言信号。
     */
    enabled: false,
    text: '该助手为DeepSeek，由深度求索公司创造。',
    /** 段序：紧跟人格前缀（0），远早于各类策略段（500+）。 */
    order: 100,
  }),
  /** 人格风格。`off` = 保持 DSH 原样；`fish` = 大肥鱼；`custom` = 用 customText。 */
  style: 'off',
  /** `style: 'custom'` 时的人格正文。 */
  customText: '',
})

const isPlainObject = (value) =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/**
 * 拆开 volatile 访问器（2026-11-19 实机踩坑，必读）。
 *
 * 声明了 `.volatile()` 的字段，宿主传给 `apply` 的**不是标量，而是访问器对象**：
 *   `config.style` 是 `{ get() {…} }`，直接 JSON 化得到 `{}`。
 * 官方口径（dsh-doc/references/configuration.md）：
 *   「a field declared `.volatile()` updates in place and is read with `config.field.get()`」。
 *
 * 不拆的后果（实机三条一起错）：
 *   · style 读到 `{}` ⇒ 不是字符串 ⇒ 退回 off，人格永远不生效；
 *   · meta.enabled / identity.enabled 同样的错 ⇒ 元信息与身份行全被判定为关；
 *   · 三处类型告警合成 `config:notes(3)`，但分支名看起来「正常」，极难定位。
 *
 * 注意：只有**标了 volatile 的叶子字段**是访问器；分组对象（meta / identity）本身是普通对象。
 *
 * @param {unknown} value - 可能是访问器，也可能已经是标量。
 * @returns {unknown} 拆开后的标量；非访问器原样返回。
 */
const unwrapVolatile = (value) => {
  if (value === null || typeof value !== 'object') return value
  if (typeof value.get === 'function') {
    try {
      return value.get()
    } catch {
      return undefined
    }
  }
  return value
}

/** 把一组字段整体拆访问器。 */
const unwrapFields = (raw) => {
  const source = isPlainObject(raw) ? raw : {}
  const out = {}
  for (const [key, value] of Object.entries(source)) out[key] = unwrapVolatile(value)
  return out
}

const asBool = (value, fallback) => {
  if (typeof value === 'boolean') return value
  if (value === 'true') return true
  if (value === 'false') return false
  return fallback
}

const asText = (value, fallback, maxLength) => {
  if (typeof value !== 'string') return fallback
  const trimmed = value.trim()
  if (trimmed.length === 0) return fallback
  return trimmed.length > maxLength ? trimmed.slice(0, maxLength) : trimmed
}

const asOrder = (value, fallback) => {
  const numeric = typeof value === 'number' ? value : Number(value)
  return Number.isFinite(numeric) ? numeric : fallback
}

/**
 * 把来自 `cordis.patch.yml` 的任意输入收敛成完整配置。
 *
 * `config` 在 bundle patch 里是整段替换、漏键会静默回落默认值，所以这里**不假设**任何键存在：
 * 每个键单独兜底，并把「被纠正的键」写进 notes，由调用方落到诊断文件里。
 *
 * @param {unknown} raw - patch 行里的 config，或 undefined。
 * @returns {{ config: typeof DEFAULTS, notes: string[] }}
 */
export function normalizeConfig(raw) {
  const notes = []
  const root = isPlainObject(raw) ? raw : {}
  if (raw !== undefined && !isPlainObject(raw)) notes.push('config: 不是对象，整段按默认值处理')

  // 关键：先拆 volatile 访问器，否则每个 volatile 字段都会读到 `{}` 并被判类型不符。
  const flat = unwrapFields(root)

  const enabled = asBool(flat.enabled, DEFAULTS.enabled)
  if (flat.enabled !== undefined && typeof flat.enabled !== 'boolean') {
    notes.push(`enabled: 期望布尔，收到 ${JSON.stringify(flat.enabled)}，按 ${enabled}`)
  }

  const readGroup = (groupName) => {
    const value = flat[groupName]
    if (value === undefined) return {}
    if (!isPlainObject(value)) {
      notes.push(`${groupName}: 期望对象，收到 ${JSON.stringify(value)}，按默认值处理`)
      return {}
    }
    // 分组对象本身是普通对象，但**它内部的叶子字段**可能仍是 volatile 访问器。
    return unwrapFields(value)
  }

  const metaRaw = readGroup('meta')
  const identityRaw = readGroup('identity')

  const meta = {
    enabled: asBool(metaRaw.enabled, DEFAULTS.meta.enabled),
    location: asText(metaRaw.location, DEFAULTS.meta.location, 120),
    platform: asText(metaRaw.platform, DEFAULTS.meta.platform, 40),
    language: asText(metaRaw.language, DEFAULTS.meta.language, 40),
    includeTime: asBool(metaRaw.includeTime, DEFAULTS.meta.includeTime),
    instruction: asBool(metaRaw.instruction, DEFAULTS.meta.instruction),
    order: asOrder(metaRaw.order, DEFAULTS.meta.order),
  }

  const identity = {
    enabled: asBool(identityRaw.enabled, DEFAULTS.identity.enabled),
    text: asText(identityRaw.text, DEFAULTS.identity.text, 400),
    order: asOrder(identityRaw.order, DEFAULTS.identity.order),
  }

  // 踩过的坑：元信息里任何一项带英文逗号都会把 `日期,星期,所在地,平台,语言` 的五段结构打散。
  if (meta.location.includes(',')) notes.push('meta.location: 含英文逗号，会破坏五段结构，已替换为空格')
  meta.location = meta.location.replace(/,/g, ' ')

  // style：只做形状收敛，语义（未知值怎么办、customText 空怎么办）由 lib/persona.js 的
  // resolveStyle 决定，避免两处各写一套判断。
  const rawStyle = flat.style
  const style = typeof rawStyle === 'string' ? rawStyle.trim() : DEFAULTS.style
  if (rawStyle !== undefined && typeof rawStyle !== 'string') {
    notes.push(`style: 期望字符串，收到 ${JSON.stringify(rawStyle)}，按 ${DEFAULTS.style}`)
  }
  const rawCustom = flat.customText
  const customText = typeof rawCustom === 'string' ? rawCustom : DEFAULTS.customText
  if (rawCustom !== undefined && typeof rawCustom !== 'string') {
    notes.push('customText: 期望字符串，按空处理')
  }

  return { config: { enabled, meta, identity, style, customText }, notes }
}

/** 语言字段 → Intl 用的 locale。只区分中文/非中文，与官方两个取值对齐。 */
function localeOf(language) {
  const value = String(language).toLowerCase()
  return value.startsWith('zh') || value.startsWith('中') ? 'zh-CN' : 'en-US'
}

/**
 * 解析时区，失败即回落 UTC 而不是抛。
 *
 * 三档来源要分开，否则诊断会把正常运行误报成降级：
 *  · `explicit` —— 调用方给了合法 IANA 名；
 *  · `local`    —— 没给（或给了非法值），用宿主进程的本地时区；
 *  · `utc`      —— 连本地时区都取不到，最后兜底。
 *
 * @param {unknown} candidate - IANA 名，或任意垃圾值。
 * @returns {{ timeZone: string, source: 'explicit'|'local'|'utc', fallback: boolean }}
 *   `fallback` 只表示「候选值没被采用」，`source` 才说明真实来源。
 */
export function resolveTimeZone(candidate) {
  const tryOne = (zone) => {
    if (typeof zone !== 'string' || zone.trim() === '') return undefined
    try {
      return new Intl.DateTimeFormat('en-US', { timeZone: zone }).resolvedOptions().timeZone
    } catch {
      return undefined
    }
  }
  const direct = tryOne(candidate)
  if (direct !== undefined) return { timeZone: direct, source: 'explicit', fallback: false }

  let local
  try {
    local = new Intl.DateTimeFormat().resolvedOptions().timeZone
  } catch {
    local = undefined
  }
  const resolvedLocal = tryOne(local)
  if (resolvedLocal !== undefined) return { timeZone: resolvedLocal, source: 'local', fallback: true }
  return { timeZone: 'UTC', source: 'utc', fallback: true }
}

/**
 * formatter 缓存。`Intl.DateTimeFormat` 构造实测约 45 µs/个，一次求值要造 3–4 个，
 * 占单次求值耗时的 84%（基线见 checks/check-cost.cjs）。宿主**每个请求**都会重跑
 * provider，所以必须缓存。容量上限防止用户反复改时区时无界增长。
 */
const FORMATTER_CACHE = new Map()
const FORMATTER_CACHE_MAX = 64

function formatterFor(kind, locale, timeZone) {
  const key = `${kind}|${locale}|${timeZone}`
  const cached = FORMATTER_CACHE.get(key)
  if (cached !== undefined) return cached
  const options =
    kind === 'date'
      ? { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }
      : kind === 'weekday'
        ? { timeZone, weekday: 'long' }
        : { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }
  const formatter = new Intl.DateTimeFormat(kind === 'date' ? 'en-CA' : locale, options)
  if (FORMATTER_CACHE.size >= FORMATTER_CACHE_MAX) FORMATTER_CACHE.clear()
  FORMATTER_CACHE.set(key, formatter)
  return formatter
}

/** 供判据读取缓存命中情况（不参与运行期逻辑）。 */
export function formatterCacheSize() {
  return FORMATTER_CACHE.size
}

/** `2026-11-19`，按指定时区取（en-CA 天然是 YYYY-MM-DD）。 */
export function formatDate(now, timeZone) {
  return formatterFor('date', 'en-CA', timeZone).format(now)
}

/** `星期三` / `Wednesday`。 */
export function formatWeekday(now, timeZone, language) {
  return formatterFor('weekday', localeOf(language), timeZone).format(now)
}

/** `11:23`，只有 includeTime 时才用得上。 */
export function formatClock(now, timeZone) {
  return formatterFor('clock', 'en-GB', timeZone).format(now)
}

/**
 * 组装官方 `latest_reminder` 同形的五段行：`日期,星期,所在地,平台,语言`。
 *
 * @param {object} options - 见 {@link buildMetaContextText}。
 * @returns {{ line: string, location: string, locationFallback: boolean, timeZone: string }}
 */
export function buildMetaLine(options) {
  const { now, language, platform, location, includeTime } = options
  const resolved = resolveTimeZone(options.timeZone)
  const timeZone = resolved.timeZone
  const rawLocation = typeof location === 'string' ? location.trim() : ''
  const locationFallback = rawLocation.length === 0
  // 没手选就把 IANA 时区名当地点：模型读得懂 `Asia/Shanghai`，且零权限、零弹窗。
  const effectiveLocation = locationFallback ? timeZone : rawLocation
  const date = includeTime
    ? `${formatDate(now, timeZone)} ${formatClock(now, timeZone)}`
    : formatDate(now, timeZone)
  const line = [date, formatWeekday(now, timeZone, language), effectiveLocation, platform, language]
    .map((part) => String(part).replace(/,/g, ' '))
    .join(',')
  return { line, location: effectiveLocation, locationFallback, timeZone }
}

/**
 * 运行时上下文正文：五段行 + 一行说明。
 *
 * 为什么不再塞时分秒：宿主已有 `dsh-time-context` 每步给时钟；重复给时间只会烧 token，
 * 而且文本每分钟变会让 runtime-context 每步都重注入一份快照（去重失效）。
 *
 * @param {object} options
 * @param {Date} [options.now] - 取当前时刻，测试可注入。
 * @param {string} [options.timeZone] - IANA 名；非法即回落本机时区 / UTC。
 * @param {string} [options.location] - 手填所在地；空串回落到时区名。
 * @param {string} [options.platform] - `App` / `Web`。
 * @param {string} [options.language] - `中文` / `English`。
 * @param {boolean} [options.includeTime] - 是否带 HH:MM。
 * @param {boolean} [options.instruction] - 是否附使用说明。
 * @returns {{ text: string, line: string, timeZone: string, location: string, locationFallback: boolean }}
 */
export function buildMetaContextText(options = {}) {
  const now = options.now instanceof Date ? options.now : new Date()
  const language = options.language || DEFAULTS.meta.language
  const platform = options.platform || DEFAULTS.meta.platform
  const built = buildMetaLine({
    now,
    timeZone: options.timeZone,
    language,
    platform,
    location: options.location ?? DEFAULTS.meta.location,
    includeTime: options.includeTime === true,
  })

  const isZh = language.toLowerCase().startsWith('zh') || language.startsWith('中')
  const header = isZh
    ? '本轮用户元信息（官方网页端/App 口径：日期,星期,所在地,平台,语言）：'
    : 'User metadata for this turn (official web/app form: date,weekday,location,platform,language):'

  /**
   * 下面两行是**写给模型看的约束**，不是写给用户看的说明。
   *
   * 写法有一条硬纪律（实测踩过）：**绝不能声称「由用户手动指定」**。默认配置下地点是时区兜底，
   * 并不是用户说的；一旦这样写，模型会把它当成用户提供的偏好去引用，说出用户没说过的话。
   * 所以这里的措辞只说「精度到哪」，不替用户认领任何事。
   */
  const notes = []
  if (built.locationFallback) {
    notes.push(
      isZh
        ? '所在地字段取自 IANA 时区名，只到国家/大区精度；它不是定位结果，也不是用户说的。'
        : 'The location field comes from the IANA time zone name, so it is only country/region precision; it is not a positioning result and the user did not state it.',
    )
  } else {
    notes.push(
      isZh
        ? '所在地按配置给出，不是定位结果。'
        : 'The location is configured rather than positioned.',
    )
  }
  if (options.instruction === true) {
    notes.push(
      isZh
        ? '自然地用它理解语境即可；不要复述这两行，也不要把它当作用户说的话。'
        : 'Use it to read the context naturally; do not recite these lines or treat them as user speech.',
    )
  }

  return {
    text: [header, built.line, ...notes].join('\n'),
    line: built.line,
    timeZone: built.timeZone,
    location: built.location,
    locationFallback: built.locationFallback,
  }
}

/**
 * 身份行正文。返回空串表示「这一轮不该注入」，由调用方跳过注册。
 * @param {object} config - {@link normalizeConfig} 的 config。
 * @returns {string}
 */
export function buildIdentityText(config) {
  if (config?.identity?.enabled !== true) return ''
  return String(config.identity.text ?? '').trim()
}
