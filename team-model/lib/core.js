/**
 * h-dsh-team-model · 核心（不 import 任何宿主包）
 *
 * 为什么拆出来：注入包装 / 配置解析 / 健康判据这三块要能被 `selftest.mjs` 直接 import 测
 * （工作区里没有 `@deepseek-ai/*` 的 node_modules），而 `Service`/`schemastery` 只有宿主里才有。
 * ⇒ `lib/index.js` = 薄壳（Config + Service 子类 + 转发 mount），本文件 = 真逻辑，两边导入同一份。
 */
import { AsyncLocalStorage } from 'node:async_hooks'
import { appendFileSync, closeSync, openSync, readSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
export const PROBE_FILE = '.team-model-probe.jsonl'
/** 幂等标记：同一份 spec 被本插件处理过就不再处理。 */
const APPLIED = Symbol('h-dsh-team-model.applied')
/** 健康行读取探针时最多回看的字节数（只看末尾几条 install，不整读）。 */
const PROBE_TAIL_BYTES = 16 * 1024

/** 队员名随异步链传播：spawnTeammate 写入、注入点（startActivation）读取，并发 spawn 天然隔离。 */
const teammateScope = new AsyncLocalStorage()

/** 本进程最近一次 install 证据：健康行只认它，绝不把上个进程留下的旧行当现状。 */
let lastInstall = null

/** 探针落点：部署态落 profile 根（与 plugins/ 同级，两个部署位置都推得出来）；开发副本落包目录。 */
function probePathOf(ctx, override) {
  if (typeof override === 'string' && override !== '') return override
  try {
    const profile = ctx.get?.('profileContext')
    if (profile !== null && profile !== undefined && typeof profile.dir === 'string' && profile.dir !== '') {
      return join(profile.dir, PROBE_FILE)
    }
  } catch { /* 没有 profileContext（测试替身 / 非 profile 宿主）：退化到包目录 */ }
  return join(HERE, '..', '..', PROBE_FILE)
}

/** 取证一行。任何失败都吞掉 —— 取证绝不能影响 spawn。 */
function makeProbe(path) {
  return (entry) => {
    try {
      appendFileSync(path, `${JSON.stringify({ t: new Date().toISOString(), ...entry })}\n`, 'utf8')
    } catch { /* 写不了就算了 */ }
  }
}

/** 读探针末尾若干条（只读 tail，不整读大文件）；读不到/解析失败一律返回空表。 */
export function readProbeTail(path) {
  try {
    const size = statSync(path).size
    if (size === 0) return []
    const start = Math.max(0, size - PROBE_TAIL_BYTES)
    const length = size - start
    const fd = openSync(path, 'r')
    try {
      const buffer = Buffer.alloc(length)
      readSync(fd, buffer, 0, length, start)
      return buffer.toString('utf8').split('\n')
        .filter((line) => line.trim() !== '')
        .map((line) => { try { return JSON.parse(line) } catch { return null } })
        .filter((entry) => entry !== null)
    } finally {
      closeSync(fd)
    }
  } catch {
    return []
  }
}

/** 由探针条目录出健康态：`ok` 绿 / `degraded` 黄 / `unknown` 灰。 */
export function healthFromEntries(entries) {
  let install = null
  for (let index = entries.length - 1; index >= 0; index -= 1) {
    if (entries[index].phase === 'install' || entries[index].phase === 'install-error') { install = entries[index]; break }
  }
  if (install === null) return { state: 'unknown', at: null, detail: '探针里没有本进程的安装记录' }
  if (install.phase === 'install-error') {
    return { state: 'degraded', at: install.t ?? null, detail: `安装抛错：${String(install.error ?? 'unknown')}` }
  }
  if (install.injectionInstalled === true) {
    return { state: 'ok', at: install.t ?? null, detail: '注入已装 · 下次 spawn 即生效' }
  }
  if (install.installed === true) {
    const missing = install.injectMethod === 'method-missing'
    return {
      state: 'degraded',
      at: install.t ?? null,
      detail: missing ? '已装但注入点失效（injectMethod missing）' : '已装但注入点没有包上',
    }
  }
  // 装了却一个方法都没包上：宿主方法名可能又变了 —— 这是「要人看」的黄，不是「没证据」的灰。
  return { state: 'degraded', at: install.t ?? null, detail: '没有包装上任何方法（宿主方法名可能又变了）' }
}

/** 本进程健康快照：优先内存里那条真值；本进程尚未安装时才回读探针尾部。 */
function healthSnapshot(probePath) {
  if (lastInstall !== null) return healthFromEntries([lastInstall])
  return healthFromEntries(readProbeTail(probePath))
}

/** glob → 正则：`*` 任意串、`?` 单字符、整串匹配、大小写不敏感。 */
export function globToRegExp(pattern) {
  const escaped = pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.')
  return new RegExp(`^${escaped}$`, 'i')
}

/** 非空字符串 → 去空格后的值；其余一律 undefined。 */
function text(value) {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined
}

/**
 * 解析一次注入：先按顺序找第一条命中的规则，再按 `profile` 取档案。
 * @returns `null`（不注入）/ `{ rule, missingProfile }`（命中了但档案不存在，只记证据）/
 *          `{ rule, agentOptions, agentPreset? }`（真注入）
 */
export function resolveInjection(values, teammateName) {
  if (values === null || values === undefined || values.enabled !== true) return null
  if (typeof teammateName !== 'string' || teammateName === '') return null
  const profiles = new Map()
  for (const profile of Array.isArray(values.profiles) ? values.profiles : []) {
    if (profile !== null && typeof profile === 'object' && text(profile.id) !== undefined) profiles.set(text(profile.id), profile)
  }
  for (const rule of Array.isArray(values.rules) ? values.rules : []) {
    if (rule === null || typeof rule !== 'object' || text(rule.match) === undefined) continue
    if (!globToRegExp(rule.match).test(teammateName)) continue
    const profile = profiles.get(text(rule.profile) ?? '')
    if (profile === undefined) return { rule, missingProfile: text(rule.profile) ?? null }
    const agentOptions = {}
    const provider = text(profile.provider)
    const model = text(profile.model)
    const reasoningEffort = text(profile.reasoningEffort)
    if (provider !== undefined) agentOptions.provider = provider
    if (model !== undefined) agentOptions.model = model
    if (reasoningEffort !== undefined) agentOptions.reasoningEffort = reasoningEffort
    const agentPreset = text(profile.preset)
    const inject = { rule, agentOptions: Object.keys(agentOptions).length > 0 ? agentOptions : null }
    if (agentPreset !== undefined) inject.agentPreset = agentPreset
    return inject
  }
  return null
}

/** 读当前配置值（每次 spawn 现读，volatile 原地更新才会被看见）。 */
function currentValues(config) {
  return {
    enabled: config.enabled.get(),
    debug: config.debug.get(),
    profiles: config.profiles.get(),
    rules: config.rules.get(),
  }
}

/**
 * 在一个对象（实例或原型）上换方法。
 * ⚠️ 判定「是否装上」必须用 `Object.getOwnPropertyDescriptor`：cordis 服务代理的 get trap
 * 返回的不是同引用函数，`obj[m] === wrapper` 会给假阴性。
 */
function patchMethod(target, method, wrapper) {
  const own = Object.getOwnPropertyDescriptor(target, method)
  const proto = Object.getPrototypeOf(target)
  const before = own ?? (proto === null ? undefined : Object.getOwnPropertyDescriptor(proto, method))
  if (before === undefined || typeof before.value !== 'function') {
    return { installed: false, restore: () => {} }
  }
  try {
    Object.defineProperty(target, method, {
      value: wrapper,
      writable: true,
      configurable: true,
      enumerable: before.enumerable,
    })
  } catch {
    return { installed: false, restore: () => {} }
  }
  const restore = () => {
    try {
      if (own === undefined) delete target[method]
      else Object.defineProperty(target, method, own)
    } catch { /* 还原失败时原方法仍在闭包里，不影响后续重装 */ }
  }
  return { installed: Object.getOwnPropertyDescriptor(target, method)?.value === wrapper, restore }
}

/** 实例与原型装同一个 wrapper：任一层失效另一层兜住，两层不会重复执行（实例自有属性优先）。 */
function patchBoth(instance, proto, method, wrapper) {
  const onInstance = patchMethod(instance, method, wrapper)
  const onProto = proto === null ? { installed: false, restore: () => {} } : patchMethod(proto, method, wrapper)
  return {
    anyInstalled: onInstance.installed || onProto.installed,
    onInstance: onInstance.installed,
    onProto: onProto.installed,
    // 还原顺序：先撤实例自有属性，再还原原型 —— 反过来会留下实例层的 wrapper。
    restore: () => {
      onInstance.restore()
      onProto.restore()
    },
  }
}

function install(scoped, config, probe) {
  const subagents = scoped.get('subagents')
  const agentTeams = scoped.get('agentTeams')
  const subProto = subagents === undefined ? null : Object.getPrototypeOf(subagents)
  const teamProto = agentTeams === undefined ? null : Object.getPrototypeOf(agentTeams)
  const restores = []
  const evidence = {
    phase: 'install',
    subagents: subagents === undefined ? 'missing' : 'ok',
    agentTeams: agentTeams === undefined ? 'missing' : 'ok',
  }

  // ── ① 队员名采集点（纯 ALS，无 I/O）────────────────────────────────
  if (agentTeams !== undefined && teamProto !== null) {
    const original = teamProto.spawnTeammate
    if (typeof original === 'function') {
      const wrapper = function spawnTeammateWithScope(...args) {
        const request = args[1]
        return teammateScope.run({ name: request?.name }, () => original.apply(this ?? agentTeams, args))
      }
      const result = patchBoth(agentTeams, teamProto, 'spawnTeammate', wrapper)
      evidence.spawnTeammate = { instance: result.onInstance, proto: result.onProto }
      if (result.anyInstalled) restores.push(result.restore)
    } else {
      evidence.spawnTeammate = 'method-missing'
    }
  } else if (agentTeams !== undefined) {
    evidence.spawnTeammate = 'method-missing'
  }

  // ── ② 注入点（模型分派 + 套装）─────────────────────────────────────
  // 宿主 0.2.1-rc.2 把公开注入点从 `startContinuable` 改名成 `startActivation`
  // （dsh-subagent/lib/index.js:3036；公开目录 typert.host.js:193；旧名只剩无人 import 的
  // lib/types/continuation.js:101 一处死代码）⇒ 只按旧名读会落 method-missing 且 installed 仍 true
  // （静默半身失效，2026-10-17 起）。这里「新名优先、旧名兜底」，同一份代码对 0.2.0-rc.1 也成立。
  let injectionInstalled = false
  const INJECT_METHODS = ['startActivation', 'startContinuable']
  const injectMethod = (subagents === undefined || subProto === null)
    ? undefined
    : INJECT_METHODS.find((method) => typeof subProto[method] === 'function' || typeof subagents[method] === 'function')
  if (injectMethod !== undefined) {
    const original = typeof subProto[injectMethod] === 'function' ? subProto[injectMethod] : subagents[injectMethod]
    const wrapper = function startWithModel(spec) {
      if (spec?.[APPLIED] === true) return original.call(this ?? subagents, spec)
      let nextSpec = spec
      try {
        // ★ 每次 spawn 现读 config refs：volatile 原地更新对它可见。
        const values = currentValues(config)
        const teammateName = teammateScope.getStore()?.name
        const hit = resolveInjection(values, teammateName)
        if (hit !== null && hit.agentOptions !== undefined && spec?.request !== undefined) {
          const request = { ...spec.request }
          // 调用方显式给的 agentOptions 优先，本插件只补空缺。
          request.agentOptions = { ...hit.agentOptions, ...(spec.request.agentOptions ?? {}) }
          if (hit.agentPreset !== undefined && spec.request.agentPreset === undefined) request.agentPreset = hit.agentPreset
          nextSpec = { ...spec, [APPLIED]: true, request }
        }
        if (values.debug === true) {
          probe({
            phase: 'spawn',
            teammateName: teammateName ?? null,
            rule: hit?.rule?.match ?? null,
            profile: hit?.rule?.profile ?? null,
            agentOptions: hit?.agentOptions ?? null,
            agentPreset: hit?.agentPreset ?? null,
            missingProfile: hit?.missingProfile ?? null,
            applied: nextSpec !== spec,
          })
        }
      } catch (error) {
        probe({ phase: 'error', error: String(error?.message ?? error) })
      }
      return original.call(this ?? subagents, nextSpec)
    }
    const result = patchBoth(subagents, subProto, injectMethod, wrapper)
    evidence[injectMethod] = { instance: result.onInstance, proto: result.onProto }
    if (result.anyInstalled) {
      restores.push(result.restore)
      injectionInstalled = true
    }
  } else if (subagents !== undefined) {
    // 两个候选名都不在：宿主又改名了。显式记下名字清单，别再让 installed 掩过去。
    evidence.injectMethod = 'method-missing'
    evidence.injectMethodTried = INJECT_METHODS
  }

  evidence.installed = restores.length > 0                     // 旧字段：任一路包装装上（含 spawnTeammate 那一路）
  evidence.injectionInstalled = injectionInstalled             // 判注入看这个，不看 installed
  lastInstall = evidence
  probe(evidence)

  return () => {
    for (const restore of restores) restore()
    lastInstall = { phase: 'disposed', t: new Date().toISOString(), injectionInstalled: false, installed: false }
    probe({ phase: 'disposed' })
  }
}

/**
 * 挂上本插件：装包装 + 登记健康快照输出。**只做这两件**，配置读写全在调用方（Service）持有。
 * 测试台直接调它，走的就是运行时那份代码。
 * @param ctx 宿主插件上下文（需要 get / inject / effect / on）
 * @param config 已解析的 Config（字段是带 `.get()` 的引用）
 * @param options `{ probePath }` 可覆盖探针落点（测试用）
 */
export function mount(ctx, config, options = {}) {
  const probePath = probePathOf(ctx, options.probePath)
  const probe = makeProbe(probePath)

  // 依赖就绪后才装包装：agentTeams 只在与实验性 Team profile 同时挂载时存在，
  // 用作用域闭包等它，而不是写死 inject —— 否则非 Team profile 下本插件永远不加载。
  ctx.inject(['subagents', 'agentTeams'], (scoped) => {
    let dispose = null
    try {
      dispose = install(scoped, config, probe)
    } catch (error) {
      const message = String(error?.message ?? error)
      probe({ phase: 'install-error', error: message })
      lastInstall = { phase: 'install-error', t: new Date().toISOString(), error: message }
      return undefined
    }
    // 交给 cordis 回收：卸载/热重载时自动还原原型，不留全局状态。
    return typeof ctx.effect === 'function' ? ctx.effect(() => dispose, 'h-dsh-team-model: patch') : dispose
  })

  // 健康行数据通道：页面每次加载时由 host 半身塞一行 global（同其它插件的 global 注入做法），
  // 浏览器半身读 globalThis.__local_team_model__，读不到就退灰态。
  if (typeof ctx.on === 'function') {
    ctx.effect(() => ctx.on('webserver/index-inject', (table) => {
      try {
        table.push({ kind: 'global', name: '__local_team_model__', value: healthSnapshot(probePath) })
      } catch { /* 健康行手滑绝不能影响页面 */ }
    }), 'h-dsh-team-model: health bootstrap')
  }
}
