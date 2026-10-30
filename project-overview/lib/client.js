/**
 * h-dsh-project-overview · 客户端半边（侧栏入口 + 主面板）
 *
 * 结构照 h-dsh-git-status：
 *   window.__ModuleLoader__.load({ id, factory }) → require('react') → CSS 注入 → 组件
 *   → exports.apply / exports.inject → return module.exports
 * （plugin-smoke.mjs 硬要求：文件必须以 `window.__ModuleLoader__.load(` 开头这一段包裹。）
 *
 * 注册面（运行时已探明，别加字段）：
 *   sidebar.panellist：{ name, id:'project-overview', order:11, label:'项目一览' }   ← 自动化任务 order=10
 *   图标组件收 props { size, active }
 *   main（keyed slot）：{ name:'main', key:'project-overview' }                     ← key 必须等于侧栏 id
 *
 * 数据（本机 HTTP，字段名照 README.md §2）：
 *   GET  /api/project-overview/list
 *   GET  /api/project-overview/detail?path=…
 *   POST /api/project-overview/action
 *
 * ⚠ 文案镜像：lib/parse.js 的 quoteContinue / quoteReplan / quoteFallback / STATUSES 是唯一真源；
 *   client 打包面不能 require ESM（__ModuleLoader__ 的 require 只认 seed word 与已注册模块），
 *   所以这里留一份**逐字镜像**，改文案必须两边同步（下方 MIRROR 注释块标了出处）。
 *
 * 安全：详情只做白名单 Markdown 渲染（标题 / 列表 / 表格 / 行内代码 / 链接），
 *   一律文本节点，**绝不 dangerouslySetInnerHTML**；页内 HTML 与 `<id>` 这类占位符都按纯文本显示。
 */
window.__ModuleLoader__.load({
  id: 'h-dsh-project-overview',
  factory: (require) => {
    const module = { exports: {} }
    const exports = module.exports
    Object.defineProperty(exports, Symbol.toStringTag, { value: 'Module' })
    const react = require('react')
    const h = react.createElement

    // 迷你运行时兜底（真 React 都有；这里只防个别注入面缺 hook）
    const useState = react.useState
    const useEffect = react.useEffect
    const useRef = react.useRef || ((v) => ({ current: v }))

    // ───────────────────────────── 常量 ─────────────────────────────

    /** client 模块 id（= 包名）；侧栏/主面板的 id 是下面这个 PANEL_ID。 */
    const MODULE_ID = 'h-dsh-project-overview'
    const PANEL_ID = 'project-overview'
    const API = '/api/project-overview'
    const POLL_MS = 10000
    const LIST_TIMEOUT = 8000
    const DETAIL_TIMEOUT = 12000
    const ACTION_TIMEOUT = 15000

    // MIRROR ── lib/parse.js §1 / §6：STATUSES、排序权重（排序在 host；这里只用于下拉与统计顺序）
    const STATUSES = ['在做', '在等', '做完了', '弃用了']
    const STATUS_COLOR = {
      在做: 'var(--dsw-alias-state-business-primary, #4d6bfe)',
      在等: 'var(--dsw-alias-state-warn-primary, #c98a00)',
      做完了: 'var(--dsw-alias-state-success-primary, #12a150)',
      弃用了: 'var(--dsw-alias-label-caption, #8a92a6)',
    }
    const DIGEST_KEYS = ['overview', 'decisions', 'conclusions', 'pointers']

    // MIRROR ── lib/parse.js §3：工作行正则（撤销归档时要重新解析 oldLine）
    const WORK_RE =
      /^>\s*工作\s*[:：]\s*(在做|在等|做完了|弃用了)\s*[（(](.*?)[）)]\s*(?:·\s*复查\s*[:：]?\s*(\d{4}-\d{2}-\d{2}))?\s*(?:·\s*复核\s*[:：]?\s*(\d{4}-\d{2}-\d{2}))?\s*$/

    // MIRROR ── lib/parse.js §3 stripReasonPrefix
    function stripReasonPrefix(reason) {
      return String(reason == null ? '' : reason)
        .replace(/^(下一步|结论|理由)\s*[:：]\s*/, '')
        .replace(/^等\s*[:：]?\s*/, '')
        .trim()
    }

    // MIRROR ── lib/parse.js §6 引用文案（§5.3）
    function quoteContinue(relPath) {
      return '@' + relPath + ' 继续这个项目：从「现状 → 下一步」接着干；干完更新工作行与现状。'
    }
    function quoteReplan(relPath) {
      return '@' + relPath + ' 重新规划这个项目：**保留**「结论与废案」，只换下一步；干完更新工作行与现状。'
    }
    function quoteFallback(relPath, mode) {
      return '读 ' + relPath + ' 接手：' + (mode === 'replan' ? '重新规划' : '继续')
    }

    // ───────────────────────────── CSS ─────────────────────────────
    // 全部走官方 dsw 主题 token；**每个 var() 带浅色兜底**（取不到变量时不能变黑/变透明）。
    const css = [
      '.po-root { height: 100%; min-height: 0; display: flex; flex-direction: column; overflow: hidden;',
      '  color: var(--dsw-alias-label-primary, #0f1115); background: var(--dsw-alias-bg-base, #fff);',
      '  font-size: 14px; line-height: 1.6; font-family: var(--dsw-font-family, inherit); }',
      '.po-scroll { flex: 1 1 auto; min-height: 0; overflow: auto; scrollbar-gutter: stable;',
      '  --dsh-scrollbar-width: 9px; --dsh-scrollbar-thumb-border: 2px; }',
      '.po-inner { max-width: 1080px; margin: 0 auto; padding: 28px clamp(20px, 4vw, 44px) 56px; box-sizing: border-box; }',
      '.po-head { display: flex; align-items: flex-end; justify-content: space-between; gap: 16px; flex-wrap: wrap; margin-bottom: 18px; }',
      '.po-title { margin: 0; font-size: 20px; font-weight: 500; line-height: 28px; }',
      '.po-sub { margin: 4px 0 0; font-size: 12px; line-height: 18px; color: var(--dsw-alias-label-tertiary, #566173); }',
      '.po-head-actions { display: flex; align-items: center; gap: 8px; }',
      '.po-stamp { font-size: 11px; color: var(--dsw-alias-label-caption, #8a92a6); }',
      '.po-stats { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 10px; margin-bottom: 14px; }',
      '@media (max-width: 640px) { .po-stats { grid-template-columns: repeat(2, minmax(0, 1fr)); } }',
      '.po-stat { box-sizing: border-box; text-align: left; cursor: pointer; font: inherit; color: inherit;',
      '  border: .5px solid var(--dsw-alias-border-l2, rgba(0,0,0,.1)); background: var(--dsw-alias-bg-layer-1, #fff);',
      '  border-radius: var(--dsw-radius-lg, 14px); padding: 9px 12px; transition: background-color .12s, border-color .12s; }',
      '.po-stat:hover { background: var(--dsw-alias-interactive-bg-hover, rgba(38,49,72,.06)); }',
      '.po-stat.po-active { border-color: var(--dsw-alias-state-business-primary, #4d6bfe); }',
      '.po-stat-num { display: block; font-size: 22px; line-height: 28px; font-weight: 500; font-variant-numeric: tabular-nums; }',
      '.po-stat-label { display: flex; align-items: center; gap: 6px; font-size: 12px; color: var(--dsw-alias-label-tertiary, #566173); }',
      '.po-filters { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; margin-bottom: 10px; }',
      '.po-chip { cursor: pointer; border: .5px solid transparent; background: transparent; font: inherit;',
      '  color: var(--dsw-alias-label-tertiary, #566173); font-size: 12px; line-height: 20px; padding: 2px 10px; border-radius: 999px; }',
      '.po-chip:hover { background: var(--dsw-alias-interactive-bg-hover, rgba(38,49,72,.06)); }',
      '.po-chip.po-active { background: var(--dsw-alias-interactive-bg-hover, rgba(38,49,72,.06));',
      '  color: var(--dsw-alias-label-primary, #0f1115); border-color: var(--dsw-alias-border-l2, rgba(0,0,0,.1)); }',
      '.po-search { display: flex; align-items: center; gap: 6px; box-sizing: border-box; height: 34px; padding: 0 10px;',
      '  margin-bottom: 14px; border: .5px solid var(--dsw-alias-border-l3, rgba(0,0,0,.12));',
      '  border-radius: var(--dsw-radius-lg, 12px); color: var(--dsw-alias-label-tertiary, #566173); }',
      '.po-search:focus-within { border-color: var(--dsw-alias-state-business-primary, #4d6bfe); }',
      '.po-search input { flex: 1 1 auto; min-width: 0; height: 100%; border: 0; outline: none; background: transparent;',
      '  color: var(--dsw-alias-label-primary, #0f1115); font: inherit; font-size: 13px; padding: 0; }',
      '.po-search-clear { cursor: pointer; border: 0; background: transparent; font: inherit;',
      '  color: var(--dsw-alias-label-tertiary, #566173); font-size: 12px; padding: 0 2px; }',
      '.po-list { display: flex; flex-direction: column; gap: 8px; margin: 0; padding: 0; list-style: none; }',
      '.po-row { border: .5px solid var(--dsw-alias-border-l1, rgba(0,0,0,.06));',
      '  border-radius: var(--dsw-radius-lg, 14px); background: var(--dsw-alias-bg-layer-1, #fff); }',
      '.po-row.po-row-open { border-color: var(--dsw-alias-border-l2, rgba(0,0,0,.1)); }',
      '.po-row-main { display: flex; align-items: flex-start; gap: 10px; padding: 10px 12px; cursor: pointer; border-radius: var(--dsw-radius-lg, 14px); }',
      '.po-row-main:hover { background: var(--dsw-alias-interactive-bg-hover, rgba(38,49,72,.06)); }',
      '.po-row-main:focus-visible { outline: 2px solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary, #4d6bfe)); outline-offset: -2px; }',
      '.po-dot { flex: none; width: 8px; height: 8px; border-radius: 999px; margin-top: 7px;',
      '  background: var(--dsw-alias-label-caption, #8a92a6); }',
      '.po-row-body { flex: 1 1 auto; min-width: 0; }',
      '.po-row-title { display: flex; align-items: center; gap: 6px; flex-wrap: wrap;',
      '  font-size: 14px; font-weight: 500; line-height: 22px; overflow-wrap: anywhere; }',
      '.po-row-path { margin-top: 1px; font-size: 11px; color: var(--dsw-alias-label-caption, #8a92a6);',
      '  overflow-wrap: anywhere; font-family: var(--ds-font-family-code, ui-monospace, Consolas, monospace); }',
      '.po-row-next { flex: 0 0 30%; min-width: 0; font-size: 12px; line-height: 20px;',
      '  color: var(--dsw-alias-label-secondary, #414760); overflow-wrap: anywhere; }',
      '.po-row-side { flex: none; width: 132px; text-align: right; font-size: 11px; line-height: 18px;',
      '  color: var(--dsw-alias-label-tertiary, #566173); }',
      '@media (max-width: 760px) { .po-row-next, .po-row-side { display: none; } }',
      '.po-row-acts { flex: none; display: flex; align-items: center; gap: 4px; position: relative; }',
      '.po-btn { cursor: pointer; font: inherit; font-size: 12px; line-height: 20px; padding: 2px 10px; border-radius: 999px;',
      '  border: .5px solid var(--dsw-alias-border-l2, rgba(0,0,0,.1)); background: var(--dsw-alias-bg-layer-1, #fff);',
      '  color: var(--dsw-alias-label-primary, #0f1115); white-space: nowrap; }',
      '.po-btn:hover { background: var(--dsw-alias-interactive-bg-hover, rgba(38,49,72,.06)); }',
      '.po-btn[disabled] { opacity: .5; cursor: default; }',
      '.po-btn-primary { background: var(--dsw-alias-state-business-primary, #4d6bfe);',
      '  border-color: var(--dsw-alias-state-business-primary, #4d6bfe); color: #fff; }',
      '.po-btn-primary:hover { opacity: .92; background: var(--dsw-alias-state-business-primary, #4d6bfe); }',
      '.po-btn-danger { color: var(--dsw-alias-state-error-primary, #d92d20); border-color: rgba(217,45,32,.35); }',
      '.po-btn-danger:hover { background: rgba(217,45,32,.08); }',
      '.po-more { cursor: pointer; width: 24px; height: 24px; padding: 0; border-radius: 999px; border: 0;',
      '  background: transparent; color: var(--dsw-alias-label-tertiary, #566173); font: inherit; font-size: 14px; line-height: 24px; }',
      '.po-more:hover { background: var(--dsw-alias-interactive-bg-hover, rgba(38,49,72,.06)); }',
      '.po-menu { position: absolute; right: 0; top: calc(100% + 4px); z-index: 40; min-width: 172px;',
      '  box-sizing: border-box; padding: 4px; display: flex; flex-direction: column; gap: 1px;',
      '  border: .5px solid var(--dsw-alias-border-l1, rgba(0,0,0,.06)); border-radius: var(--dsw-radius-lg, 12px);',
      '  background: var(--dsw-specific-menu, #fff); backdrop-filter: var(--dsw-menu-backdrop-filter, blur(20px) saturate(140%));',
      '  box-shadow: var(--dsw-elevation-prominent, 0 0 1px 0 rgba(0,0,0,.2), 0 12px 32px 0 rgba(0,0,0,.12)); }',
      '.po-menu-item { cursor: pointer; text-align: left; font: inherit; font-size: 12px; line-height: 20px;',
      '  padding: 6px 10px; border: 0; border-radius: 8px; background: transparent; color: var(--dsw-alias-label-primary, #0f1115); }',
      '.po-menu-item:hover { background: var(--dsw-alias-interactive-bg-hover, rgba(38,49,72,.06)); }',
      '.po-menu-item.po-danger { color: var(--dsw-alias-state-error-primary, #d92d20); }',
      '.po-detail { border-top: .5px solid var(--dsw-alias-border-l1, rgba(0,0,0,.06)); padding: 12px 14px 14px;',
      '  border-radius: 0 0 var(--dsw-radius-lg, 14px) var(--dsw-radius-lg, 14px); }',
      '.po-detail-head { display: flex; align-items: baseline; gap: 8px; flex-wrap: wrap;',
      '  font-size: 12px; color: var(--dsw-alias-label-secondary, #414760); margin-bottom: 8px; }',
      '.po-detail-path { font-family: var(--ds-font-family-code, ui-monospace, Consolas, monospace); font-size: 11px;',
      '  color: var(--dsw-alias-label-caption, #8a92a6); overflow-wrap: anywhere; }',
      '.po-digest { margin-top: 12px; }',
      '.po-digest-label { margin: 0 0 6px; font-size: 12px; font-weight: 600; color: var(--dsw-alias-label-secondary, #414760); }',
      '.po-md { font-size: 13px; line-height: 1.7; color: var(--dsw-alias-label-primary, #0f1115); overflow-wrap: anywhere; }',
      '.po-md > *:first-child { margin-top: 0; }',
      '.po-md > *:last-child { margin-bottom: 0; }',
      '.po-md-h { margin: 10px 0 4px; font-weight: 600; color: var(--dsw-alias-label-primary, #0f1115); }',
      'h2.po-md-h { font-size: 15px; } h3.po-md-h { font-size: 14px; } h4.po-md-h { font-size: 13px; }',
      'h5.po-md-h, h6.po-md-h { font-size: 12px; }',
      '.po-md p { margin: 4px 0; }',
      '.po-ul { margin: 4px 0; padding-left: 18px; }',
      '.po-ul-sub { margin: 2px 0; padding-left: 16px; }',
      '.po-li { margin: 2px 0; }',
      '.po-quote { margin: 6px 0; padding: 4px 10px; border-left: 2px solid var(--dsw-alias-border-l3, rgba(0,0,0,.12));',
      '  color: var(--dsw-alias-label-secondary, #414760); }',
      '.po-table { width: 100%; border-collapse: collapse; margin: 6px 0; font-size: 12px; }',
      '.po-table th, .po-table td { border: .5px solid var(--dsw-alias-border-l2, rgba(0,0,0,.1));',
      '  padding: 4px 8px; text-align: left; vertical-align: top; overflow-wrap: anywhere; }',
      '.po-table th { background: var(--dsw-alias-bg-layer-2, #f7f8fa); font-weight: 600; }',
      '.po-code { font-family: var(--ds-font-family-code, ui-monospace, Consolas, monospace); font-size: 12px;',
      '  padding: 1px 4px; border-radius: 5px; background: var(--dsw-alias-bg-layer-2, rgba(38,49,72,.06)); }',
      '.po-pre { overflow: auto; margin: 6px 0; padding: 8px 10px; border-radius: 8px;',
      '  background: var(--dsw-alias-bg-layer-2, rgba(38,49,72,.06)); font-size: 12px; line-height: 1.5; }',
      '.po-pre code { font-family: var(--ds-font-family-code, ui-monospace, Consolas, monospace); }',
      '.po-link { color: var(--dsw-alias-state-business-primary, #4d6bfe); text-decoration: underline; text-underline-offset: 2px; }',
      '.po-hr { border: 0; border-top: .5px solid var(--dsw-alias-border-l2, rgba(0,0,0,.1)); margin: 10px 0; }',
      '.po-empty { text-align: center; color: var(--dsw-alias-label-tertiary, #566173); padding: 48px 20px; font-size: 14px; }',
      '.po-empty p { margin: 0; }',
      '.po-skel { border-radius: 10px; background: linear-gradient(90deg, var(--dsw-alias-bg-layer-2, #f2f3f5) 25%,',
      '  var(--dsw-alias-bg-layer-1, #fafbfc) 37%, var(--dsw-alias-bg-layer-2, #f2f3f5) 63%);',
      '  background-size: 400% 100%; animation: po-shimmer 1.3s ease infinite; }',
      '@keyframes po-shimmer { 0% { background-position: 100% 50%; } 100% { background-position: 0 50%; } }',
      '.po-skel-row { height: 52px; margin-bottom: 8px; }',
      '.po-banner { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; margin-bottom: 12px;',
      '  padding: 8px 12px; border-radius: 10px; font-size: 12px; line-height: 20px; }',
      '.po-banner-err, .po-banner-conflict { background: var(--dsw-alias-state-warn-tertiary, rgba(201,138,0,.12));',
      '  color: var(--dsw-alias-state-warn-label, #b45309); }',
      '.po-toast { position: fixed; left: 50%; transform: translateX(-50%); bottom: 24px; z-index: 80;',
      '  display: flex; align-items: center; gap: 10px; max-width: min(560px, calc(100vw - 32px)); box-sizing: border-box;',
      '  padding: 9px 14px; border-radius: 12px; background: var(--dsw-specific-menu, #fff);',
      '  border: .5px solid var(--dsw-alias-border-l1, rgba(0,0,0,.08));',
      '  box-shadow: var(--dsw-elevation-prominent, 0 12px 32px rgba(0,0,0,.12));',
      '  font-size: 12px; color: var(--dsw-alias-label-primary, #0f1115); }',
      '.po-toast.po-toast-err { color: var(--dsw-alias-state-error-primary, #d92d20); }',
      '.po-toast-btn { cursor: pointer; border: 0; background: transparent; font: inherit; font-size: 12px;',
      '  color: var(--dsw-alias-state-business-primary, #4d6bfe); padding: 0 2px; white-space: nowrap; }',
      '.po-overlay { position: fixed; inset: 0; z-index: 90; display: grid; place-items: center; padding: 16px;',
      '  background: rgba(15,17,21,.32); }',
      '.po-modal { width: min(460px, 100%); max-height: calc(100vh - 48px); overflow: auto; box-sizing: border-box;',
      '  padding: 16px 18px; border-radius: var(--dsw-radius-lg, 16px); background: var(--dsw-alias-bg-layer-1, #fff);',
      '  box-shadow: var(--dsw-shadow-lv3, 0 12px 32px rgba(0,0,0,.18)); color: var(--dsw-alias-label-primary, #0f1115); }',
      '.po-modal-title { margin: 0; font-size: 15px; font-weight: 600; line-height: 22px; }',
      '.po-modal-body { margin-top: 10px; display: flex; flex-direction: column; gap: 10px; font-size: 13px; }',
      '.po-modal-actions { margin-top: 16px; display: flex; justify-content: flex-end; gap: 8px; flex-wrap: wrap; }',
      '.po-field { display: flex; flex-direction: column; gap: 4px; }',
      '.po-field-label { font-size: 12px; color: var(--dsw-alias-label-secondary, #414760); }',
      '.po-input, .po-select { height: 32px; box-sizing: border-box; border: .5px solid var(--dsw-alias-border-l3, rgba(0,0,0,.12));',
      '  border-radius: 8px; background: var(--dsw-alias-bg-base, #fff); color: var(--dsw-alias-label-primary, #0f1115);',
      '  font: inherit; font-size: 13px; padding: 0 8px; outline: none; }',
      '.po-input:focus, .po-select:focus { border-color: var(--dsw-alias-state-business-primary, #4d6bfe); }',
      '.po-hint { font-size: 11px; line-height: 18px; color: var(--dsw-alias-label-tertiary, #566173); }',
      '.po-warn { color: var(--dsw-alias-state-warn-label, #b45309); }',
      '.po-danger-text { font-size: 12px; line-height: 20px; color: var(--dsw-alias-state-error-primary, #d92d20); }',
      '.po-kv { display: flex; flex-direction: column; gap: 4px; padding: 8px 10px; border-radius: 10px;',
      '  background: var(--dsw-alias-bg-layer-2, rgba(38,49,72,.04)); font-size: 12px; line-height: 20px; }',
      '.po-kv code { font-family: var(--ds-font-family-code, ui-monospace, Consolas, monospace); overflow-wrap: anywhere; }',
      '.po-copy-ta { width: 100%; box-sizing: border-box; min-height: 96px; resize: vertical;',
      '  font-family: var(--ds-font-family-code, ui-monospace, Consolas, monospace); font-size: 12px; line-height: 1.6;',
      '  padding: 8px; border-radius: 8px; border: .5px solid var(--dsw-alias-border-l3, rgba(0,0,0,.12));',
      '  background: var(--dsw-alias-bg-base, #fff); color: var(--dsw-alias-label-primary, #0f1115); }',
      '.po-check { display: flex; align-items: flex-start; gap: 6px; font-size: 12px; line-height: 20px;',
      '  color: var(--dsw-alias-label-secondary, #414760); }',
      '.po-tag { display: inline-flex; align-items: center; padding: 0 6px; border-radius: 999px; font-size: 10px;',
      '  line-height: 16px; background: var(--dsw-alias-bg-layer-2, rgba(38,49,72,.06));',
      '  color: var(--dsw-alias-label-tertiary, #566173); }',
      '.po-tag-warn { background: var(--dsw-alias-state-warn-tertiary, rgba(201,138,0,.14));',
      '  color: var(--dsw-alias-state-warn-label, #b45309); }',
    ].join('\n')

    if (typeof document !== 'undefined' && document.querySelector('style[data-plugin-css="' + MODULE_ID + '"]') === null) {
      const tag = document.createElement('style')
      tag.dataset.plugin = MODULE_ID
      tag.dataset.pluginCss = MODULE_ID
      tag.textContent = css
      document.head.appendChild(tag)
    }

    // ───────────────────────── 共享状态（多挂载点复用，避免每次切面板重拉） ─────────────────────────
    const state = {
      list: null,
      listError: '',
      listBusy: false,
      listInflight: null,
      lastAt: 0,
      details: new Map(), // path → { data, error, busy }
      listeners: new Set(),
    }
    function notify() {
      for (const fn of state.listeners) {
        try {
          fn()
        } catch (e) {
          /* 单个订阅者异常不能拖垮其它 */
        }
      }
    }

    // ───────────────────────────── HTTP ─────────────────────────────

    async function fetchJson(url, opts) {
      const options = opts || {}
      const timeout = typeof options.timeout === 'number' ? options.timeout : LIST_TIMEOUT
      let ctl = null
      let timer = null
      try {
        if (typeof AbortController === 'function') {
          ctl = new AbortController()
          timer = setTimeout(() => {
            try {
              ctl.abort()
            } catch (e) {
              /* ignore */
            }
          }, timeout)
        }
      } catch (e) {
        ctl = null
      }
      const init = { method: options.method || 'GET', headers: {} }
      if (ctl) init.signal = ctl.signal
      if (options.body !== undefined && options.body !== null) {
        init.headers['content-type'] = 'application/json'
        init.body = JSON.stringify(options.body)
      }
      try {
        const r = await fetch(url, init)
        let data = null
        try {
          data = await r.json()
        } catch (e) {
          data = null
        }
        return { ok: r.ok, status: r.status, data }
      } catch (err) {
        if (err && err.name === 'AbortError') throw new Error('请求超时（>' + timeout + 'ms）')
        throw err
      } finally {
        if (timer) clearTimeout(timer)
      }
    }

    function loadList(force) {
      if (state.listInflight) return state.listInflight
      const now = Date.now()
      if (!force && state.list && now - state.lastAt < 1000) return Promise.resolve(state.list)
      state.listBusy = true
      notify()
      const p = (async () => {
        try {
          const r = await fetchJson(API + '/list?t=' + Date.now(), { timeout: LIST_TIMEOUT })
          if (!r.ok) throw new Error('HTTP ' + r.status + (r.data && r.data.error ? '：' + r.data.error : ''))
          if (!r.data || !Array.isArray(r.data.pages)) throw new Error('响应格式不对：缺少 pages')
          state.list = r.data
          state.listError = ''
          state.lastAt = Date.now()
        } catch (e) {
          state.listError = String((e && e.message) || e)
        } finally {
          state.listBusy = false
          state.listInflight = null
          notify()
        }
        return state.list
      })()
      state.listInflight = p
      return p
    }

    async function loadDetail(path, force) {
      const cur = state.details.get(path)
      if (cur && cur.busy) return cur.data
      if (!force && cur && cur.data && !cur.error) return cur.data
      const rec = { data: (cur && cur.data) || null, error: '', busy: true }
      state.details.set(path, rec)
      notify()
      try {
        const r = await fetchJson(API + '/detail?path=' + encodeURIComponent(path), { timeout: DETAIL_TIMEOUT })
        if (!r.ok) throw new Error('HTTP ' + r.status + (r.data && r.data.error ? '：' + r.data.error : ''))
        if (!r.data || typeof r.data !== 'object') throw new Error('响应格式不对：detail 为空')
        rec.data = r.data
        rec.error = ''
      } catch (e) {
        rec.error = String((e && e.message) || e)
      }
      rec.busy = false
      notify()
      return rec.data
    }

    /** 动作令牌：detail.sha（页内容 sha256 前 16 位）。没有就先拉一次 detail。 */
    async function tokenFor(path, force) {
      if (!force) {
        const rec = state.details.get(path)
        if (rec && rec.data && rec.data.sha) return rec.data.sha
      }
      const d = await loadDetail(path, true)
      return d && d.sha ? d.sha : null
    }

    async function postAction(path, payload) {
      const token = (payload && payload.expectedUpdated) || (await tokenFor(path, false))
      if (!token) return { ok: false, status: 0, data: { error: '拿不到页令牌（detail 未加载）' } }
      const body = Object.assign({}, payload, { path: path, expectedUpdated: token })
      try {
        return await fetchJson(API + '/action', { method: 'POST', body: body, timeout: ACTION_TIMEOUT })
      } catch (e) {
        return { ok: false, status: 0, data: { error: String((e && e.message) || e) } }
      }
    }

    function describeError(res) {
      const d = (res && res.data) || {}
      const msg = d.error ? String(d.error) : 'HTTP ' + (res ? res.status : 0)
      if (res && res.status === 400) return '参数不对：' + msg
      if (res && res.status === 403) return '越界：' + msg
      if (res && res.status === 404) return '页不存在：' + msg
      if (res && res.status === 500) return '服务端错误：' + msg
      return msg
    }

    // ───────────────────────── 小工具（时间 / 文案） ─────────────────────────

    function pad2(n) {
      return String(n).padStart(2, '0')
    }
    function fmtDate(ts) {
      if (!ts) return ''
      const d = new Date(ts)
      if (isNaN(d.getTime())) return ''
      return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate())
    }
    function fmtClock(ts) {
      const d = new Date(ts)
      if (isNaN(d.getTime())) return ''
      return pad2(d.getHours()) + ':' + pad2(d.getMinutes()) + ':' + pad2(d.getSeconds())
    }
    function fmtRel(ts) {
      if (!ts || typeof ts !== 'number') return ''
      const diff = Date.now() - ts
      if (diff < 0) return fmtDate(ts)
      const min = Math.floor(diff / 60000)
      if (min < 1) return '刚刚'
      if (min < 60) return min + ' 分钟前'
      const hr = Math.floor(min / 60)
      if (hr < 24) return hr + ' 小时前'
      const day = Math.floor(hr / 24)
      if (day < 30) return day + ' 天前'
      return fmtDate(ts)
    }
    function fmtBytes(n) {
      const v = Number(n)
      if (!Number.isFinite(v) || v <= 0) return ''
      if (v < 1024) return v + ' B'
      if (v < 1024 * 1024) return Math.round(v / 1024) + ' KB'
      return (v / 1024 / 1024).toFixed(1) + ' MB'
    }
    function nextLabel(status) {
      if (status === '在等') return '等：'
      if (status === '做完了') return '结论：'
      if (status === '弃用了') return '理由：'
      return '下一步：'
    }
    function countOf(pages, given) {
      const c = { 在做: 0, 在等: 0, 做完了: 0, 弃用了: 0, 卡住: 0, 超期: 0, total: pages.length }
      if (given && typeof given === 'object') {
        for (const k of Object.keys(c)) if (typeof given[k] === 'number') c[k] = given[k]
        if (typeof given.total !== 'number') c.total = pages.length
        return c
      }
      for (const p of pages) {
        if (p && Object.prototype.hasOwnProperty.call(c, p.status)) c[p.status] += 1
        if (p && p.stuck) c.卡住 += 1
        if (p && p.overdue) c.超期 += 1
      }
      return c
    }
    function parseWorkLine(line) {
      if (typeof line !== 'string') return null
      const m = WORK_RE.exec(line.trim())
      if (!m) return null
      return { status: m[1], reason: (m[2] || '').trim(), review: m[3] || null, reviewed: m[4] || null }
    }

    // ───────────────────────── 剪贴板（含降级） ─────────────────────────

    async function copyText(text) {
      const t = String(text == null ? '' : text)
      try {
        if (typeof navigator !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
          await navigator.clipboard.writeText(t)
          return { ok: true }
        }
      } catch (e) {
        /* 落入老式复制 */
      }
      try {
        const ta = document.createElement('textarea')
        ta.value = t
        ta.style.position = 'fixed'
        ta.style.top = '-1000px'
        ta.style.opacity = '0'
        document.body.appendChild(ta)
        ta.select()
        const ok = document.execCommand && document.execCommand('copy')
        document.body.removeChild(ta)
        return { ok: !!ok }
      } catch (e) {
        return { ok: false, error: String((e && e.message) || e) }
      }
    }

    // ───────────────────────── 白名单 Markdown 渲染 ─────────────────────────
    // 只认：标题 / 列表 / 表格 / 行内代码 / 链接（http/https）/ 围栏代码 / 引用 / 粗体。
    // 其它一律按文本节点输出 —— 永远不会执行页内 HTML，`<id>` 也就是字面量文本。

    function safeHref(u) {
      const s = String(u == null ? '' : u).trim()
      if (/^https?:\/\//i.test(s)) return s
      if (/^#/.test(s)) return s
      return null // 相对路径 / javascript: / data: 等：不生成可点链接
    }

    function renderInline(text, keyp) {
      const src = String(text == null ? '' : text)
      const out = []
      let i = 0
      let n = 0
      let buf = ''
      const flush = () => {
        if (buf) {
          out.push(buf)
          buf = ''
        }
      }
      while (i < src.length) {
        const c = src[i]
        if (c === '`') {
          const j = src.indexOf('`', i + 1)
          if (j > i) {
            flush()
            out.push(h('code', { key: keyp + 'c' + n++, className: 'po-code' }, src.slice(i + 1, j)))
            i = j + 1
            continue
          }
        }
        if (c === '[') {
          const m = /^\[([^\]\n]*)\]\(([^()\s]+)\)/.exec(src.slice(i))
          if (m) {
            flush()
            const href = safeHref(m[2])
            if (href) {
              out.push(
                h(
                  'a',
                  {
                    key: keyp + 'a' + n++,
                    className: 'po-link',
                    href: href,
                    target: '_blank',
                    rel: 'noreferrer noopener',
                    onClick: (e) => e.stopPropagation(),
                  },
                  m[1] || m[2],
                ),
              )
            } else {
              out.push(m[0])
            }
            i += m[0].length
            continue
          }
        }
        if (c === '*' && src[i + 1] === '*') {
          const j = src.indexOf('**', i + 2)
          if (j > i + 1) {
            flush()
            out.push(h('strong', { key: keyp + 'b' + n++ }, src.slice(i + 2, j)))
            i = j + 2
            continue
          }
        }
        buf += c
        i += 1
      }
      flush()
      return out
    }

    function isBlockStart(line) {
      if (/^\s*(#{1,6})\s+/.test(line)) return true
      if (/^\s*(```|~~~)/.test(line)) return true
      if (/^\s*\|/.test(line)) return true
      if (/^\s*>\s?/.test(line)) return true
      if (/^\s*([-*+])\s+/.test(line)) return true
      if (/^\s*\d+[.)]\s+/.test(line)) return true
      if (/^\s*([-*_])\1{2,}\s*$/.test(line)) return true
      return false
    }

    function tableAt(lines, i) {
      const head = lines[i]
      if (!/^\s*\|/.test(head)) return null
      if (i + 1 >= lines.length) return null
      const sep = lines[i + 1]
      if (!/^\s*\|?[\s:|-]+\|?\s*$/.test(sep) || !/-/.test(sep)) return null
      const split = (s) =>
        s
          .trim()
          .replace(/^\|/, '')
          .replace(/\|$/, '')
          .split('|')
          .map((c) => c.trim())
      const aligns = split(sep).map((c) => (c.startsWith(':') && c.endsWith(':') ? 'center' : c.endsWith(':') ? 'right' : 'left'))
      let j = i + 2
      const rows = []
      while (j < lines.length && /^\s*\|/.test(lines[j])) {
        rows.push(split(lines[j]))
        j += 1
      }
      return { header: split(head), aligns: aligns, rows: rows, end: j }
    }

    function renderTable(tb, kp) {
      const ths = tb.header.map((c, i) =>
        h('th', { key: kp + 'h' + i, style: { textAlign: tb.aligns[i] || 'left' } }, renderInline(c, kp + 'hc' + i)),
      )
      const trs = tb.rows.map((cells, r) =>
        h(
          'tr',
          { key: kp + 'r' + r },
          cells.map((c, i) =>
            h('td', { key: kp + 'r' + r + 'c' + i, style: { textAlign: tb.aligns[i] || 'left' } }, renderInline(c, kp + 'rc' + r + i)),
          ),
        ),
      )
      return h('table', { key: kp, className: 'po-table' }, [
        h('thead', { key: 'th' }, h('tr', { key: 'hr' }, ths)),
        h('tbody', { key: 'tb' }, trs),
      ])
    }

    function collectList(lines, i) {
      const items = []
      let j = i
      while (j < lines.length) {
        const m = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/.exec(lines[j])
        if (m) {
          const indent = m[1].replace(/\t/g, '  ').length
          items.push({ level: indent >= 4 ? 2 : indent >= 2 ? 1 : 0, text: m[3] })
          j += 1
          continue
        }
        if (lines[j].trim() && items.length && !isBlockStart(lines[j])) {
          items[items.length - 1].text += ' ' + lines[j].trim()
          j += 1
          continue
        }
        break
      }
      const min = items.reduce((a, it) => Math.min(a, it.level), 9)
      for (const it of items) it.level -= min
      return { items: items, end: j }
    }

    function renderList(items, kp) {
      let idx = 0
      let seq = 0
      const build = (level) => {
        const out = []
        while (idx < items.length && items[idx].level >= level) {
          const it = items[idx]
          if (it.level > level) {
            idx += 1
            continue
          }
          idx += 1
          const kidneys = renderInline(it.text, kp + 'i' + seq)
          if (idx < items.length && items[idx].level > level) {
            kidneys.push(h('ul', { key: kp + 's' + seq, className: 'po-ul po-ul-sub' }, build(level + 1)))
          }
          seq += 1
          out.push(h('li', { key: kp + 'l' + seq, className: 'po-li' }, kidneys))
        }
        return out
      }
      return h('ul', { className: 'po-ul' }, build(0))
    }

    function renderMarkdown(body, prefix) {
      const lines = String(body == null ? '' : body).split('\n')
      const out = []
      let i = 0
      let n = 0
      while (i < lines.length) {
        const line = lines[i]
        if (!line.trim()) {
          i += 1
          continue
        }
        const fence = /^\s*(```|~~~)/.exec(line)
        if (fence) {
          const mark = fence[1]
          const buf = []
          i += 1
          while (i < lines.length && !new RegExp('^\\s*' + mark).test(lines[i])) {
            buf.push(lines[i])
            i += 1
          }
          if (i < lines.length) i += 1
          out.push(h('pre', { key: prefix + '-f' + n++, className: 'po-pre' }, h('code', { key: 'c' }, buf.join('\n'))))
          continue
        }
        const hm = /^(#{1,6})\s+(.*)$/.exec(line)
        if (hm) {
          const lv = Math.min(hm[1].length + 1, 6)
          out.push(h('h' + lv, { key: prefix + '-h' + n++, className: 'po-md-h' }, renderInline(hm[2], prefix + '-hi' + n)))
          i += 1
          continue
        }
        if (/^\s*([-*_])\1{2,}\s*$/.test(line)) {
          out.push(h('hr', { key: prefix + '-r' + n++, className: 'po-hr' }))
          i += 1
          continue
        }
        const tb = tableAt(lines, i)
        if (tb) {
          out.push(renderTable(tb, prefix + '-t' + n++))
          i = tb.end
          continue
        }
        if (/^\s*>\s?/.test(line)) {
          const buf = []
          while (i < lines.length && /^\s*>\s?/.test(lines[i])) {
            buf.push(lines[i].replace(/^\s*>\s?/, ''))
            i += 1
          }
          out.push(h('blockquote', { key: prefix + '-q' + n++, className: 'po-quote' }, renderInline(buf.join(' '), prefix + '-qi' + n)))
          continue
        }
        if (/^(\s*)([-*+]|\d+[.)])\s+/.test(line)) {
          const ls = collectList(lines, i)
          out.push(h('div', { key: prefix + '-l' + n++, className: 'po-md-list' }, renderList(ls.items, prefix + '-li' + n)))
          i = ls.end
          continue
        }
        const buf = []
        while (i < lines.length && lines[i].trim() && !isBlockStart(lines[i])) {
          buf.push(lines[i].trim())
          i += 1
        }
        if (!buf.length) {
          // 兜底：块起始但上面没接住（如缺分隔行的表格） —— 至少消费一行，绝不原地打转
          buf.push(line.trim())
          i += 1
        }
        out.push(h('p', { key: prefix + '-p' + n++ }, renderInline(buf.join(' '), prefix + '-pi' + n)))
      }
      return out
    }

    // ───────────────────────── 图标（侧栏） ─────────────────────────

    function OverviewIcon(props) {
      const size = (props && typeof props.size === 'number' && props.size > 0 ? props.size : 16) || 16
      const active = !!(props && props.active)
      return h(
        'svg',
        {
          width: size,
          height: size,
          viewBox: '0 0 16 16',
          fill: 'none',
          stroke: 'currentColor',
          strokeWidth: active ? 1.5 : 1.3,
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
          'aria-hidden': 'true',
          style: { display: 'block', flex: 'none' },
        },
        h('rect', { x: 1.8, y: 2.2, width: 12.4, height: 11.6, rx: 2.2 }),
        h('path', { d: 'M1.8 6.2h12.4' }),
        h('path', { d: 'M6.2 6.2v7.6' }),
      )
    }

    // ───────────────────────── 弹层 / 小部件 ─────────────────────────

    function Modal(props) {
      const onClose = props.onClose
      useEffect(() => {
        const onKey = (ev) => {
          if (ev && ev.key === 'Escape') onClose()
        }
        try {
          document.addEventListener('keydown', onKey)
        } catch (e) {
          /* ignore */
        }
        return () => {
          try {
            document.removeEventListener('keydown', onKey)
          } catch (e) {
            /* ignore */
          }
        }
      }, [])
      return h(
        'div',
        {
          className: 'po-overlay',
          onClick: () => onClose(),
        },
        h(
          'div',
          {
            className: 'po-modal',
            role: 'dialog',
            'aria-modal': 'true',
            'aria-label': props.title,
            onClick: (e) => e.stopPropagation(),
          },
          [
            h('h3', { key: 't', className: 'po-modal-title' }, props.title),
            h('div', { key: 'b', className: 'po-modal-body' }, props.children || null),
            h('div', { key: 'a', className: 'po-modal-actions' }, props.actions || null),
          ],
        ),
      )
    }

    function StatusModal(props) {
      const [status, setStatus] = useState(props.status0 || '在做')
      const [next, setNext] = useState(props.next0 || '')
      const needNext = status === '在做' || status === '在等'
      const invalid = needNext && !String(next).trim()
      const placeholder =
        status === '在等' ? '等谁 / 等什么（必填）' : status === '做完了' ? '结论（可留空）' : status === '弃用了' ? '理由（可留空）' : '下一步：…（必填）'
      return h(Modal, {
        title: '改状态 · ' + (props.pageTitle || ''),
        onClose: props.onClose,
        actions: [
          h('button', { key: 'c', type: 'button', className: 'po-btn', onClick: props.onClose }, '取消'),
          h(
            'button',
            {
              key: 'ok',
              type: 'button',
              className: 'po-btn po-btn-primary',
              disabled: invalid || props.busy,
              onClick: () => props.onSubmit({ action: 'set-status', status: status, next: String(next).trim() }),
            },
            props.busy ? '保存中…' : '保存',
          ),
        ],
        children: [
          h('label', { key: 's', className: 'po-field' }, [
            h('span', { key: 'l', className: 'po-field-label' }, '状态'),
            h(
              'select',
              { key: 'v', className: 'po-select', value: status, onChange: (e) => setStatus(e.target.value) },
              STATUSES.map((s) => h('option', { key: s, value: s }, s)),
            ),
          ]),
          h('label', { key: 'n', className: 'po-field' }, [
            h('span', { key: 'l', className: 'po-field-label' }, '括号原因'),
            h('input', {
              key: 'v',
              className: 'po-input',
              type: 'text',
              value: next,
              placeholder: placeholder,
              onChange: (e) => setNext(e.target.value),
            }),
          ]),
          invalid
            ? h('div', { key: 'w', className: 'po-warn' }, '「在做 / 在等」必须写下一步或等谁 —— 否则会被记为「卡住」。')
            : h('div', { key: 'h', className: 'po-hint' }, '只改页内 `> 工作：` 那一行；不重写正文、不自动提交。'),
        ],
      })
    }

    function ReviewModal(props) {
      const [reviewed, setReviewed] = useState(props.reviewed0 || '')
      const [review, setReview] = useState(props.review0 || '')
      return h(Modal, {
        title: '改复核日 · ' + (props.pageTitle || ''),
        onClose: props.onClose,
        actions: [
          h('button', { key: 'c', type: 'button', className: 'po-btn', onClick: props.onClose }, '取消'),
          h(
            'button',
            {
              key: 'ok',
              type: 'button',
              className: 'po-btn po-btn-primary',
              disabled: props.busy,
              onClick: () => props.onSubmit({ action: 'set-review', reviewed: reviewed || null, review: review || null }),
            },
            props.busy ? '保存中…' : '保存',
          ),
        ],
        children: [
          h('label', { key: 'd', className: 'po-field' }, [
            h('span', { key: 'l', className: 'po-field-label' }, '复核日（上次人工确认日；>90 天＝超期）'),
            h('input', { key: 'v', className: 'po-input', type: 'date', value: reviewed, onChange: (e) => setReviewed(e.target.value) }),
          ]),
          h('label', { key: 'r', className: 'po-field' }, [
            h('span', { key: 'l', className: 'po-field-label' }, '复查（在等的跟进日，可空）'),
            h('input', { key: 'v', className: 'po-input', type: 'date', value: review, onChange: (e) => setReview(e.target.value) }),
          ]),
          h('div', { key: 'h', className: 'po-hint' }, '留空＝清空该日期；两个字段按这里显示的值一起写回。'),
        ],
      })
    }

    function DeleteModal(props) {
      const page = props.page || {}
      const active = page.status === '在做'
      const [ack, setAck] = useState(false)
      const [force, setForce] = useState(false)
      const canDelete = ack && (!active || force)
      return h(Modal, {
        title: '删除页',
        onClose: props.onClose,
        actions: [
          h('button', { key: 'c', type: 'button', className: 'po-btn', onClick: props.onClose }, '取消'),
          h(
            'button',
            {
              key: 'ok',
              type: 'button',
              className: 'po-btn po-btn-danger',
              disabled: !canDelete || props.busy,
              onClick: () => props.onSubmit({ action: 'delete', force: active ? !!force : false }),
            },
            props.busy ? '删除中…' : '确认删除',
          ),
        ],
        children: [
          h('div', { key: 'kv', className: 'po-kv' }, [
            h('div', { key: 'p' }, ['路径：', h('code', { key: 'c' }, page.path || '')]),
            h('div', { key: 's' }, ['当前状态：', String(page.status || '—')]),
          ]),
          h('div', { key: 'd', className: 'po-danger-text' }, '删除后只能从 git 恢复'),
          h('div', { key: 'h', className: 'po-hint' }, '服务端还会再查三项：git 已跟踪 / 无未提交改动 / 状态不是「在做」（否则要求先归档或强制删除）。不提供批量删除。'),
          active
            ? h('label', { key: 'f', className: 'po-check' }, [
                h('input', { key: 'i', type: 'checkbox', checked: force, onChange: (e) => setForce(e.target.checked) }),
                h('span', { key: 't' }, '该页状态是「在做」，勾选后带 force 强制删除（不推荐）'),
              ])
            : null,
          h('label', { key: 'a', className: 'po-check' }, [
            h('input', { key: 'i', type: 'checkbox', checked: ack, onChange: (e) => setAck(e.target.checked) }),
            h('span', { key: 't' }, '我知道删除后只能从 git 恢复'),
          ]),
        ],
      })
    }

    function CopyFallbackModal(props) {
      const taRef = useRef(null)
      useEffect(() => {
        const el = taRef.current
        if (el && typeof el.focus === 'function') {
          try {
            el.focus()
            el.select()
          } catch (e) {
            /* ignore */
          }
        }
      }, [])
      return h(Modal, {
        title: '复制没成功 —— 手动复制下面这段',
        onClose: props.onClose,
        actions: [
          props.fallbackText
            ? h('button', { key: 'f', type: 'button', className: 'po-btn', onClick: () => props.onUseFallback() }, '换用兜底句')
            : null,
          h('button', { key: 'r', type: 'button', className: 'po-btn po-btn-primary', onClick: () => props.onRetry() }, '再复制一次'),
          h('button', { key: 'c', type: 'button', className: 'po-btn', onClick: props.onClose }, '关闭'),
        ],
        children: [
          h('textarea', {
            key: 'ta',
            ref: taRef,
            readOnly: true,
            className: 'po-copy-ta',
            value: props.text || '',
            onFocus: (e) => {
              try {
                e.target.select()
              } catch (err) {
                /* ignore */
              }
            },
          }),
          h('div', { key: 'h', className: 'po-hint' }, props.note || '浏览器拦了剪贴板；文本已全部在框里，请按 Ctrl+C 手动复制。'),
        ],
      })
    }

    // ───────────────────────── 主面板 ─────────────────────────

    function OverviewPage() {
      const [, force] = useState(0)
      const [filter, setFilter] = useState('全部')
      const [query, setQuery] = useState('')
      const [expanded, setExpanded] = useState({})
      const [menuPath, setMenuPath] = useState(null)
      const [modal, setModal] = useState(null)
      const [toast, setToast] = useState(null)
      const [conflict, setConflict] = useState(null)
      const [copyState, setCopyState] = useState(null)
      const [busyPath, setBusyPath] = useState({})

      // 订阅共享状态
      useEffect(() => {
        const fn = () => force((n) => n + 1)
        state.listeners.add(fn)
        return () => {
          state.listeners.delete(fn)
        }
      }, [])

      // 轮询：面板可见**且窗口聚焦**时每 10 秒一次；隐藏 / 失焦 / 最小化暂停；回到前台立刻补一次
      useEffect(() => {
        let focused = true
        try {
          focused = typeof document === 'undefined' ? true : !document.hidden
        } catch (e) {
          focused = true
        }
        loadList(false)
        const timer = setInterval(() => {
          try {
            if (typeof document !== 'undefined' && document.hidden) return
          } catch (e) {
            /* ignore */
          }
          if (focused) loadList(true)
        }, POLL_MS)
        const onFocus = () => {
          focused = true
          loadList(true)
        }
        const onBlur = () => {
          focused = false
        }
        const onVisible = () => {
          try {
            if (!document.hidden) loadList(true)
          } catch (e) {
            /* ignore */
          }
        }
        try {
          window.addEventListener('focus', onFocus)
          window.addEventListener('blur', onBlur)
          document.addEventListener('visibilitychange', onVisible)
        } catch (e) {
          /* ignore */
        }
        return () => {
          clearInterval(timer)
          try {
            window.removeEventListener('focus', onFocus)
            window.removeEventListener('blur', onBlur)
            document.removeEventListener('visibilitychange', onVisible)
          } catch (e) {
            /* ignore */
          }
        }
      }, [])

      // toast 自动消失（可撤销的留更久）
      useEffect(() => {
        if (!toast) return undefined
        const ttl = toast.undo ? 12000 : 4000
        const t = setTimeout(() => setToast(null), ttl)
        return () => clearTimeout(t)
      }, [toast])

      // 菜单 / Esc 关闭
      useEffect(() => {
        if (!menuPath) return undefined
        const onDown = (ev) => {
          const t = ev && ev.target
          if (t && typeof t.closest === 'function' && t.closest('[data-po-menu]')) return
          setMenuPath(null)
        }
        const onKey = (ev) => {
          if (ev && ev.key === 'Escape') setMenuPath(null)
        }
        try {
          document.addEventListener('mousedown', onDown)
          document.addEventListener('keydown', onKey)
        } catch (e) {
          /* ignore */
        }
        return () => {
          try {
            document.removeEventListener('mousedown', onDown)
            document.removeEventListener('keydown', onKey)
          } catch (e) {
            /* ignore */
          }
        }
      }, [menuPath])

      // ── 写操作 ──

      function markBusy(path, label) {
        setBusyPath((m) => Object.assign({}, m, { [path]: label }))
      }
      function clearBusy(path) {
        setBusyPath((m) => {
          const n = Object.assign({}, m)
          delete n[path]
          return n
        })
      }

      async function runAction(page, payload, opts) {
        const path = page.path
        const label = (opts && opts.label) || '处理中'
        markBusy(path, label)
        const res = await postAction(path, payload)
        clearBusy(path)
        if (res.ok) {
          setConflict(null)
          const data = res.data || {}
          await loadList(true)
          if (expanded[path]) await loadDetail(path, true)
          if (payload.action === 'archive') {
            if (data.oldLine) {
              setToast({ text: '已归档（状态改为弃用了）', undo: { path: path, oldLine: data.oldLine } })
            } else {
              setToast({ text: '已归档（状态改为弃用了）' })
            }
          } else if (payload.action === 'delete') {
            state.details.delete(path)
            setExpanded((m) => {
              const n = Object.assign({}, m)
              delete n[path]
              return n
            })
            setToast({ text: '已删除：' + path })
          } else if (payload.action === 'set-status') {
            setToast({ text: '已改状态：' + (payload.status || '') })
          } else if (payload.action === 'set-review') {
            setToast({ text: '已改复核日' })
          } else {
            setToast({ text: '已更新' })
          }
          return true
        }
        if (res.status === 409) {
          setConflict({
            path: path,
            payload: payload,
            latest: (res.data && res.data.latest) || null,
            label: label,
            page: page,
          })
          loadList(true)
          return false
        }
        setToast({ text: '失败：' + describeError(res), tone: 'err' })
        return false
      }

      // 409：用响应里的 latest.sha 重试同一次动作
      async function retryConflict() {
        const c = conflict
        if (!c) return
        const latest = c.latest || {}
        const token = latest.sha || (await tokenFor(c.path, true))
        if (!token) {
          setToast({ text: '拿不到最新令牌 —— 先刷新再看', tone: 'err' })
          return
        }
        const payload = Object.assign({}, c.payload, { expectedUpdated: token })
        setConflict(null)
        await runAction(c.page || { path: c.path }, payload, { label: c.label })
      }

      // 撤销归档：用响应 oldLine 解析出原状态/原因/日期，再写回
      async function undoArchive(undo) {
        if (!undo || !undo.path) return
        const parsed = parseWorkLine(undo.oldLine)
        if (!parsed) {
          setToast({ text: '撤销失败：原工作行解析不了（' + String(undo.oldLine || '') + '）', tone: 'err' })
          return
        }
        markBusy(undo.path, '撤销中')
        setToast(null)
        try {
          const token = await tokenFor(undo.path, true)
          if (!token) throw new Error('拿不到页令牌')
          const res1 = await fetchJson(API + '/action', {
            method: 'POST',
            timeout: ACTION_TIMEOUT,
            body: {
              action: 'set-status',
              path: undo.path,
              status: parsed.status,
              next: stripReasonPrefix(parsed.reason),
              expectedUpdated: token,
            },
          })
          if (!res1.ok) {
            if (res1.status === 409) {
              setConflict({
                path: undo.path,
                payload: {
                  action: 'set-status',
                  path: undo.path,
                  status: parsed.status,
                  next: stripReasonPrefix(parsed.reason),
                },
                latest: (res1.data && res1.data.latest) || null,
                label: '撤销中',
                page: { path: undo.path },
              })
            } else {
              setToast({ text: '撤销失败：' + describeError(res1), tone: 'err' })
            }
            return
          }
          const sha2 = (res1.data && res1.data.sha) || (await tokenFor(undo.path, true))
          if (sha2) {
            const res2 = await fetchJson(API + '/action', {
              method: 'POST',
              timeout: ACTION_TIMEOUT,
              body: {
                action: 'set-review',
                path: undo.path,
                reviewed: parsed.reviewed || null,
                review: parsed.review || null,
                expectedUpdated: sha2,
              },
            })
            if (!res2.ok) {
              setToast({ text: '状态已还原，但日期没写回：' + describeError(res2), tone: 'err' })
              await loadList(true)
              return
            }
          }
          await loadList(true)
          if (expanded[undo.path]) await loadDetail(undo.path, true)
          setToast({ text: '已撤销归档' })
        } catch (e) {
          setToast({ text: '撤销失败：' + String((e && e.message) || e), tone: 'err' })
        } finally {
          clearBusy(undo.path)
        }
      }

      // 复制引用
      async function doCopy(text, fallbackText) {
        const r = await copyText(text)
        if (r.ok) {
          setToast({ text: '引用已复制 —— 粘到输入框里回车即可' })
          return
        }
        setCopyState({ text: text, fallbackText: fallbackText || '' })
      }

      // 展开 / 收起
      function toggleRow(page) {
        setMenuPath(null)
        const open = !expanded[page.path]
        setExpanded((m) => {
          const n = Object.assign({}, m)
          if (open) n[page.path] = true
          else delete n[page.path]
          return n
        })
        if (open) loadDetail(page.path, false)
      }

      // ── 派生数据 ──

      const list = state.list
      const pages = list && Array.isArray(list.pages) ? list.pages : []
      const counts = countOf(pages, list && list.counts)
      const total = typeof counts.total === 'number' ? counts.total : pages.length
      const checked = pages.filter((p) => {
        if (filter !== '全部') {
          if (filter === '卡住') {
            if (!p.stuck) return false
          } else if (filter === '超期') {
            if (!p.overdue) return false
          } else if (p.status !== filter) {
            return false
          }
        }
        const q = query.trim().toLowerCase()
        if (!q) return true
        const hay = [p.title, p.next, p.path, p.status, p.source]
          .map((v) => String(v == null ? '' : v).toLowerCase())
          .join('\n')
        return hay.indexOf(q) >= 0
      })

      // ── 渲染：行 ──

      function renderDetail(page) {
        const rec = state.details.get(page.path)
        const retry = () => loadDetail(page.path, true)
        if (!rec || (!rec.data && rec.busy)) {
          return h('div', { className: 'po-detail', key: 'd' }, [
            h('div', { key: '1', className: 'po-skel', style: { height: '13px', width: '46%', marginBottom: '8px' } }),
            h('div', { key: '2', className: 'po-skel', style: { height: '12px', width: '92%', marginBottom: '6px' } }),
            h('div', { key: '3', className: 'po-skel', style: { height: '12px', width: '78%' } }),
          ])
        }
        if (!rec.data) {
          return h('div', { className: 'po-detail', key: 'd' }, [
            h('div', { key: 'b', className: 'po-banner po-banner-err' }, [
              h('span', { key: 't' }, '详情加载失败：' + (rec.error || '未知错误')),
              h('button', { key: 'r', type: 'button', className: 'po-btn', onClick: retry }, '重试'),
            ]),
          ])
        }
        const d = rec.data
        const kids = []
        const head = [h('span', { key: 'p', className: 'po-detail-path' }, d.path || page.path)]
        if (d.lines) head.push(h('span', { key: 'l' }, d.lines + ' 行'))
        if (d.rawLength) head.push(h('span', { key: 'b' }, fmtBytes(d.rawLength)))
        if (d.sha) head.push(h('span', { key: 's', className: 'po-hint' }, 'sha ' + d.sha))
        kids.push(h('div', { key: 'head', className: 'po-detail-head' }, head))
        if (d.header) {
          const hk = [h('span', { key: 'st' }, '工作：' + String(d.header.status || '—'))]
          if (d.header.reason) hk.push(h('span', { key: 'rs' }, '（' + d.header.reason + '）'))
          if (d.header.review) hk.push(h('span', { key: 'rv' }, '复查 ' + d.header.review))
          if (d.header.reviewed) hk.push(h('span', { key: 'rd' }, '复核 ' + d.header.reviewed))
          kids.push(h('div', { key: 'hdr2', className: 'po-detail-head' }, hk))
        }
        if (rec.error) kids.push(h('div', { key: 'err', className: 'po-banner po-banner-err' }, '刷新失败，显示的是上次数据：' + rec.error))
        if (d.sensitive) {
          kids.push(
            h('div', { key: 'sens', className: 'po-kv' }, [
              h('div', { key: 'a' }, '需打开文件'),
              h('div', { key: 'b', className: 'po-hint' }, '该页命中敏感声明（正文含「敏感」段声明或超过 200 KB），detail 不返回正文 —— 请用编辑器打开：'),
              h('code', { key: 'c' }, d.path || page.path),
            ]),
          )
          return h('div', { className: 'po-detail', key: 'd' }, kids)
        }
        const digest = d.digest || {}
        let shown = 0
        for (const k of DIGEST_KEYS) {
          const block = digest[k]
          if (!block || !block.body) continue
          shown += 1
          kids.push(
            h('section', { key: 'dg-' + k, className: 'po-digest' }, [
              h('h2', { key: 'l', className: 'po-digest-label' }, block.label || k),
              h('div', { key: 'b', className: 'po-md' }, renderMarkdown(block.body, k)),
            ]),
          )
        }
        if (!shown) {
          kids.push(h('div', { key: 'none', className: 'po-hint' }, '这一页没有命中「现状 / 决策 / 结论废案 / 指针」四块标题 —— 需打开文件看全文。'))
        }
        kids.push(
          h('div', { key: 'acts', className: 'po-detail-head' }, [
            h('button', { key: 'r', type: 'button', className: 'po-btn', onClick: retry }, '重新拉取'),
            h('span', { key: 'h', className: 'po-hint' }, '只读渲染（白名单 Markdown）；写操作走上面的按钮'),
          ]),
        )
        return h('div', { className: 'po-detail', key: 'd' }, kids)
      }

      function renderRow(page) {
        const open = !!expanded[page.path]
        const busy = busyPath[page.path] || ''
        // 已经是「弃用了」再点归档只会把「用户归档 · … · 原下一步」越叠越长 ⇒ 禁用（要续做用「改状态…」）
        const archived = page.status === '弃用了'
        const next = String(page.next || '')
        const dotColor = STATUS_COLOR[page.status] || 'var(--dsw-alias-label-caption, #8a92a6)'
        const titleKids = [h('span', { key: 't' }, String(page.title || page.path || '(无标题)'))]
        if (page.source === 'handoff') titleKids.push(h('span', { key: 'src', className: 'po-tag' }, '交接'))
        if (page.stuck) titleKids.push(h('span', { key: 'stuck', className: 'po-tag po-tag-warn' }, '卡住'))
        if (page.overdue) {
          titleKids.push(h('span', { key: 'od', className: 'po-tag po-tag-warn' }, '超期' + (page.overdueDays ? ' ' + page.overdueDays + ' 天' : '')))
        }
        const side = [h('div', { key: 'u' }, '更新 ' + (fmtRel(page.updated) || '—'))]
        if (page.review) side.push(h('div', { key: 'r' }, '复查 ' + page.review))
        if (page.reviewed) {
          side.push(h('div', { key: 'd', className: page.overdue ? 'po-warn' : '' }, '复核 ' + page.reviewed + (page.overdue ? '（超期）' : '')))
        }
        const acts = [
          h(
            'button',
            {
              key: 'go',
              type: 'button',
              className: 'po-btn',
              title: '复制「继续」引用',
              disabled: !!busy,
              onClick: (e) => {
                e.stopPropagation()
                doCopy(quoteContinue(page.path), quoteFallback(page.path, 'continue'))
              },
            },
            '继续',
          ),
          h(
            'button',
            {
              key: 'ar',
              type: 'button',
              className: 'po-btn',
              title: archived ? '已经是「弃用了」（要续做请用 ⋯ → 改状态…）' : '归档：工作行改「弃用了」，原下一步保留，可撤销',
              disabled: !!busy || archived,
              onClick: (e) => {
                e.stopPropagation()
                runAction(page, { action: 'archive' }, { label: '归档中' })
              },
            },
            archived ? '已归档' : busy ? busy : '归档',
          ),
          h(
            'button',
            {
              key: 'more',
              type: 'button',
              className: 'po-more',
              title: '更多操作',
              'aria-label': '更多操作',
              'aria-expanded': menuPath === page.path ? 'true' : 'false',
              onClick: (e) => {
                e.stopPropagation()
                setMenuPath(menuPath === page.path ? null : page.path)
              },
            },
            '⋯',
          ),
        ]
        if (menuPath === page.path) {
          acts.push(
            h('div', { key: 'menu', className: 'po-menu', 'data-po-menu': '1', role: 'menu' }, [
              h(
                'button',
                {
                  key: 'replan',
                  type: 'button',
                  role: 'menuitem',
                  className: 'po-menu-item',
                  onClick: (e) => {
                    e.stopPropagation()
                    setMenuPath(null)
                    doCopy(quoteReplan(page.path), quoteFallback(page.path, 'replan'))
                  },
                },
                '重新规划（复制引用）',
              ),
              h(
                'button',
                {
                  key: 'status',
                  type: 'button',
                  role: 'menuitem',
                  className: 'po-menu-item',
                  onClick: (e) => {
                    e.stopPropagation()
                    setMenuPath(null)
                    openStatusModal(page)
                  },
                },
                '改状态…',
              ),
              h(
                'button',
                {
                  key: 'review',
                  type: 'button',
                  role: 'menuitem',
                  className: 'po-menu-item',
                  onClick: (e) => {
                    e.stopPropagation()
                    setMenuPath(null)
                    openReviewModal(page)
                  },
                },
                '改复核日…',
              ),
              h(
                'button',
                {
                  key: 'del',
                  type: 'button',
                  role: 'menuitem',
                  className: 'po-menu-item po-danger',
                  onClick: (e) => {
                    e.stopPropagation()
                    setMenuPath(null)
                    setModal({ kind: 'delete', page: page })
                  },
                },
                '删除页…',
              ),
            ]),
          )
        }
        const bodyKids = [
          h('div', { key: 'main', className: 'po-row-main', role: 'button', tabIndex: 0, 'aria-expanded': open ? 'true' : 'false', onClick: () => toggleRow(page), onKeyDown: (e) => {
            if (e && (e.key === 'Enter' || e.key === ' ')) {
              e.preventDefault()
              toggleRow(page)
            }
          } }, [
            h('span', { key: 'dot', className: 'po-dot', style: { background: dotColor }, title: String(page.status || '—') }),
            h('div', { key: 'body', className: 'po-row-body' }, [
              h('div', { key: 'title', className: 'po-row-title' }, titleKids),
              h('div', { key: 'path', className: 'po-row-path' }, String(page.path || '')),
            ]),
            h('div', { key: 'next', className: 'po-row-next' }, [
              next
                ? h('span', { key: 'v' }, nextLabel(page.status) + next)
                : h('span', { key: 'v', className: 'po-warn' }, '（未写' + (page.status === '在做' ? '下一步' : '原因') + '）'),
            ]),
            h('div', { key: 'side', className: 'po-row-side' }, side),
            h('div', {
              key: 'acts',
              className: 'po-row-acts',
              onClick: (e) => e.stopPropagation(),
            }, acts),
          ]),
        ]
        if (open) bodyKids.push(renderDetail(page))
        return h('li', { key: page.path || page.id || page.title, className: 'po-row' + (open ? ' po-row-open' : '') }, bodyKids)
      }

      // ── 弹层打开助手（从 detail 或 list 行取初值） ──

      function headerOf(page) {
        const rec = state.details.get(page.path)
        return (rec && rec.data && rec.data.header) || null
      }
      function openStatusModal(page) {
        const hd = headerOf(page)
        setModal({
          kind: 'status',
          page: page,
          status0: (hd && hd.status) || page.status || '在做',
          next0: hd && hd.reason != null ? stripReasonPrefix(hd.reason) : String(page.next || ''),
        })
      }
      function openReviewModal(page) {
        const hd = headerOf(page)
        setModal({
          kind: 'review',
          page: page,
          reviewed0: (hd && hd.reviewed) || page.reviewed || '',
          review0: (hd && hd.review) || page.review || '',
        })
      }

      // ── 主体渲染 ──

      const stats = STATUSES.map((s) =>
        h(
          'button',
          {
            key: s,
            type: 'button',
            className: 'po-stat' + (filter === s ? ' po-active' : ''),
            onClick: () => setFilter(filter === s ? '全部' : s),
            title: '筛选「' + s + '」' + (filter === s ? '（再点一次取消）' : ''),
          },
          [
            h('span', { key: 'n', className: 'po-stat-num' }, String(counts[s] || 0)),
            h('span', { key: 'l', className: 'po-stat-label' }, [
              h('span', { key: 'd', className: 'po-dot', style: { background: STATUS_COLOR[s], margin: 0 } }),
              h('span', { key: 't' }, s),
            ]),
          ],
        ),
      )

      // 「卡住 / 超期」是派生警报而非真实状态：为 0 时不渲染这两条（少噪声），
      // 但**正在筛选它时仍渲染**，否则筛选条消失、用户没法取消。
      const alertChips = ['卡住', '超期'].filter((f) => Number(counts[f] || 0) > 0 || filter === f)
      const chips = ['全部'].concat(STATUSES, alertChips).map((f) =>
        h(
          'button',
          {
            key: f,
            type: 'button',
            className: 'po-chip' + (filter === f ? ' po-active' : ''),
            onClick: () => setFilter(f),
          },
          f,
        ),
      )

      const banners = []
      if (state.listError) {
        banners.push(
          h('div', { key: 'err', className: 'po-banner po-banner-err' }, [
            h('span', { key: 't' }, '加载失败：' + state.listError + (list ? '（下面是上次数据）' : '')),
            h('button', { key: 'r', type: 'button', className: 'po-btn', onClick: () => loadList(true) }, '重试'),
          ]),
        )
      }
      if (conflict) {
        const latest = conflict.latest || {}
        const when = latest.updatedAt ? fmtRel(latest.updatedAt) : ''
        banners.push(
          h('div', { key: 'cf', className: 'po-banner po-banner-conflict' }, [
            h('span', { key: 't' }, '已被别处改动' + (when ? '（最新 ' + when + '）' : '') + ' —— 这次动作没生效。'),
            h('button', { key: 'r', type: 'button', className: 'po-btn', onClick: retryConflict }, '看最新重试'),
            h('button', { key: 'x', type: 'button', className: 'po-btn', onClick: () => setConflict(null) }, '放弃这次动作'),
          ]),
        )
      }

      let body
      if (!list && state.listBusy) {
        body = h('div', { key: 'skel' }, [
          h('div', { key: '1', className: 'po-skel po-skel-row' }),
          h('div', { key: '2', className: 'po-skel po-skel-row' }),
          h('div', { key: '3', className: 'po-skel po-skel-row' }),
        ])
      } else if (!list && state.listError) {
        body = h('div', { key: 'err', className: 'po-empty' }, [
          h('p', { key: 'p' }, '加载失败：' + state.listError),
          h('div', { key: 'a', style: { marginTop: '12px' } }, h('button', { key: 'r', type: 'button', className: 'po-btn', onClick: () => loadList(true) }, '重试')),
        ])
      } else if (pages.length === 0) {
        body = h('div', { key: 'empty', className: 'po-empty' }, [
          h('p', { key: 'p' }, '还没有项目 —— 说一句「总结记忆一下 X」或「交接一下 X」就会立一页。'),
        ])
      } else if (checked.length === 0) {
        body = h('div', { key: 'nomatch', className: 'po-empty' }, [
          h('p', { key: 'p' }, '没有匹配的项目（筛选：' + filter + (query.trim() ? ' · 搜索：' + query.trim() : '') + '）'),
          h(
            'div',
            { key: 'a', style: { marginTop: '12px' } },
            h(
              'button',
              {
                key: 'c',
                type: 'button',
                className: 'po-btn',
                onClick: () => {
                  setFilter('全部')
                  setQuery('')
                },
              },
              '清空筛选',
            ),
          ),
        ])
      } else {
        body = h('ul', { key: 'list', className: 'po-list' }, checked.map((p) => renderRow(p)))
      }

      const footNotes = []
      if (list && list.generatedAt) footNotes.push('数据生成于 ' + fmtRel(list.generatedAt) + '（' + fmtClock(list.generatedAt) + '）')
      if (list && Array.isArray(list.skipped) && list.skipped.length) {
        footNotes.push('另有 ' + list.skipped.length + ' 页没有「工作：」行（未登记，不进看板）')
      }
      footNotes.push('看板是派生视图，不落盘；写操作只改页内 `> 工作：` 一行')

      const modalEl = modal
        ? modal.kind === 'status'
          ? h(StatusModal, {
              key: 'm-status',
              pageTitle: (modal.page && modal.page.title) || '',
              status0: modal.status0,
              next0: modal.next0,
              busy: !!busyPath[modal.page.path],
              onClose: () => setModal(null),
              onSubmit: (payload) => {
                runAction(modal.page, payload, { label: '改状态中' }).then((ok) => {
                  if (ok) setModal(null)
                })
              },
            })
          : modal.kind === 'review'
            ? h(ReviewModal, {
                key: 'm-review',
                pageTitle: (modal.page && modal.page.title) || '',
                reviewed0: modal.reviewed0,
                review0: modal.review0,
                busy: !!busyPath[modal.page.path],
                onClose: () => setModal(null),
                onSubmit: (payload) => {
                  runAction(modal.page, payload, { label: '改复核日中' }).then((ok) => {
                    if (ok) setModal(null)
                  })
                },
              })
            : h(DeleteModal, {
                key: 'm-delete',
                page: modal.page,
                busy: !!busyPath[modal.page.path],
                onClose: () => setModal(null),
                onSubmit: (payload) => {
                  runAction(modal.page, payload, { label: '删除中' }).then((ok) => {
                    if (ok) setModal(null)
                  })
                },
              })
        : null

      const copyEl = copyState
        ? h(CopyFallbackModal, {
            key: 'm-copy',
            text: copyState.text,
            fallbackText: copyState.fallbackText,
            note: copyState.note,
            onClose: () => setCopyState(null),
            onRetry: async () => {
              const r = await copyText(copyState.text)
              if (r.ok) {
                setCopyState(null)
                setToast({ text: '引用已复制 —— 粘到输入框里回车即可' })
              } else {
                setCopyState(Object.assign({}, copyState, { note: '还是被拦了：请在文本框里按 Ctrl+C 手动复制。' }))
              }
            },
            onUseFallback: () => {
              const fb = copyState.fallbackText
              if (!fb) return
              setCopyState({ text: fb, fallbackText: '', note: '已换成兜底句（`@` 不被识别时用）—— 再点「再复制一次」。' })
            },
          })
        : null

      const toastEl = toast
        ? h('div', { className: 'po-toast' + (toast.tone === 'err' ? ' po-toast-err' : ''), role: 'status' }, [
            h('span', { key: 't' }, toast.text),
            toast.undo
              ? h(
                  'button',
                  {
                    key: 'u',
                    type: 'button',
                    className: 'po-toast-btn',
                    onClick: () => undoArchive(toast.undo),
                  },
                  '撤销',
                )
              : null,
            h('button', { key: 'x', type: 'button', className: 'po-toast-btn', onClick: () => setToast(null) }, '关闭'),
          ])
        : null

      return h('div', { className: 'po-root' }, [
        h('div', { key: 'scroll', className: 'po-scroll' }, [
          h('div', { key: 'inner', className: 'po-inner' }, [
            h('div', { key: 'head', className: 'po-head' }, [
              h('div', { key: 'l' }, [
                h('h1', { key: 't', className: 'po-title' }, '项目一览'),
                h('p', { key: 's', className: 'po-sub' }, total + ' 个项目 · 每项目一页 · 每 10 秒刷新'),
              ]),
              h('div', { key: 'r', className: 'po-head-actions' }, [
                h('span', { key: 'stamp', className: 'po-stamp' }, state.listBusy ? '刷新中…' : state.lastAt ? '更新于 ' + fmtClock(state.lastAt) : ''),
                h(
                  'button',
                  { key: 'rf', type: 'button', className: 'po-btn', disabled: state.listBusy, onClick: () => loadList(true) },
                  '刷新',
                ),
              ]),
            ]),
            h('div', { key: 'stats', className: 'po-stats' }, stats),
            h('div', { key: 'filters', className: 'po-filters' }, chips),
            h('div', { key: 'search', className: 'po-search' }, [
              h('span', { key: 'i', 'aria-hidden': 'true' }, '⌕'),
              h('input', {
                key: 'in',
                type: 'search',
                value: query,
                placeholder: '搜索项目名 / 下一步 / 路径',
                'aria-label': '搜索项目',
                onChange: (e) => setQuery(e.target.value),
                onKeyDown: (e) => {
                  if (e && e.key === 'Escape') setQuery('')
                },
              }),
              query ? h('button', { key: 'c', type: 'button', className: 'po-search-clear', onClick: () => setQuery('') }, '清空') : null,
            ]),
          ].concat(banners, [body, h('div', { key: 'foot', className: 'po-hint', style: { marginTop: '16px' } }, footNotes.join(' · '))])),
        ]),
        toastEl,
        modalEl,
        copyEl,
      ])
    }

    // ───────────────────────── 注册 ─────────────────────────

    const inject = ['slots']

    function apply(ctx) {
      if (!ctx || !ctx.slots) return
      const slots = ctx.slots
      const log = (typeof console !== 'undefined' && console) || null
      try {
        slots.inject('sidebar.panellist', function () {
          return slots.register(
            {
              name: 'sidebar.panellist',
              id: PANEL_ID,
              order: 11,
              label: '项目一览',
            },
            OverviewIcon,
          )
        })
      } catch (e) {
        if (log) log.error('[project-overview] sidebar.panellist 注册失败：' + String((e && e.message) || e))
      }
      try {
        slots.inject('main', function () {
          return slots.register({ name: 'main', key: PANEL_ID }, OverviewPage)
        })
      } catch (e) {
        // main 缺条目 ⇒ 点侧栏会抛错，必须吼出来
        if (log) log.error('[project-overview] main 槽注册失败（侧栏点击会抛错）：' + String((e && e.message) || e))
      }
    }

    exports.apply = apply
    exports.inject = inject
    return module.exports
  },
})
