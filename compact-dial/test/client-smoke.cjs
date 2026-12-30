// Offline smoke for the compaction-dial settings page (stubbed react/primitives/ctx).
// Verifies: inject keys, API grouping labels, selected count, summary option labels with API names.
const fs = require('node:fs')
const path = require('node:path')
const CLIENT = path.resolve(__dirname, '../lib/client.js')

let captured = null
const win = { __ModuleLoader__: { load(reg) { captured = reg } } }
new Function('window', fs.readFileSync(CLIENT, 'utf8'))(win)
if (!captured) throw new Error('client did not call __ModuleLoader__.load')
console.log('bundle id =', captured.id)

const jsx = (tag, props, key) => ({ tag, props: props || {}, key })
const jsxRuntime = { jsx, jsxs: jsx, Fragment: 'Fragment' }

// ---- fake form model mirroring the real SettingsFormModel surface used by client.js ----
const saved = {
  thresholdTokens: 400000,
  modelsText: JSON.stringify([{ provider: 'demo-c', model: 'chat-v1' }]),
  autoText: 'true',
  retainTailText: 'true',
  summaryRouteText: '',
}
let lastModel = null
let saveCalls = 0
let nativeStatus = false
class FakeFormModel {
  constructor(scope, fields) {
    this.fields = new Map(fields.map(f => [f.field, f]))
    this.values = { ...saved }
    lastModel = this
  }
  bind(projection) {
    this.proj = projection
    this.store = { _v: projection(), getSnapshot() { return this._v }, set(v) { this._v = v }, update(fn) { fn(this._v) } }
    return this.store
  }
  shell() { return { status: 'ready', writable: true, saving: false } }
  field(name) {
    const spec = this.fields.get(name)
    const value = this.values[name]
    return { text: spec && spec.format ? spec.format(value) : (value ?? ''), value, invalid: false, clearable: false }
  }
  actions() {
    return {
      edit: (field, text) => {
        const spec = this.fields.get(field)
        const parsed = spec && spec.parse ? spec.parse(text) : { kind: 'set', value: text }
        if (parsed === undefined) return false
        if (parsed.kind === 'clear') delete this.values[field]
        else this.values[field] = parsed.value
        this.store._v = this.proj()
        return true
      },
      resetField: (field) => { delete this.values[field]; this.store._v = this.proj() },
      save: async () => {
        saveCalls += 1
        for (const key of Object.keys(this.values)) saved[key] = this.values[key]
        if (this.values.modelsText === '[]') nativeStatus = true
        return true
      },
      discard: () => {},
    }
  }
  dispose() {}
}
const primitives = {
  SettingsFormModel: FakeFormModel,
  settingsTextField: field => ({ field }),
  SettingsForm: function SettingsForm(props) { return jsx('SettingsForm', props) },
  SettingsValueField: function SettingsValueField(props) { return jsx('SettingsValueField', props) },
}
const plugin = captured.factory((name) => {
  if (name === 'react/jsx-runtime') return jsxRuntime
  if (name === '@deepseek-ai/dsh-client-ui-primitives/client') return primitives
  throw new Error('unexpected require: ' + name)
})
console.log('exports:', Object.keys(plugin).join(','), '| inject:', JSON.stringify(plugin.inject))

const catalog = {
  ok: true,
  value: {
    groups: [
      { id: 'demo-a', name: 'Demo API A', models: [{ id: 'vision-v1', name: 'Vision One' }, { id: 'demo/chat-v1', name: 'Chat One (latest)' }] },
      { id: 'demo-b', name: 'Demo API B', models: [{ id: 'demo/chat-v1', name: 'Chat One' }] },
      { id: 'demo-c', name: 'Demo API C', models: [{ id: 'chat-v1', name: 'Chat One' }] },
    ],
  },
}
global.fetch = async () => ({
  ok: true,
  json: async () => nativeStatus
    ? { models: [], presets: [], errors: [], updatedAt: new Date().toISOString() }
    : {
        models: [{ provider: 'demo-c', model: 'chat-v1', status: 'ok', contextWindow: 1000000, thresholdTokens: 400000, effectiveTriggerTokens: 400000, thresholdRatio: 0.4000005 }],
        presets: ['standard', 'ptc'], errors: [], updatedAt: new Date().toISOString(),
      },
})

const dicts = {}
const slots = {}
const ctx = {
  effect(fn) { fn() },
  locale: {
    register(ns, d) { dicts[ns] = d },
    bind(ns) {
      return (key, params) => {
        const dict = dicts[ns] && dicts[ns].zh ? dicts[ns].zh : {}
        let out = dict[key] ?? key
        if (params) for (const [k, v] of Object.entries(params)) out = out.replace('{' + k + '}', String(v))
        return out
      }
    },
  },
  configForms: {
    get(ns) { return { namespace: ns } },
    whileServed(ns, fn) { fn() },
  },
  slots: { inject(name, fn) { fn() }, register(entry, Comp) { slots[entry.name] = { entry, Comp }; return () => {} } },
  remote: { models: { catalog: async () => catalog } },
}
plugin.apply(ctx)

;(async () => {
  await new Promise(r => setTimeout(r, 30))
  const section = slots['settings.section']
  if (!section) throw new Error('settings.section not registered')
  const face = section.entry.inject()
  const store = face.hooks.card
  const state2 = store.getSnapshot()
  console.log('selectedCount =', state2.selectedCount, '| groups =', state2.groups.map(g => `${g.name}(${g.id}) ${g.checkedCount}/${g.models.length}`).join(' ; '))
  const props = {
    view: undefined, ...face,
    t: ctx.locale.bind('settings.compactionSettings'),
    useCard: sel => sel(store.getSnapshot()),
  }
  const text = []
  const walk = (node) => {
    if (node === null || node === undefined) return
    if (typeof node === 'string' || typeof node === 'number') { text.push(String(node)); return }
    if (Array.isArray(node)) { node.forEach(walk); return }
    if (typeof node === 'object') {
      if (node.props && node.props.children !== undefined) walk(node.props.children)
      if (node.tag === 'option') text.push('[OPT ' + (node.props.value || '') + ']')
    }
  }
  const tree = section.Comp(props)
  walk(tree)
  const joined = text.join(' | ')
  const checks = {
    'API 显示名 Demo API A': joined.includes('Demo API A'),
    'API 显示名 Demo API B': joined.includes('Demo API B'),
    'Demo API C 卡片': joined.includes('Demo API C'),
    '已选计数 1/1': joined.includes('1/1'),
    '已选 1 个': joined.includes('已选 1 个'),
    'model id 作为小字出现': joined.includes('demo/chat-v1'),
    '恢复按钮出现': joined.includes('恢复 DSH 原生默认'),
    '恢复提示小字出现': joined.includes('停用插件前先点这里恢复'),
  }
  for (const [k, v] of Object.entries(checks)) console.log((v ? 'PASS ' : 'FAIL ') + k)
  const opts = state2.summaryOptions.map(o => o.label)
  console.log('summary options:')
  for (const o of opts) console.log('  - ' + o)
  const expect = [
    'Demo API A · Vision One (vision-v1)',
    'Demo API A · Chat One (latest) (demo/chat-v1)',
    'Demo API B · Chat One (demo/chat-v1)',
    'Demo API C · Chat One (chat-v1)',
  ]
  for (const e of expect) console.log((opts.includes(e) ? 'PASS ' : 'FAIL ') + 'option: ' + e)
  // toggle a model through the real injected action and confirm the form value + projection update
  face.toggleModel('demo-b', 'demo/chat-v1', true)
  const after = store.getSnapshot()
  const toggleOk = after.selectedCount === 2 && JSON.parse(lastModel.values.modelsText).some(m => m.provider === 'demo-b')
  console.log((toggleOk ? 'PASS ' : 'FAIL ') + 'toggle stores provider+model; selectedCount=' + after.selectedCount)
  await face.restoreDefaults()
  const finalState = store.getSnapshot()
  const restored = lastModel.values
  const restoreOk = saveCalls >= 1 && finalState.resetNotice === 'done'
    && restored.modelsText === '[]' && restored.autoText === 'true' && restored.retainTailText === 'false'
    && restored.summaryRouteText === '' && restored.thresholdTokens === 400000
  console.log((restoreOk ? 'PASS ' : 'FAIL ') + `restore defaults: saveCalls=${saveCalls}, notice=${finalState.resetNotice}, values=${JSON.stringify(restored)}`)
  face.toggleModel('demo-c', 'chat-v1', true)
  const noticeCleared = store.getSnapshot().resetNotice === null
  console.log((noticeCleared ? 'PASS ' : 'FAIL ') + 'restore notice disappears after editing again')
  const ok = Object.values(checks).every(Boolean) && expect.every(e => opts.includes(e)) && toggleOk && restoreOk && noticeCleared
  console.log(ok ? 'SMOKE OK' : 'SMOKE FAILED')
  process.exit(ok ? 0 : 1)
})().catch((e) => { console.error(e); process.exit(1) })
