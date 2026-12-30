import assert from 'node:assert/strict'
import {
  buildPolicyForModel, compactionBasicRow, hasCompaction, matchesSettings, parseModelsText,
  parseRouteText, withSettings,
} from '../lib/policy.js'

// 400K on the default 1,048,576-token DeepSeek route must land exactly on 400,000.
{
  const built = buildPolicyForModel(
    { provider: 'deepseek', model: 'V4.1-Flash' },
    400000,
    1048576,
    { retainTail: true, summary: { provider: 'deepseek', model: 'V4.1-Flash' } },
  )
  assert.equal(built.error, null)
  assert.equal(built.effectiveTriggerTokens, 400000)
  assert.equal(Math.floor(1048576 * built.thresholdRatio), 400000)
  assert.equal(built.policy.retainTail, true)
  assert.equal(built.policy.retainRatio, 0.16)
  assert.equal(built.policy.summarizationProvider, 'deepseek')
  assert.equal(built.policy.summarizationModel, 'V4.1-Flash')
}

// 1,000,000-token window also lands exactly on 400,000.
{
  const built = buildPolicyForModel({ provider: 'p', model: 'm' }, 400000, 1000000)
  assert.equal(built.error, null)
  assert.equal(built.effectiveTriggerTokens, 400000)
}

// Threshold above the engine cap W - 32768 is rejected, not silently clamped.
{
  const built = buildPolicyForModel({ provider: 'p', model: 'm' }, 100000, 128000)
  assert.match(built.error, /超过引擎上限/)
}

// Multi-model list parsing and duplicate rejection.
{
  const ok = parseModelsText(JSON.stringify([
    { provider: 'deepseek', model: 'V4.1-Flash' },
    { provider: 'deepseek', model: 'V4.1-Pro' },
  ]))
  assert.equal(ok.error, null)
  assert.equal(ok.models.length, 2)
  assert.match(parseModelsText('[{"provider":"a","model":"b"},{"provider":"a","model":"b"}]').error, /重复/)
  assert.match(parseModelsText('not-json').error, /JSON/)
  assert.equal(parseRouteText('').route, null)
  assert.equal(parseRouteText('{"provider":"p","model":"m"}').route.model, 'm')
}

// Preset rewrite keeps sibling compaction config and other plugins intact.
{
  const definition = {
    id: 'standard',
    plugins: [
      { id: 'other', name: 'x' },
      {
        id: 'compaction',
        group: true,
        config: [
          {
            id: 'compaction-basic',
            name: '@deepseek-ai/dsh-compaction-basic',
            config: { thresholdRatio: 0.9, headroomTokens: 32768, auto: true },
          },
          { id: 'command-compact', name: '@deepseek-ai/dsh-command-compact' },
        ],
      },
    ],
  }
  assert.equal(hasCompaction(definition), true)
  assert.equal(compactionBasicRow(definition.plugins).basic.id, 'compaction-basic')
  const policy = { provider: 'deepseek', model: 'V4.1-Flash', thresholdRatio: 0.4, retainTail: true, retainRatio: 0.16 }
  const next = withSettings(definition, { auto: false, policies: [policy] })
  const config = compactionBasicRow(next.plugins).basic.config
  assert.equal(config.auto, false)
  assert.deepEqual(config.modelPolicies, [policy])
  assert.equal(config.thresholdRatio, 0.9)
  assert.equal(config.headroomTokens, 32768)
  assert.equal(matchesSettings(next, { auto: false, policies: [policy] }), true)
  assert.equal(matchesSettings(definition, { auto: false, policies: [policy] }), false)
  // Original definition is not mutated.
  assert.equal(compactionBasicRow(definition.plugins).basic.config.auto, true)
}
console.log('policy tests: ok')
