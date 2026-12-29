/**
 * h-dsh-chat-enhance · host 半边
 *
 * 干什么：把官方网页端/App 每轮携带的两样东西补进 DSH 会话——
 *  ① 用户元信息 `日期,星期,所在地,平台,语言`（官方字段名 `latest_reminder`）；
 *  ② 身份行「该助手为DeepSeek，由深度求索公司创造。」（默认关，理由见 lib/config.js）。
 *
 * 挂在哪（宿主 0.2.2-rc.5 实测）：
 *  · 元信息 → `systemPrompt.context()`：汇入 `<system-reminder>` 形式的运行时上下文快照，
 *    按 name+text 去重，文本不变就不重复注入。**这是宿主上最贴近官方 latest_reminder 的通道**。
 *  · 身份行 → `systemPrompt.section()`：独立系统提示段，排在人格前缀之后。
 *  · 两者都不写 `agent/pre-step`、不造新事件类型 —— 否则要自己维护去重与 compaction 语义。
 *
 * 三条硬纪律（本机实测，违反即静默失败）：
 *  ① 绝不裸读 `ctx.<service>`：cordis ctx 是 Proxy，未 inject 的属性读会抛；一律走 readService / methodOf。
 *  ② `apply` 永不抛：桌面端插件抛错＝GUI 起不来。每条能力独立 try/catch，降级必须可观测。
 *  ③ 宿主 `console.warn` 不落盘：诊断自己写 `%TEMP%\chat-enhance\apply.jsonl`。
 */

import { homedir } from 'node:os'
import { join } from 'node:path'
import { appendFileSync, mkdirSync } from 'node:fs'
import { createRequire } from 'node:module'

import {
  normalizeConfig,
  buildMetaContextText,
  buildIdentityText,
  resolveTimeZone,
  readActivePersona,
  DEFAULTS,
} from './lib/config.js'
import { styleSize, FISH_TEXT, BUILTIN_FISH_ID, decideInterpolation } from './lib/persona.js'
import { loadSchema } from './lib/kernel.js'

export const name = 'h-dsh-chat-enhance'

/**
 * 等 `systemPrompt` 就绪再 apply（2026-11-19 实机踩坑）。
 *
 * 症状：不加这行时，`apply` 里 `readService(ctx, 'systemPrompt')` 拿不到服务，
 * 诊断文件里永远是 `systemPrompt:absent`，两个注册面全跳过 —— 插件装上了却完全空转。
 *
 * 原因：cordis 只在插件**声明** `inject` 时才等；没声明就立刻 apply。
 * 而 profile 各行是并发 mount，`systemPrompt` 可能还没 provide。
 *
 * 权衡（对照 gai-dsh-plugin §2.3）：模块级 inject 会把 apply 整体推后到服务到齐，
 * 也就会连 `Config` 校验一起拖住；但本插件**除了 systemPrompt 之外没有别的独立能力**
 *（诊断写入、配置读取都不需要服务），所以整体推后没有副作用，这里选它而不是 `ctx.inject()` 子 fiber。
 */
export const inject = ['systemPrompt']

/**
 * Config：**必须在模块顶层同步导出**，宿主要在被 import 时就拿到它。
 *
 * 为什么不能简单写 `import Schema from '@deepseek-ai/schemastery'`：
 * 本插件是 link 到工作区的，向上查找链到不了 profile ⇒ 裸 import 必 ERR_MODULE_NOT_FOUND（已实测）。
 * 而 `settings.describe()` 只列「导出 Config schema 的插件」，没有它插件页开关读写全落空。
 *
 * 做法：用 `createRequire` 从 profile 解析内核包，再**同步**读它——
 * 这里用 createRequire(...)() 同步 require，因为 ESM 顶层 await 会让导出延后，
 * 宿主可能拿不到 Config。失败则退化成 undefined（插件照常工作，只是没有设置表单）。
 */
const Schema = (() => {
  try {
    // lib/kernel.js 的 resolveKernelEntry 是同步的，这里直接复用它的解析逻辑。
    // 单独 require 内核包而不 await import，是为了保证本模块求值完时 Config 已就绪。
    const profileDir = process.env.DSH_PROFILE_DIR
    const anchors = []
    if (typeof profileDir === 'string' && profileDir.length > 0) anchors.push(join(profileDir, 'package.json'))
    anchors.push(join(process.cwd(), 'package.json'))
    for (const anchor of anchors) {
      try {
        const requireFrom = createRequire(anchor)
        return requireFrom('@deepseek-ai/schemastery')
      } catch {
        /* 下一个 anchor */
      }
    }
  } catch {
    /* 整体降级 */
  }
  return undefined
})()

/**
 * 导出的 Config。
 *
 * volatile 规则（schemastery validateVolatileSchema 源码原文）：
 *   `if (schema.meta?.volatile && blocked) throw new ValidationError(
 *      "volatile fields require a fixed object path without an enclosing volatile field")`
 * ⇒ **外层对象不能标 volatile**，否则它的子字段一律非法（2026-11-19 踩过：
 *   `$.meta.enabled volatile fields require a fixed object path without an enclosing volatile field`）。
 * 所以 volatile 只标在**叶子字段**上；分组对象（meta / identity）保持普通 Schema。
 * 叶子标 volatile 的效果正是我们要的：改值就地生效，不 remount 整行插件。
 */
export const Config = Schema === undefined
  ? undefined
  : Schema.object({
      enabled: Schema.boolean().default(true).description('总开关').volatile(),
      meta: Schema.object({
        enabled: Schema.boolean().default(true).description('注入用户元信息').volatile(),
        location: Schema.string().default('').description('所在地；留空则用 IANA 时区名').volatile(),
        platform: Schema.string().default('App').description('平台：App / Web').volatile(),
        language: Schema.string().default('中文').description('语言：中文 / English').volatile(),
        includeTime: Schema.boolean().default(false).description('元信息带时:分（会破坏快照去重）').volatile(),
        instruction: Schema.boolean().default(true).description('附一句使用说明').volatile(),
      }).description('用户元信息'),
      identity: Schema.object({
        enabled: Schema.boolean().default(false).description('注入官方身份行').volatile(),
        text: Schema.string().default('该助手为DeepSeek，由深度求索公司创造。').volatile(),
      }).description('身份行'),
      // ── 人格档案库 ──
      //
      // 血管注意：**数组整体**标 volatile，元素内的字段一律不标。
      // schemastery 实测（2026-11-24）：元素内标 volatile 会抛
      //   `$.personas.*.text volatile fields require a fixed object path
      //    without an enclosing volatile field`
      // 只能标整体；此时 `config.personas.get()` 返回完整普通数组（已验证）。
      // 代价：改一条档案要重写整个数组（设置页整段 set 一次即可）。
      //
      // 为什么不标在元素上也能「就地生效」：整体 volatile 的访问器本身就是实时的，
      // 每次 get() 都拿那一刻的值 —— 这正是缺陷 B 所需要的行为。
      personas: Schema.array(
        Schema.object({
          id: Schema.string().default(''),
          name: Schema.string().default(''),
          text: Schema.string().default(''),
        }),
      )
        .default([])
        .description('人格档案库：{id,name,text} 数组；同一时刻只激活一个')
        .volatile(),
      activeId: Schema.string()
        .default('')
        .description('当前激活的档案 id；**留空 = 使用 DSH 原厂人格**')
        .volatile(),
    }).description('聊天增强：用户元信息 + 人格档案')

/**
 * 预设人格段的**固定段名**（宿主 `PERSONA_PREFIX_SECTION` 的字面值）。
 * 必须逐字一致才顶得掉预设那段——换名字只会多一段人格。
 */
const PERSONA_PREFIX_SECTION_NAME = 'deployment:persona-prefix'

/** 元信息上下文的名字：快照去重与「覆盖旧快照」都按它，改名等于换一条贡献。 */
const META_CONTEXT_NAME = 'chat-enhance/user-metadata'
/** 身份段的名字：与宿主 DEPLOYMENT_PERSONA_PREFIX 区分开，避免 shadow 掉官方人格段。 */
const IDENTITY_SECTION_NAME = 'chat-enhance/identity'

// ───────────────────────────── 诊断落盘（纪律 ③） ─────────────────────────────

/**
 * 诊断落盘目录。
 *
 * 为什么不用 `%TEMP%` 直接拼（2026-11-19 踩坑）：
 * 本机 DSH 把每个 shell 会话的 TEMP 改写成 `…\Temp\dsh-<id>` 这种**会话级沙箱目录**，
 * 而插件进程写的是它自己继承的 TEMP。两边不是同一个目录，
 * 结果就是「插件在写、人在另一个目录里找，找不到就以为没跑」——假阴性。
 *
 * 所以固定落到用户级 Temp 下的固定位置：`%LOCALAPPDATA%\Temp\chat-enhance\`。
 * 它在 Windows 上就是真正的用户临时目录，不随 DSH 会话变。
 */
const DIAG_DIR = join(
  process.env.LOCALAPPDATA || homedir(),
  'Temp',
  'chat-enhance',
)
let diagReady = true

/** 追加一行 JSON；写失败静默吞掉，绝不影响宿主启动。 */
function diag(record) {
  if (!diagReady) return
  try {
    mkdirSync(DIAG_DIR, { recursive: true })
    appendFileSync(
      join(DIAG_DIR, 'apply.jsonl'),
      `${JSON.stringify({ ts: new Date().toISOString(), pid: process.pid, ...record })}\n`,
      'utf8',
    )
  } catch {
    diagReady = false
  }
}

const messageOf = (error) => String((error && error.message) || error)

// ───────────────────────────── ctx 安全读取（纪律 ①） ─────────────────────────────

/** `'x' in ctx` 也可能抛（Proxy has 陷阱）。 */
function declaresProperty(ctx, key) {
  try {
    return ctx !== null && typeof ctx === 'object' && key in ctx
  } catch {
    return false
  }
}

/** 取方法：先 in 判定，再在 try 里读。 */
function methodOf(ctx, key) {
  if (!declaresProperty(ctx, key)) return undefined
  try {
    const value = ctx[key]
    return typeof value === 'function' ? value : undefined
  } catch {
    return undefined
  }
}

/** 取服务：`ctx.get(name)` 永不抛；拿不到再退回属性读。 */
function readService(ctx, serviceName) {
  const get = methodOf(ctx, 'get')
  if (get) {
    try {
      const value = get.call(ctx, serviceName)
      if (value != null) return value
    } catch {
      /* 非 cordis ctx，走下面的属性读 */
    }
  }
  if (!declaresProperty(ctx, serviceName)) return undefined
  try {
    const value = ctx[serviceName]
    return value == null ? undefined : value
  } catch {
    return undefined
  }
}

/** 在 ctx.effect 里注册，返回 disposer；ctx.effect 不可用就直接返回服务给的原生 disposer。 */
function registerOnce(ctx, label, install) {
  const run = () => install()
  const effect = methodOf(ctx, 'effect')
  if (effect) {
    try {
      return effect.call(ctx, () => run(), label)
    } catch (error) {
      diag({ stage: label, ok: false, reason: 'effect-failed', error: messageOf(error) })
      return undefined
    }
  }
  try {
    return run()
  } catch (error) {
    diag({ stage: label, ok: false, reason: 'install-failed', error: messageOf(error) })
    return undefined
  }
}

// ───────────────────────────── 内容组装 ─────────────────────────────

/**
 * 每轮现算的元信息正文。
 *
 * 已知边界（不是 bug，是刻意的）：宿主没有把「浏览器发出的 clientTimeZone」暴露给插件，
 * 所以这里只能用**宿主进程**的时区 + 手填所在地。桌面端两者同机，因此精度一致；
 * 若将来接远端 Host，这一行会退化成 Host 所在地。
 */
function metaTextProvider(config, timeZone) {
  const { meta } = config
  return () => {
    try {
      return buildMetaContextText({
        now: new Date(),
        timeZone,
        location: meta.location,
        platform: meta.platform,
        language: meta.language,
        includeTime: meta.includeTime,
        instruction: meta.instruction,
      }).text
    } catch (error) {
      // 单轮格式化失败不该让整轮请求失败：降级成空串（宿主会把它当作「无贡献」）。
      diag({ stage: 'meta-text', ok: false, error: messageOf(error) })
      return ''
    }
  }
}

const hasValidText = (provider) => {
  try {
    const value = provider()
    return typeof value === 'string' && value.length > 0
  } catch {
    return false
  }
}

// ───────────────────────────── apply ─────────────────────────────

/**
 * @param {object} ctx - cordis 上下文。
 * @param {unknown} rawConfig - patch 行里的 config。
 */
export function apply(ctx, rawConfig) {
  const branches = []
  const registered = { meta: false, identity: false }
  let config = null

  // 记录被纠正的键名，而不只是条数——`notes(3)` 这种只有数字的诊断看不出是哪个键错了。
  try {
    const normalized = normalizeConfig(rawConfig)
    config = normalized.config
    if (normalized.notes.length === 0) {
      branches.push('config:clean')
    } else {
      branches.push(`config:notes(${normalized.notes.length})`)
      for (const note of normalized.notes) diag({ stage: 'config-note', note })
    }

    const systemPrompt = readService(ctx, 'systemPrompt')
    const servicePresent = systemPrompt !== undefined
    branches.push(`systemPrompt:${servicePresent ? 'present' : 'absent'}`)

    // 服务缺席是「装了但完全空转」的唯一可见信号，必须显式落一条，不能只写在 branches 里。
    if (!servicePresent) {
      diag({
        stage: 'apply',
        ok: false,
        reason: 'systemPrompt-missing',
        hint: '插件已装载但拿不到 systemPrompt 服务。检查 index.js 是否 export const inject = ["systemPrompt"]；改完需重启桌面端。',
        branches: branches.join(' | '),
      })
    }

    if (!config.enabled) branches.push('disabled-by-config')

    const zone = resolveTimeZone(process.env.DSH_CHAT_ENHANCE_TZ)
    // 只有「连本地时区都取不到、退回 UTC」才算真降级；没配环境变量是正常路径。
    if (zone.source === 'utc') branches.push('timeZone:utc-fallback')

    // —— 元信息（运行时上下文） ——
    if (config.enabled && config.meta.enabled && servicePresent) {
      const provider = metaTextProvider(config, zone.timeZone)
      if (!hasValidText(provider)) {
        branches.push('meta:empty-text')
      } else {
        const registerContext = methodOf(systemPrompt, 'context')
        if (!registerContext) {
          branches.push('meta:no-context-method')
        } else {
          const installed = registerOnce(ctx, 'chat-enhance.meta', () =>
            registerContext.call(systemPrompt, {
              name: META_CONTEXT_NAME,
              order: config.meta.order,
              text: provider,
              // false ⇒ 原样保留，不去解 {{variable}}：这行的逗号和花括号都属于字面量。
              interpolate: false,
            }),
          )
          registered.meta = typeof installed === 'function' || installed !== undefined
          branches.push(`meta:${registered.meta ? 'registered' : 'install-failed'}`)
        }
      }
    } else if (servicePresent) {
      branches.push(`meta:${config.enabled ? 'off-by-config' : 'skipped'}`)
    }

    // —— 身份行（系统提示段） ——
    const identityText = buildIdentityText(config)
    if (config.enabled && identityText.length > 0 && servicePresent) {
      const registerSection = methodOf(systemPrompt, 'section')
      if (!registerSection) {
        branches.push('identity:no-section-method')
      } else {
        const installed = registerOnce(ctx, 'chat-enhance.identity', () =>
          registerSection.call(systemPrompt, {
            name: IDENTITY_SECTION_NAME,
            order: config.identity.order,
            text: identityText,
            interpolate: false,
          }),
        )
        registered.identity = typeof installed === 'function' || installed !== undefined
        branches.push(`identity:${registered.identity ? 'registered' : 'install-failed'}`)
      }
    } else {
      branches.push('identity:off')
    }

    // —— 人格档案（系统提示段，覆盖预设 persona） ——
    //
    // 关键机制（宿主 0.2.2-rc.5 已核）：
    //  · `systemPrompt.section()` 落在**调用 ctx 的作用域**上；`ScopedLayers.merge()` 的规则是
    //    「全局表先铺，再按作用域链由远到近覆盖同名项」，所以就近的层赢。
    //  · 预设的人格段挂在预设自己的隔离作用域里；宿主源码的报错文案也明说
    //    「per-agent override 请走 agent.ctx」。
    //  ⇒ 全局注册同名段**不会**覆盖预设人格，两段都会进装配（人格叠加）。
    //    只有挂在 `agent.ctx` 上、且**沿用预设的段名** `deployment:persona-prefix`，才是真覆盖。
    //
    // ★ 缺陷 B 的修复（2026-11-24）★
    //   原实现：apply 时用 resolveStyle(config) 算一次正文，存进闭包，所有 agent 共用。
    //   ⇒ 配置虽是 volatile 就地更新，但这个闭包不重算 ⇒「设置页改完保存」永远不换人格。
    //   现实现：闭包里只留 `rawConfig` 引用，**每次 agent/created 时现读现算**。
    //   `readActivePersona` 内部走 volatile 访问器的 get()，拿到的是那一刻的最新值。
    //   效果：设置页保存后，**新开的会话**用新人格；已在跑的会话保留旧段（与主人决策一致）。
    const initialPersona = readActivePersona(rawConfig)
    branches.push(`persona:${initialPersona.id || 'factory'}`)

    if (config.enabled) {
      const on = methodOf(ctx, 'on')
      if (!on) {
        branches.push('persona:no-on-method')
      } else {
        // 每个 agent 一份；agent 销毁时随 agent.ctx 释放，插件卸载时由这里的 disposer 兜底
        //（practices.md：注册在别的 ctx 上就有两个所有者，两边都要能收干净）。
        const agentDisposers = new Map()
        const installed = registerOnce(ctx, 'chat-enhance.persona', () => {
          const off = on.call(ctx, 'agent/created', ({ agent } = {}) => {
            try {
              const agentCtx = agent && agent.ctx
              if (agentCtx === undefined || agentCtx === null) return
              const agentPrompt = readService(agentCtx, 'systemPrompt')
              const sectionFn = methodOf(agentPrompt, 'section')
              if (!sectionFn) {
                diag({ stage: 'persona-agent', ok: false, reason: 'no-section-on-agent-ctx' })
                return
              }

              // ★ 现读现算：不缓存，每次新 agent 都按当前配置决定注不注、注什么。
              const persona = readActivePersona(rawConfig)
              if (persona.text.length === 0) {
                // 退回原厂：**不注册**，让 DSH 自己的部署人格段生效。
                // 注意这里不能注册一个空段——空段也会顶掉预设人格，导致「无人格」。
                diag({ stage: 'persona-agent', ok: true, persona: 'factory', note: persona.note })
                return
              }

              // ★ 插值闸门（2026-11-24 主人选定）：
              //   `interpolate: true` 让正文能用 {{model}}，但宿主的插值是严格模式——
              //   正文里出现任何未注册的 `{{x}}`，构造系统提示时直接抛
              //   `unknown prompt variable`，那个会话之后每轮请求都发不出去。
              //   这里在**注册那一刻**再判一次：脏配置（例如手工改了 profile）也要能跑，
              //   降级成 interpolate:false 让文字原样进提示词，而不是让会话死掉。
              const interpolation = decideInterpolation(persona.text)
              if (!interpolation.interpolate) {
                diag({ stage: 'persona-interpolation', ok: false, reason: interpolation.note })
              }

              const disposer = registerOnce(agentCtx, 'chat-enhance.persona.agent', () =>
                sectionFn.call(agentPrompt, {
                  // 与预设同名才顶得掉；换名字只会多一段人格。
                  name: PERSONA_PREFIX_SECTION_NAME,
                  order: 0,
                  text: persona.text,
                  // true：正文里的 {{model}} / {{provider}} 由宿主按当前模型插值。
                  // 非法 {{…}} 已被 decideInterpolation 挡在上面，退成 false。
                  interpolate: interpolation.interpolate,
                }),
              )
              if (agent.session !== undefined) agentDisposers.set(agent.session, disposer)
              diag({ stage: 'persona-agent', ok: true, persona: persona.id, interpolate: interpolation.interpolate })
            } catch (error) {
              // 同层重名会抛（例如预设与 agent.ctx 恰好同层）；这里必须吞掉，
              // 否则一个 agent 装不上人格会让整个 agent/created 链断掉。
              diag({ stage: 'persona-agent', ok: false, error: messageOf(error) })
            }
          })
          return () => {
            try {
              if (typeof off === 'function') off()
            } catch {
              /* ignore */
            }
            for (const disposer of agentDisposers.values()) {
              try {
                if (typeof disposer === 'function') disposer()
              } catch {
                /* ignore */
              }
            }
            agentDisposers.clear()
          }
        })
        branches.push(`persona:${installed !== undefined ? 'wired' : 'install-failed'}`)
      }
    } else {
      branches.push('persona:skipped')
    }

    diag({
      stage: 'apply',
      ok: registered.meta || registered.identity || initialPersona.text.length > 0,
      branches: branches.join(' | '),
      registered,
      persona: initialPersona.id || 'factory',
      personaNote: initialPersona.note,
      personaSize: initialPersona.text.length > 0 ? styleSize(initialPersona.text) : null,
      timeZone: zone.timeZone,
      metaLine: (() => {
        try {
          return buildMetaContextText({
            now: new Date(),
            timeZone: zone.timeZone,
            location: config.meta.location,
            platform: config.meta.platform,
            language: config.meta.language,
            includeTime: config.meta.includeTime,
            instruction: config.meta.instruction,
          }).line
        } catch {
          return ''
        }
      })(),
    })
  } catch (error) {
    // 纪律 ②：任何未预期异常都在这里终止，绝不冒泡到宿主。
    diag({
      stage: 'apply',
      ok: false,
      branches: branches.join(' | '),
      registered,
      error: messageOf(error),
      stack: String((error && error.stack) || '').split('\n').slice(0, 4).join(' / '),
    })
  }
}

/** 只给判据/测试用：不装载宿主也能验证默认值形状。 */
export const internals = Object.freeze({
  DEFAULTS,
  META_CONTEXT_NAME,
  IDENTITY_SECTION_NAME,
  PERSONA_PREFIX_SECTION_NAME,
  FISH_TEXT,
  BUILTIN_FISH_ID,
  normalizeConfig,
  buildMetaContextText,
  buildIdentityText,
  resolveTimeZone,
  readActivePersona,
  styleSize,
})
