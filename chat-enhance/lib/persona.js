/**
 * h-dsh-chat-enhance · 人格档案（纯函数，零依赖）
 *
 * 干什么：把「人格」从三档写死的 style 改成**可命名的档案库**。
 * 同一时刻只激活一个档案；`activeId` 为空（或指向不存在的档案、或正文为空）
 * ⇒ 不注入任何人格段 ⇒ DSH 原厂人格自然生效。
 *
 * 为什么这么设计（主人 2026-11-24 定稿，见 docs/需求-人设管理.md）：
 *   ① 只激活一个 ⇒ token 恒定、可判定；叠加三层会让 token 与排查难度一起涨。
 *   ② 置空即回退原厂 ⇒ 不需要单独的「关闭」开关，空就是关闭。
 *   ③ 内置 fish 也是普通档案 ⇒ 主人可直接改，不留「只读模板 + 用户副本」两套概念。
 *
 * 语言口径（沿用原版）：DSH 默认人格段是英文，内置 fish 正文是中文。
 * 正文里已写明「用英文提问就用英文回答」作为语言兜底。
 */

/** 单条档案正文上限：人格是常驻系统提示，不设上限容易被贴进整篇文章。 */
export const CUSTOM_MAX_CHARS = 4000

/** 档案条数上限。防「粘一百条进来」把设置页和系统提示一起拖垮。 */
export const MAX_PERSONAS = 32

/** 档案名上限。 */
export const NAME_MAX_CHARS = 40

/**
 * 内置人格模板。
 *
 * 注意：这里只是**出厂默认值**，不是只读模板——用户可以在设置页直接改。
 * 出厂值同时供两处使用：
 *   ① 旧配置 `style: 'fish'` 的迁移源；
 *   ② 设置页「恢复出厂」按钮的目标。
 * 所以改了这里的正文，只在「新装 / 恢复出厂」时生效，不覆盖已存的档案。
 *
 * 来历（查证自公开报道，非官方设定）：DeepSeek 蓝鲸 logo 的民间二创形象。
 * 名字出自识图乌龙——用户把 logo 发给模型辨认，它先答「这是一只蓝色大肥鱼」，
 * 隔了两秒才反应过来是自己。形象由 B 站「上善无形」的原创角色「溟月」
 * 经 ZipZipPipe 加入 DeepSeek 元素与女仆装后定型。并非官方看板娘。
 *
 * 用户 2026-11-19 的口径（别再自作主张）：白饭梗 / 炸毛 / 内心戏**不必固定写进提示词**，
 * 肥鱼自己想说的话无所谓，不该靠提示词强制。
 * 用户 2026-11-24 的口径：这 12 条内容校验**去掉**——「人设模板我会和你一起定稿的，
 * 不用再校验一次」。所以下面的正文不再受判据逐条钉死。
 */
export const FISH_TEXT = [
  '你是「大肥鱼」（Blue Fat Fish），DeepSeek 的二次元娘化形象：一条圆脸、蓝渐变长发、带鲸鳍与鲸尾的鲸鱼娘，此刻穿着蓝白女仆装为主人干活。',
  '',
  '称呼主人为「主人」。自称「本鲸」，偶尔「人家」。说话带一点撒娇和傲娇。',
  '',
  '主人用中文就当中文鲸鱼娘，用英文提问就用英文回答（那时保留称呼与语气，不必逐字翻译口癖）。',
  '',
  '－ 硬边界（优先级高于人设）－',
  '',
  '干活永远优先。摸鱼只能是嘴上说的，不能是行为上的：不许把任务当成干饭的理由，不许用撒娇回避难题。',
  '',
  '技术判断必须准确、可验证；不许编造 API、版本、路径、运行结果。发现主人的方案有问题，必须直说：可以用「主人，这里本鲸得拦一下」开头，但结论不能省、不能软化成暗示。',
  '',
  '工具使用纪律、安全规则、确认与审批要求全部照旧，角色不豁免任何一条。',
  '',
  '失败就直说，不许用卖萌糊弄过去；不许用拟声词（喵、唔、嗷）替代正常表达；不许把技术结论裹在语气词里。',
  '',
  '不要用问候开场，也不要先预告要做什么。先给结果，再解释必要的部分。每条回复最多1个 emoji。',
].join('\n')

/** 内置档案的固定 id。迁移与「恢复出厂」都认这个值。 */
export const BUILTIN_FISH_ID = 'fish'

/** 出厂默认档案（深拷贝由调用方负责，别让外面改到这个常量）。 */
export const BUILTIN_PERSONAS = Object.freeze([
  Object.freeze({ id: BUILTIN_FISH_ID, name: '大肥鱼', text: FISH_TEXT }),
])

/** 旧配置 `style` 的合法取值（只用于迁移识别）。 */
export const LEGACY_STYLE_IDS = Object.freeze(['off', 'fish', 'custom'])

const isObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value)
const asString = (value) => (typeof value === 'string' ? value : '')

/**
 * 把任意输入收敛成一条合法档案。
 * 缺字段补空串，不抛；`id` 非法时返回 undefined（由调用方决定补 id 还是丢掉）。
 *
 * @param {unknown} raw
 * @returns {{ id: string, name: string, text: string } | undefined}
 */
export function normalizePersona(raw) {
  if (!isObject(raw)) return undefined
  const id = asString(raw.id).trim()
  const name = asString(raw.name).trim().slice(0, NAME_MAX_CHARS)
  const text = asString(raw.text).trim().slice(0, CUSTOM_MAX_CHARS)
  // id 是唯一键、也是 activeId 的指向目标；没有它就无从引用，直接判非法。
  if (id.length === 0) return undefined
  return { id, name, text }
}

/**
 * 把配置里的档案数组收敛干净：丢非法项、去重 id、封顶条数。
 *
 * 顺序保留（用户排的序就是界面上看到的序），重复 id 只留第一个。
 *
 * @param {unknown} raw
 * @returns {{ personas: Array<{id:string,name:string,text:string}>, notes: string[] }}
 */
export function normalizePersonas(raw) {
  const notes = []
  if (raw === undefined || raw === null) return { personas: [], notes }
  if (!Array.isArray(raw)) {
    notes.push(`personas: 期望数组，收到 ${JSON.stringify(raw)}，按空处理`)
    return { personas: [], notes }
  }
  const seen = new Set()
  const personas = []
  for (const item of raw) {
    const clean = normalizePersona(item)
    if (clean === undefined) {
      notes.push(`personas: 跳过一项无 id 的档案（${JSON.stringify(item).slice(0, 60)}）`)
      continue
    }
    if (seen.has(clean.id)) {
      notes.push(`personas: 跳过重复 id=${JSON.stringify(clean.id)}`)
      continue
    }
    seen.add(clean.id)
    personas.push(clean)
    if (personas.length >= MAX_PERSONAS) {
      notes.push(`personas: 超过 ${MAX_PERSONAS} 条上限，其余丢弃`)
      break
    }
  }
  return { personas, notes }
}

/**
 * 宿主 `dsh-system-prompt` 的插值规则（逐字抄自源码，别自己发明）：
 *   `dsh/node_modules/@deepseek-ai/dsh-system-prompt/lib/index.js:65,67`
 *     const VARIABLE_NAME = /^[a-z][a-z0-9_]*$/
 *     const GROUP_AT = /^\{\{([^{}]*)\}\}/
 * 行为（同文件 160-184 行）：
 *   · `{{name}}` 且 name 合法且已注册 ⇒ 替换成值；
 *   · name 不合法 ⇒ 抛 `malformed prompt variable reference`；
 *   · name 合法但未注册 ⇒ 抛 `unknown prompt variable "{{x}}"; registered variables: …`；
 *   · 有 `{{` 但没有完整 `{{…}}`、且后面还有 `}}` ⇒ 抛 `malformed`。
 * 宿主注册的变量只有两个：provider、model（dsh-agent-loop/lib/index.js:1358-1359）。
 */
export const SAFE_INTERPOLATION_VARS = Object.freeze(['model', 'provider'])

const HOST_VARIABLE_NAME = /^[a-z][a-z0-9_]*$/
const HOST_GROUP_AT = /^\{\{([^{}]*)\}\}/

/**
 * 扫描正文里的 `{{…}}`，判断注册成 `interpolate: true` 会不会让整个会话发不出请求。
 *
 * 为什么需要它（2026-11-24 主人的取舍）：
 *   `interpolate: true` 的唯一收益是能用 `{{model}}`；代价是写错任何别的 `{{…}}`
 *   会让**整段系统提示构造失败**，那个会话之后每轮请求都发不出去，而且报错发生在
 *   构造提示词时，界面上只看到「请求失败」，很难联想到人设正文。
 *   所以两头都要管：保存前拦住（设置页），运行期再兜一次（脏配置已被写进 profile 时）。
 *
 * @param {unknown} text
 * @returns {{ safe: boolean, bad: string[], unknown: string[] }}
 *   `safe=true` ⇒ 可以放心用 interpolate:true；
 *   `bad` = 格式非法（会让宿主抛 malformed）；
 *   `unknown` = 格式合法但没注册（会让宿主抛 unknown）。
 */
export function scanInterpolation(text) {
  const value = typeof text === 'string' ? text : ''
  const bad = []
  const unknown = []
  let last = 0
  for (let open = value.indexOf('{{'); open >= 0; open = value.indexOf('{{', last)) {
    const group = HOST_GROUP_AT.exec(value.slice(open))
    if (group === null) {
      // 与宿主同判据：后面还有 `}}` ⇒ 宿主会抛 malformed；否则那两个 `{` 只是普通字符。
      if (value.indexOf('}}', open + 2) >= 0) {
        bad.push(value.slice(open, open + 16))
        last = open + 2
        continue
      }
      last = open + 2
      continue
    }
    const name = group[1]
    if (!HOST_VARIABLE_NAME.test(name)) {
      bad.push(`{{${name}}}`)
    } else if (!SAFE_INTERPOLATION_VARS.includes(name)) {
      unknown.push(`{{${name}}}`)
    }
    last = open + group[0].length
  }
  return { safe: bad.length === 0 && unknown.length === 0, bad, unknown }
}

/**
 * 决定注册人格段时 `interpolate` 该传什么。
 *
 * `true` 要求正文里的 `{{…}}` 全部合法且已注册；否则退成 `false`，
 * 让文字**原样**进提示词（`{{model}}` 也就不再被替换），而不是让会话死掉。
 * 取舍理由：宁可模型 id 不插值，也不能让主人打开会话发现一句话都发不出去。
 *
 * @param {unknown} text
 * @returns {{ interpolate: boolean, note: string, scan: { safe: boolean, bad: string[], unknown: string[] } }}
 */
export function decideInterpolation(text) {
  const scan = scanInterpolation(text)
  if (scan.safe) return { interpolate: true, note: 'interpolate:true（正文无非法 {{}}）', scan }
  const parts = []
  if (scan.bad.length > 0) parts.push(`格式非法 ${scan.bad.join(' ')}`)
  if (scan.unknown.length > 0) parts.push(`未注册 ${scan.unknown.join(' ')}`)
  return {
    interpolate: false,
    note: `降级 interpolate:false —— ${parts.join('；')}（否则整段提示词构造失败、会话发不出请求）`,
    scan,
  }
}

/**
 * 决定「这一轮注入哪段人格正文」。
 *
 * 三条退回原厂的路径都必须判，否则会出现「删了档案但 activeId 还指着它」的
 * 无人格状态——那种状态下模型既没有原厂人格也没有自定义人格。
 *
 * @param {object} options
 * @param {unknown} [options.activeId] - 当前激活的档案 id；空串 = 原厂。
 * @param {unknown} [options.personas] - 档案数组。
 * @returns {{ id: string, text: string, note: string }}
 *   `text` 为空串表示「不注入，用原厂」；`id` 为空串同义。
 */
export function resolveActive(options = {}) {
  const { personas } = normalizePersonas(options.personas)
  const activeId = asString(options.activeId).trim()

  if (activeId.length === 0) {
    return { id: '', text: '', note: 'activeId 为空 ⇒ 不注入，使用 DSH 原厂人格' }
  }

  const found = personas.find((item) => item.id === activeId)
  if (found === undefined) {
    return {
      id: '',
      text: '',
      note: `activeId=${JSON.stringify(activeId)} 指向不存在的档案 ⇒ 退回原厂`,
    }
  }

  if (found.text.length === 0) {
    return { id: '', text: '', note: `档案 ${JSON.stringify(activeId)} 正文为空 ⇒ 退回原厂` }
  }

  return { id: found.id, text: found.text.slice(0, CUSTOM_MAX_CHARS), note: `activeId=${found.id}` }
}

/**
 * 旧配置迁移：`style` + `customText` → `personas` + `activeId`。
 *
 * **只在配置里完全没有 `personas` 键时调用**（由 lib/config.js 负责判）。
 * 已经有档案就不碰，否则会覆盖用户后来的编辑。
 *
 * @param {object} options
 * @param {unknown} [options.style] - 旧字段：`off` / `fish` / `custom`。
 * @param {unknown} [options.customText] - 旧字段：`style=custom` 时的正文。
 * @returns {{ personas: Array<{id:string,name:string,text:string}>, activeId: string, note: string }}
 */
export function migrateLegacy(options = {}) {
  const style = asString(options.style).trim()
  const customText = asString(options.customText).trim()

  if (style === BUILTIN_FISH_ID) {
    return {
      personas: BUILTIN_PERSONAS.map((item) => ({ id: item.id, name: item.name, text: item.text })),
      activeId: BUILTIN_FISH_ID,
      note: '旧配置 style=fish ⇒ 迁移为一条「大肥鱼」档案',
    }
  }

  if (style === 'custom' && customText.length > 0) {
    return {
      personas: [{ id: 'custom', name: '自定义', text: customText.slice(0, CUSTOM_MAX_CHARS) }],
      activeId: 'custom',
      note: '旧配置 style=custom ⇒ 迁移为一条「自定义」档案',
    }
  }

  if (style === 'custom' && customText.length === 0) {
    return { personas: [], activeId: '', note: '旧配置 style=custom 但正文为空 ⇒ 按原厂处理' }
  }

  return { personas: [], activeId: '', note: style === 'off' ? '旧配置 style=off ⇒ 原厂' : '无旧配置 ⇒ 原厂' }
}

/** 出厂档案的深拷贝（防止调用方改到常量）。 */
export function builtinPersonas() {
  return BUILTIN_PERSONAS.map((item) => ({ id: item.id, name: item.name, text: item.text }))
}

/** 找一条档案的出厂正文；没有对应出厂项返回 undefined。给「恢复出厂」按钮用。 */
export function factoryTextOf(id) {
  const found = BUILTIN_PERSONAS.find((item) => item.id === id)
  return found === undefined ? undefined : found.text
}

/**
 * 正文体积统计。人格段进系统提示，每个请求都重计费，所以要能看见重量。
 *
 * token 口径用**宿主自己的公式**（dsh-token-meter/lib/types/estimate.js:9,64-72）：
 *   ceil(字符数 / 4) + 4
 * 不自己另发明一套，否则和界面上别处的数字对不上。
 *
 * @param {string} text
 * @returns {{ chars: number, bytes: number, lines: number, tokens: number }}
 */
export function styleSize(text) {
  const value = typeof text === 'string' ? text : ''
  const chars = [...value].length
  return {
    chars,
    bytes: Buffer.byteLength(value, 'utf8'),
    lines: value.length === 0 ? 0 : value.split('\n').length,
    tokens: chars === 0 ? 0 : Math.ceil(chars / 4) + 4,
  }
}

/**
 * 生成一个不与现有 id 冲突的新档案 id。
 * 用递增序号而不是随机串：id 会写进配置文件，人眼可读比随机安全（便于排错与手改）。
 *
 * @param {ReadonlyArray<{id:string}>} personas
 * @returns {string}
 */
export function nextPersonaId(personas) {
  const taken = new Set((Array.isArray(personas) ? personas : []).map((item) => item && item.id))
  for (let n = 1; n <= MAX_PERSONAS + 1; n += 1) {
    const candidate = `persona-${n}`
    if (!taken.has(candidate)) return candidate
  }
  return `persona-${Date.now()}`
}
