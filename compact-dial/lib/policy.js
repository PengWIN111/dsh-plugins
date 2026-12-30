/**
 * Pure helpers for the minimal compaction settings plugin.
 * No Cordis or host imports, so node --test can exercise them directly.
 */

export const DEFAULT_HEADROOM_TOKENS = 32768
export const DEFAULT_TRIGGER_TOKENS = 400000
export const DEFAULT_RETAIN_RATIO = 0.16

/** Parse the selected model list stored as JSON text. */
export function parseModelsText(text) {
  if (typeof text !== 'string' || text.trim() === '') return { models: [], error: null }
  let raw
  try {
    raw = JSON.parse(text)
  } catch {
    return { models: [], error: '模型列表不是有效的 JSON' }
  }
  if (!Array.isArray(raw)) return { models: [], error: '模型列表必须是数组' }
  const models = []
  const seen = new Set()
  for (const item of raw) {
    if (item === null || typeof item !== 'object') return { models: [], error: '模型列表里有无效条目' }
    const provider = typeof item.provider === 'string' ? item.provider.trim() : ''
    const model = typeof item.model === 'string' ? item.model.trim() : ''
    if (provider === '' || model === '') return { models: [], error: '模型条目缺少 provider 或 model' }
    const key = `${provider}\u0000${model}`
    if (seen.has(key)) return { models: [], error: `模型重复：${provider}/${model}` }
    seen.add(key)
    models.push({ provider, model })
  }
  return { models, error: null }
}

/** Parse the optional summarization route stored as JSON text. */
export function parseRouteText(text) {
  if (typeof text !== 'string' || text.trim() === '') return { route: null, error: null }
  try {
    const raw = JSON.parse(text)
    if (raw === null || typeof raw !== 'object') return { route: null, error: '摘要模型不是有效对象' }
    const provider = typeof raw.provider === 'string' ? raw.provider.trim() : ''
    const model = typeof raw.model === 'string' ? raw.model.trim() : ''
    if (provider === '' || model === '') return { route: null, error: '摘要模型缺少 provider 或 model' }
    return { route: { provider, model }, error: null }
  } catch {
    return { route: null, error: '摘要模型不是有效的 JSON' }
  }
}

/** Find the compaction-basic row inside one preset definition's plugin list. */
export function compactionBasicRow(plugins) {
  if (!Array.isArray(plugins)) return undefined
  for (const group of plugins) {
    if (!group || group.id !== 'compaction' || !Array.isArray(group.config)) continue
    const basic = group.config.find(
      row => row && (row.name === '@deepseek-ai/dsh-compaction-basic' || row.id === 'compaction-basic'),
    )
    if (basic !== undefined) return { group, rows: group.config, basic }
  }
  return undefined
}

/** Whether a preset definition mounts compaction-basic at all. */
export function hasCompaction(definition) {
  return compactionBasicRow(definition?.plugins) !== undefined
}

/**
 * Convert a requested token threshold into the native thresholdRatio for one model.
 * Native trigger = floor(min(W * ratio, W - headroom)); the +0.5 nudge makes the
 * first term land on the exact requested token count.
 */
export function buildPolicyForModel(model, triggerTokens, contextWindow, options = {}) {
  const { provider, model: modelId } = model
  if (!Number.isInteger(contextWindow) || contextWindow <= 0) {
    return { error: '模型没有声明有效窗口' }
  }
  if (!Number.isInteger(triggerTokens) || triggerTokens <= 0) {
    return { error: '触发阈值必须是正整数' }
  }
  if (triggerTokens >= contextWindow) {
    return { error: `阈值必须小于模型窗口 ${contextWindow}` }
  }
  const capTokens = contextWindow - DEFAULT_HEADROOM_TOKENS
  if (capTokens <= 0) return { error: '模型窗口扣除 32768 余量后没有可用空间' }
  if (triggerTokens > capTokens) {
    return { error: `阈值 ${triggerTokens} 超过引擎上限 ${capTokens}（窗口 − 32768）` }
  }
  const thresholdRatio = (triggerTokens + 0.5) / contextWindow
  if (!(thresholdRatio > 0 && thresholdRatio <= 1)) return { error: '换算后的触发比例无效' }
  const retainTail = options.retainTail === true
  const summary = options.summary ?? null
  const policy = {
    provider,
    model: modelId,
    thresholdRatio,
    retainTail,
    ...(retainTail ? { retainRatio: DEFAULT_RETAIN_RATIO } : {}),
    summarizationProvider: summary?.provider ?? '',
    summarizationModel: summary?.model ?? '',
  }
  const effectiveTriggerTokens = Math.floor(Math.min(contextWindow * thresholdRatio, capTokens))
  return {
    policy,
    effectiveTriggerTokens,
    capTokens,
    thresholdRatio,
    error: null,
  }
}

/** Compare JSON-like values by stable key order. */
function sameJson(left, right) {
  return JSON.stringify(left) === JSON.stringify(right)
}

/** Whether the preset already carries exactly the desired auto flag and policies. */
export function matchesSettings(definition, { auto, policies }) {
  const found = compactionBasicRow(definition?.plugins)
  if (found === undefined) return true
  const config = found.basic.config ?? {}
  return config.auto === auto && sameJson(config.modelPolicies ?? [], policies)
}

/** Return a deep copy of the preset with auto and modelPolicies updated. */
export function withSettings(definition, { auto, policies }) {
  if (!hasCompaction(definition)) throw new Error('definition does not mount compaction-basic')
  const next = structuredClone(definition)
  const found = compactionBasicRow(next.plugins)
  const config = { ...(found.basic.config ?? {}), auto }
  if (policies.length > 0) config.modelPolicies = structuredClone(policies)
  else delete config.modelPolicies
  found.basic.config = config
  return next
}
