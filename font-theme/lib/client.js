// h-dsh-font-theme —— client 半身（②-B 的**运行时**那一半）。
//
// v2（2026-09-22 起）：在 **设置 → 通用** 里加两行下拉（界面字体 / 代码字体），选完**立刻换、不用重启**。
//   · 槽位：`settings.general.item`（官方 list 槽，官方 AppearanceRow / FontSizeRow 就挂在这，
//     声明方是 client-ui-settings-general）——官方原话：「the additive seat for a single setting that
//     needs no page of its own」。注册选项只有 id / order，**行内 UI 与文案全由本插件自己画**。
//   · 持久化：localStorage（第三方插件写不了 Host settings 命名空间 ⇒ 白名单 settings-not-exposed）。
//   · 首帧不闪：host 半身已把「存过的选择」同步嵌进 head（见 lib/index.js 的 head 引导脚本），
//     本文件只负责**选择那一刻**的即时生效 + 页面加载后的幂等重贴。
//   · 改本文件**不必重启**：dsh-client-hmr 500ms 轮询 bundle → /plugins/events SSE → 浏览器原地换。
//
// 目录来自 host 半身注入的 globalThis.__h_dsh_font_theme__（单一来源在 lib/catalog.js）；
// 取不到时下拉退化为空列表、样式保持 host 的默认栈，绝不抛错。

window.__ModuleLoader__.load({
  id: 'h-dsh-font-theme',
  factory: (require) => {
    var module = { exports: {} }
    var exports = module.exports
    Object.defineProperty(exports, Symbol.toStringTag, { value: 'Module' })
    var react = require('react')

    var STORAGE_KEY = 'h-dsh-font-theme:choice'
    var STYLE_ID = 'h-dsh-font-theme-choice'
    var inject = ['slots']

    // ⚠ 2026-09-22 实测修（用户目检「设置栏里你新加的不会跟着改」）：
    //   设置面板里的官方行都是自带 font-family 的组件，我这几行是裸 div ⇒ 继承不到主题字体，
    //   落回浏览器默认（中文显宋体）；<select> 属表单控件，**默认就不继承字体**，更必须显式给。
    //   故本行所有 UI 文字统一绑 --dsw-font-family（= 本插件正在生效的那套界面字体），
    //   只有"字形预览"那一行按所选栈渲染（那正是它的用途）。
    var UI_FAMILY = 'var(--dsw-font-family, system-ui, sans-serif)'

    var ROW_STYLE = {
      display: 'flex', flexDirection: 'column', gap: '6px', fontFamily: UI_FAMILY,
      padding: '10px 0', borderBottom: '1px solid var(--dsw-alias-border-l2, rgba(127,127,127,.25))',
    }
    var LABEL_STYLE = { fontSize: '14px', fontWeight: 600, color: 'inherit', fontFamily: UI_FAMILY }
    var SELECT_STYLE = {
      width: '100%', maxWidth: '420px', fontSize: '13px', padding: '4px 6px', fontFamily: UI_FAMILY,
      color: 'inherit', background: 'var(--dsw-alias-bg-l1, transparent)',
      border: '1px solid var(--dsw-alias-border-l2, rgba(127,127,127,.35))', borderRadius: '6px',
    }
    var NOTE_STYLE = { fontSize: '13px', opacity: 0.7, color: 'inherit', fontFamily: UI_FAMILY }

    function catalog() {
      var cat = globalThis.__h_dsh_font_theme__
      if (cat && cat.ui && cat.code) return cat
      return { defaults: {}, ui: [], code: [] }
    }
    function defaultId(kind) {
      var cat = catalog()
      var d = cat.defaults || {}
      if (d[kind]) return d[kind]
      var list = cat[kind] || []
      return list.length > 0 ? list[0].id : ''
    }
    function findEntry(kind, id) {
      var list = catalog()[kind] || []
      for (var i = 0; i < list.length; i++) if (list[i].id === id) return list[i]
      return null
    }
    function stackOf(kind, id) {
      var hit = findEntry(kind, id)
      if (hit) return hit.stack
      var sys = findEntry(kind, 'system')
      return sys ? sys.stack : 'inherit'
    }
    function readChoice() {
      try {
        var raw = localStorage.getItem(STORAGE_KEY)
        var parsed = raw === null ? null : JSON.parse(raw)
        return parsed && typeof parsed === 'object' ? parsed : {}
      } catch (e) { return {} }
    }
    function writeChoice(choice) {
      try { localStorage.setItem(STORAGE_KEY, JSON.stringify(choice)) } catch (e) { /* 隐私模式：只在本次会话生效 */ }
    }
    /** 贴/更新那一份覆盖样式；返回写入的 CSS 文本（便于自检与日志）。 */
    function applyStyle(choice) {
      try {
        var c = choice || {}
        var ui = stackOf('ui', c.ui || defaultId('ui'))
        var code = stackOf('code', c.code || defaultId('code'))
        var text = ':root{--dsw-font-family:' + ui + ' !important;--ds-font-family-code:' + code + ' !important;}'
        var el = document.getElementById(STYLE_ID)
        if (el === null) {
          el = document.createElement('style')
          el.id = STYLE_ID
          el.setAttribute('data-plugin', 'h-dsh-font-theme')
          document.head.appendChild(el)
        }
        el.textContent = text
        return text
      } catch (e) { return '' }
    }

    /** 一行下拉：title + <select> + 说明 + 该字体本身的预览行。 */
    function makePickerRow(kind, title) {
      return function FontThemeRow() {
        var cat = catalog()
        var list = cat[kind] || []
        var initial = readChoice()[kind] || defaultId(kind)
        var pair = react.useState(initial)
        var value = pair[0]
        var setValue = pair[1]
        var current = findEntry(kind, value)
        function onChange(event) {
          var next = readChoice()
          next[kind] = event.target.value
          writeChoice(next)
          applyStyle(next)
          setValue(event.target.value)
        }
        var previewStyle = { marginTop: '2px', fontSize: '14px', lineHeight: '1.6', color: 'inherit' }
        previewStyle.fontFamily = stackOf(kind, value)
        return react.createElement('div', { style: ROW_STYLE }, [
          react.createElement('div', { key: 'label', style: LABEL_STYLE }, title),
          react.createElement('select', { key: 'select', value: value, onChange: onChange, style: SELECT_STYLE },
            list.map(function (entry) {
              return react.createElement('option', { key: entry.id, value: entry.id }, entry.label)
            })),
          react.createElement('div', { key: 'note', style: NOTE_STYLE },
            (current && current.note ? current.note + '。' : '') + ' 未安装的字体浏览器会自动回退到栈里的下一款。'),
          react.createElement('div', { key: 'preview', style: previewStyle },
            '中文字形预览：汉字排版不易疲劳 Aa Bb Cc 0123'),
        ])
      }
    }

    function apply(ctx) {
      var slots = ctx && (ctx.slots || (ctx.get ? ctx.get('slots') : undefined))
      if (slots === undefined || slots === null) return
      var register = function (id, order, kind, title) {
        slots.inject('settings.general.item', function () {
          return slots.register(
            { name: 'settings.general.item', id: id, order: order },
            makePickerRow(kind, title),
          )
        })
      }
      register('font-theme-ui', 60, 'ui', '界面字体（字体主题）')
      register('font-theme-code', 61, 'code', '代码字体（字体主题）')

      var sync = function () { applyStyle(readChoice()) }
      if (ctx.effect) {
        ctx.effect(function () {
          sync()
          return function () {
            try {
              var el = document.getElementById(STYLE_ID)
              if (el !== null) el.remove()
            } catch (e) { /* 卸载期清理失败无需上报 */ }
          }
        }, 'h-dsh-font-theme: apply saved choice')
      } else {
        sync()
      }
    }

    exports.apply = apply
    exports.inject = inject
    return module.exports
  },
})
