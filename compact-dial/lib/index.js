/**
 * h-dsh-compact-dial — host half.
 *
 * Owns five volatile settings and projects them onto every active preset that
 * mounts compaction-basic, through configEditor.edit(). A 1.5s reconcile loop
 * avoids editing presets from inside the settings HMR transaction.
 */
import z from '@deepseek-ai/schemastery'
import {
  buildPolicyForModel, compactionBasicRow, hasCompaction, matchesSettings, parseModelsText,
  parseRouteText, withSettings,
} from './policy.js'

const PRESET_PLUGIN = '@deepseek-ai/dsh-agent-preset'
const RECONCILE_MS = 1500
const STATUS_PATH = '/plugins/h-dsh-compact-dial/status'
const FIBER_STATE_ACTIVE = 2
const DEFAULT_THRESHOLD = 400000

export const name = 'h-dsh-compact-dial'

export const Config = z.object({
  /** JSON array of `{ provider, model }` selected by the user. */
  modelsText: z.string().default('[]').volatile(),
  /** Requested trigger threshold in tokens (native thresholdRatio is derived per model). */
  thresholdTokens: z.number().default(DEFAULT_THRESHOLD).volatile(),
  /** `'true'` / `'false'`: top-level native `auto` flag. */
  autoText: z.string().default('true').volatile(),
  /** `'true'` / `'false'`: keep the newest messages verbatim after the checkpoint. */
  retainTailText: z.string().default('true').volatile(),
  /** JSON `{ provider, model }` or empty: native summarization route override. */
  summaryRouteText: z.string().default('').volatile(),
})

function readConfig(config, key, fallback) {
  const value = config?.[key]
  try {
    if (typeof value?.get === 'function') return value.get()
    return value ?? fallback
  } catch {
    return fallback
  }
}

export function apply(ctx, config) {
  const state = {
    models: [],
    presets: [],
    errors: [],
    updatedAt: null,
    disposed: false,
  }

  // Read-only status route for the settings page (model windows and effective trigger).
  ctx.inject(['webServer'], (child) => {
    child.effect(() => child.webServer.register({
      kind: 'exact',
      path: STATUS_PATH,
      handler: (req, res) => {
        if (req.method !== 'GET' && req.method !== 'HEAD') {
          res.writeHead(405, { 'content-type': 'application/json; charset=utf-8' })
          res.end(JSON.stringify({ error: 'method not allowed' }))
          return
        }
        const body = JSON.stringify({ ...state, disposed: undefined })
        res.writeHead(200, {
          'content-type': 'application/json; charset=utf-8',
          'cache-control': 'no-store',
        })
        res.end(req.method === 'HEAD' ? undefined : body)
      },
    }), 'h-dsh-compact-dial: status route')
  })

  let busy = false
  const tick = async () => {
    if (busy || state.disposed) return
    busy = true
    try {
      await reconcile(ctx, config, state)
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      state.errors = [message]
      state.updatedAt = new Date().toISOString()
    } finally {
      busy = false
    }
  }

  ctx.effect(() => {
    const start = () => {
      const timer = setInterval(() => { void tick() }, RECONCILE_MS)
      timer.unref?.()
      const kick = setTimeout(() => { void tick() }, 500)
      kick.unref?.()
      return () => {
        state.disposed = true
        clearInterval(timer)
        clearTimeout(kick)
      }
    }
    const executing = ctx.get?.('hmr')?.executing
    if (executing !== undefined && typeof executing.exit === 'function') return executing.exit(start)
    return start()
  }, 'h-dsh-compact-dial: reconcile timer')
}

export async function reconcile(ctx, config, state) {
  const errors = []
  const editor = ctx.get('configEditor')
  const thresholdTokens = Number(readConfig(config, 'thresholdTokens', DEFAULT_THRESHOLD))
  const auto = readConfig(config, 'autoText', 'true') !== 'false'
  const retainTail = readConfig(config, 'retainTailText', 'true') !== 'false'
  const parsedModels = parseModelsText(readConfig(config, 'modelsText', '[]'))
  const parsedSummary = parseRouteText(readConfig(config, 'summaryRouteText', ''))
  if (parsedModels.error) errors.push(parsedModels.error)
  if (parsedSummary.error) errors.push(parsedSummary.error)
  if (!Number.isInteger(thresholdTokens) || thresholdTokens <= 0) errors.push('触发阈值必须是正整数')

  const models = []
  const desiredPolicies = []
  if (errors.length === 0 && parsedModels.models.length > 0) {
    const llm = ctx.get('llm')
    if (llm === undefined || typeof llm.resolveModelInfo !== 'function') {
      errors.push('llm 服务不可用，暂时无法解析模型窗口')
    } else {
      for (const model of parsedModels.models) {
        const label = `${model.provider}/${model.model}`
        try {
          const info = await llm.resolveModelInfo(model.provider, model.model)
          const window = info?.context?.contextWindow
          const built = buildPolicyForModel(model, thresholdTokens, window, {
            retainTail,
            summary: parsedSummary.route,
          })
          if (built.error) {
            errors.push(`${label}: ${built.error}`)
            models.push({ provider: model.provider, model: model.model, status: 'error', message: built.error })
            continue
          }
          desiredPolicies.push(built.policy)
          models.push({
            provider: model.provider,
            model: model.model,
            status: 'ok',
            contextWindow: window,
            thresholdTokens,
            effectiveTriggerTokens: built.effectiveTriggerTokens,
            thresholdRatio: built.thresholdRatio,
          })
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error)
          errors.push(`${label}: ${message}`)
          models.push({ provider: model.provider, model: model.model, status: 'error', message })
        }
      }
    }
  }

  state.models = models
  state.errors = errors
  state.updatedAt = new Date().toISOString()
  if (errors.length > 0 || editor === undefined) {
    state.presets = []
    return
  }

  const isActive = entry => entry.disabled !== true && entry.fiber !== undefined && entry.fiber.state === FIBER_STATE_ACTIVE
  const presetEntries = editor.entries().filter(entry => entry.options?.name === PRESET_PLUGIN
    && isActive(entry)
    && entry.options?.config !== undefined
    && hasCompaction(entry.options.config))
  state.presets = [...new Set(presetEntries.map(entry => String(entry.options.config.id ?? entry.options.id)))]

  for (const entry of presetEntries) {
    const definition = entry.options.config
    const found = compactionBasicRow(definition.plugins)
    const existingPolicies = Array.isArray(found?.basic?.config?.modelPolicies) ? found.basic.config.modelPolicies : []
    // Keep extra keys a user put on a matching policy (headroom, retries, ...).
    const policies = desiredPolicies.map((policy) => {
      const previous = existingPolicies.find(item => item && typeof item === 'object'
        && item.provider === policy.provider && item.model === policy.model)
      const merged = previous === undefined ? { ...policy } : { ...previous, ...policy }
      if (policy.retainRatio === undefined) delete merged.retainRatio
      delete merged.retainTokens
      return merged
    })
    if (matchesSettings(definition, { auto, policies })) continue
    try {
      await editor.edit(entry, current => withSettings(current ?? definition, { auto, policies }))
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      errors.push(`${entry.options.id}: ${message}`)
    }
  }
  state.errors = errors
  state.updatedAt = new Date().toISOString()
}
