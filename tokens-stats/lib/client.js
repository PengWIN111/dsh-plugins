window.__ModuleLoader__.load({
  id: 'h-dsh-tokens-stats',
  factory: (require) => {
    var module = { exports: {} };
    var exports = module.exports;
    Object.defineProperty(exports, Symbol.toStringTag, { value: 'Module' });
    var react = require('react');

    // ---------- CSS ----------
    var css = [
      /* 入口按钮（与设置并排） */
      '.tks-entry{box-sizing:border-box;cursor:pointer;height:34px;color:var(--dsw-alias-label-primary);background:0 0;border:none;border-radius:12px;align-items:center;justify-content:center;gap:6px;margin:4px 0;padding:6px 8px;font-family:inherit;font-size:14px;line-height:22px;display:flex;overflow:hidden}',
      '.tks-entry:hover{background:var(--dsw-alias-interactive-bg-hover)}',
      '.tks-entry-rail{border-radius:50%;width:36px;height:36px;margin:0;padding:0}',
      '.tks-entry-label{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
      '.tks-entry-icon{display:inline-flex}',
      /* 弹窗（仿设置页） */
      '.tks-overlay{z-index:1000;justify-content:center;align-items:center;display:flex;position:fixed;inset:0}',
      '.tks-mask{background:var(--dsw-alias-bg-mask-1);backdrop-filter:var(--dsw-mask-blur);position:absolute;inset:0}',
      '.tks-panel{z-index:1;background:var(--dsw-alias-bg-layer-2);width:800px;max-width:calc(100vw - 48px);height:min(760px,100vh - 48px);box-shadow:var(--dsw-shadow-lv3);--dsh-scrollbar-thumb:var(--dsw-alias-scrollbar-bg-l2);--dsh-scrollbar-thumb-hover:var(--dsw-alias-scrollbar-hover-l2);border-radius:24px;flex-direction:column;display:flex;position:relative;overflow:hidden}',
      '.tks-header{box-sizing:border-box;flex:none;justify-content:space-between;align-items:center;gap:8px;height:56px;padding:12px 16px 8px 24px;display:flex}',
      '.tks-title{color:var(--dsw-alias-label-primary);font-size:16px;font-weight:500;line-height:24px}',
      '.tks-sub{color:var(--dsw-alias-label-tertiary);font-size:12px;line-height:18px;margin-left:12px}',
      '.tks-actions{justify-content:flex-end;align-items:center;gap:8px;min-width:0;margin-left:auto;display:flex}',
      '.tks-iconbtn{cursor:pointer;width:28px;height:28px;color:var(--dsw-alias-label-secondary);background:0 0;border:none;border-radius:28px;justify-content:center;align-items:center;padding:0;display:inline-flex;font-size:13px}',
      '.tks-iconbtn:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}',
      '.tks-body{flex:1;min-height:0;flex-direction:column;gap:14px;padding:6px 24px 20px;display:flex;overflow-y:auto}',
      /* 时间段选择 */
      '.tks-ranges{flex:none;align-items:center;gap:6px;display:flex;flex-wrap:wrap}',
      '.tks-range{cursor:pointer;height:30px;color:var(--dsw-alias-label-secondary);background:0 0;border:1px solid var(--dsw-alias-border-l2);border-radius:999px;align-items:center;padding:0 14px;font-family:inherit;font-size:13px;line-height:20px;display:inline-flex}',
      '.tks-range:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}',
      '.tks-range-active{background:var(--dsw-alias-button-ghost-active-fill);border-color:var(--dsw-alias-button-ghost-active-fill);color:var(--dsw-alias-label-primary)}',
      /* 自定义主题变量（浅色默认 / 深色覆盖）：紫色与青色无官方语义变量 */
      '.tks-entry,.tks-overlay{--tks-purple:#7c3aed;--tks-cyan:#0891b2;--tks-purple-bg:rgba(124,58,237,.10);--tks-purple-bd:rgba(124,58,237,.26);--tks-cyan-bg:rgba(8,145,178,.10);--tks-cyan-bd:rgba(8,145,178,.26)}',
      'body[data-ds-dark-theme] .tks-entry,body[data-ds-dark-theme] .tks-overlay{--tks-purple:#8b5cf6;--tks-cyan:#06b6d4;--tks-purple-bg:rgba(139,92,246,.12);--tks-purple-bd:rgba(139,92,246,.30);--tks-cyan-bg:rgba(6,182,212,.12);--tks-cyan-bd:rgba(6,182,212,.30)}',
      /* 统计卡片 */
      '.tks-cards{flex:none;display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:10px}',
      '.tks-card{box-sizing:border-box;border:1px solid rgba(128,128,128,.16);border-radius:16px;flex-direction:column;gap:2px;padding:12px 14px;display:flex}',
      '.tks-card-value{font-size:21px;font-weight:600;line-height:28px;font-variant-numeric:tabular-nums}',
      '.tks-card-label{color:var(--dsw-alias-label-tertiary);font-size:12px;line-height:18px}',
      /* 柱状图（Y 轴 + 虚线网格 + 全槽位） */
      '.tks-chart{flex:1;min-height:220px;flex-direction:column;display:flex}',
      '.tks-chart-body{flex:1;min-height:0;align-items:stretch;display:flex;width:100%}',
      '.tks-yaxis{flex:none;width:48px;position:relative}',
      '.tks-yticks{position:absolute;right:8px;color:var(--dsw-alias-label-tertiary);font-size:10px;line-height:14px;font-variant-numeric:tabular-nums;white-space:nowrap;transform:translateY(-50%)}',
      '.tks-plot{flex:1;min-width:0;position:relative;display:flex;flex-direction:column;justify-content:flex-end}',
      '.tks-grid{position:absolute;left:0;right:0;border-top:1px dashed var(--dsw-alias-border-l2);pointer-events:none}',
      '.tks-grid-base{border-top-style:solid;border-top-color:var(--dsw-alias-label-tertiary)}',
      '.tks-chart-bars{align-items:flex-end;gap:3px;display:flex;width:100%;position:relative;z-index:1}',
      '.tks-bar{flex:1;min-width:6px;height:100%;flex-direction:column;justify-content:flex-end;align-items:center;display:flex;position:relative}',
      '.tks-bar-fill{width:100%;max-width:32px;border-radius:3px 3px 0 0;flex-direction:column;justify-content:flex-end;display:flex;overflow:hidden}',
      '.tks-bar-seg{width:100%}',
      '.tks-bar-seg-first{border-radius:3px 3px 0 0}',
      '.tks-bar-label{color:var(--dsw-alias-label-tertiary);font-size:10px;line-height:14px;height:16px;flex:none;white-space:nowrap}',
      '.tks-chart-empty{flex:1;color:var(--dsw-alias-label-tertiary);justify-content:center;align-items:center;display:flex;font-size:13px}',
      /* tooltip */
      '.tks-tip{z-index:1001;background:var(--dsw-alias-bg-base);border:1px solid var(--dsw-alias-border-l1);box-shadow:var(--dsw-shadow-lv2);width:280px;max-width:calc(100vw - 24px);border-radius:12px;flex-direction:column;padding:10px 12px;display:flex;position:fixed;pointer-events:none;font-size:12px;line-height:18px}',
      '.tks-tip-title{color:var(--dsw-alias-label-primary);font-size:13px;font-weight:500;line-height:20px}',
      '.tks-tip-total{color:var(--dsw-alias-label-secondary);margin-bottom:6px}',
      '.tks-tip-row{color:var(--dsw-alias-label-secondary);align-items:center;gap:6px;display:flex;padding:1px 0}',
      '.tks-tip-dot{flex:none;width:8px;height:8px;border-radius:2px}',
      '.tks-tip-name{min-width:0;flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.tks-tip-val{font-variant-numeric:tabular-nums;flex:none}',
      '.tks-tip-detail{color:var(--dsw-alias-label-tertiary);font-size:11px;line-height:16px}',
      /* 图例 */
      '.tks-legend{flex:none;align-items:center;gap:6px 16px;display:flex;flex-wrap:wrap;padding-top:2px}',
      '.tks-legend-item{color:var(--dsw-alias-label-secondary);align-items:center;gap:6px;display:flex;font-size:12px;line-height:18px}',
      '.tks-legend-dot{flex:none;width:9px;height:9px;border-radius:2.5px}',
      '.tks-legend-name{max-width:220px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.tks-legend-val{color:var(--dsw-alias-label-tertiary);font-variant-numeric:tabular-nums}',
      /* 状态 */
      '.tks-loading{flex:1;color:var(--dsw-alias-label-tertiary);justify-content:center;align-items:center;display:flex;font-size:13px}',
      '.tks-error{flex:1;color:var(--dsw-alias-state-error-primary);justify-content:center;align-items:center;display:flex;font-size:13px;padding:0 20px;text-align:center}'
    ].join('\n');
    if (typeof document !== 'undefined' && document.querySelector('style[data-plugin-css="h-dsh-tokens-stats"]') === null) {
      var tag = document.createElement('style');
      tag.dataset.plugin = 'h-dsh-tokens-stats';
      tag.dataset.pluginCss = 'h-dsh-tokens-stats';
      tag.textContent = css;
      document.head.appendChild(tag);
    }

    // ---------- 工具 ----------
    // 模型堆叠色板：深色模式用亮色、浅色模式用深色（白底可读）
    var MODEL_COLORS_DARK = ['#4d7cfe', '#8b5cf6', '#06b6d4', '#10b981', '#f59e0b', '#ec4899', '#ef4444', '#84cc16', '#a78bfa', '#22d3ee', '#f97316', '#14b8a6'];
    var MODEL_COLORS_LIGHT = ['#3b6ef5', '#7c3aed', '#0891b2', '#059669', '#d97706', '#db2777', '#dc2626', '#65a30d', '#7c5cf0', '#0e7490', '#ea580c', '#0d9488'];
    var RANGES = [
      { key: 'today', label: '当天' },
      { key: '7d', label: '最近7天' },
      { key: '30d', label: '最近30天' },
      { key: 'month', label: '本月' },
      { key: 'halfyear', label: '半年' },
    ];
    function fmtTokens(n) {
      n = n || 0;
      if (n >= 100000000) return (n / 100000000).toFixed(2) + '亿';
      if (n >= 10000) return (n / 10000).toFixed(1) + '万';
      if (n >= 1000) return (n / 1000).toFixed(1) + 'K';
      return String(Math.round(n));
    }
    function fmtFull(n) {
      return (n || 0).toLocaleString('zh-CN');
    }

    // ---------- 入口按钮 ----------
    function TokensEntry(props) {
      var ref = react.useRef(null);
      var _o = react.useState(false);
      var open = _o[0];
      var setOpen = _o[1];
      var wide = !!props.wide;

      react.useEffect(function () {
        var el = ref.current;
        if (!el) return;
        // 当前渲染位置：footerActions（官方 slot 挂载点）→ 移到 settingsArea 与设置按钮并排
        var parent = el.parentElement;
        if (!parent) return;
        var foot = parent.parentElement;
        if (!foot || foot.children.length < 2) return;
        var settingsArea = foot.children[1];
        if (!settingsArea) return;
        var settingsBtn = settingsArea.querySelector('button');
        if (!settingsBtn) return;

        settingsArea.style.display = 'flex';
        settingsArea.style.alignItems = 'center';
        settingsArea.style.gap = '4px';
        // 设置按钮：参与并排、文本居中
        settingsBtn.style.minWidth = '0';
        settingsBtn.style.justifyContent = 'center';
        settingsBtn.style.padding = '6px 4px';
        el.style.minWidth = '0';

        if (wide) {
          settingsArea.style.flexDirection = 'row';
          settingsBtn.style.flex = '1';
          el.style.flex = '1';
        } else {
          settingsArea.style.flexDirection = 'column';
          settingsBtn.style.flex = 'none';
          el.style.flex = 'none';
        }
        settingsArea.insertBefore(el, settingsBtn);

        var mo = new MutationObserver(function () {
          if (!settingsArea.contains(el)) {
            try { settingsArea.insertBefore(el, settingsBtn); } catch (e) { /* ignore */ }
          }
        });
        mo.observe(settingsArea, { childList: true });
        return function () {
          mo.disconnect();
          // 归还节点到官方槽位，避免 React 卸载时找不到节点
          if (el.parentElement !== parent) {
            try { parent.appendChild(el); } catch (e) { /* ignore */ }
          }
        };
      }, [wide]);

      return react.createElement(react.Fragment, null,
        react.createElement('button', {
          ref: ref,
          className: 'tks-entry' + (wide ? '' : ' tks-entry-rail'),
          onClick: function () { setOpen(true); },
          title: 'Tokens 用量统计',
          'aria-label': 'Tokens统计',
        },
          react.createElement('svg', { width: wide ? 15 : 17, height: wide ? 15 : 17, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': true, className: 'tks-entry-icon', style: { flex: 'none' } },
            react.createElement('rect', { x: 1.5, y: 7, width: 3.5, height: 7, rx: 1, fill: 'currentColor' }),
            react.createElement('rect', { x: 6.25, y: 3.5, width: 3.5, height: 10.5, rx: 1, fill: 'currentColor', opacity: 0.75 }),
            react.createElement('rect', { x: 11, y: 1, width: 3.5, height: 13, rx: 1, fill: 'currentColor', opacity: 0.5 })
          ),
          wide ? react.createElement('span', { className: 'tks-entry-label' }, 'Tokens统计') : null
        ),
        react.createElement(TokensModal, { open: open, onClose: function () { setOpen(false); } })
      );
    }

    // ---------- 弹窗 ----------
    function TokensModal(props) {
      var _r = react.useState('today');
      var range = _r[0];
      var setRange = _r[1];
      var _d = react.useState(null);
      var data = _d[0];
      var setData = _d[1];
      var _l = react.useState(false);
      var loading = _l[0];
      var setLoading = _l[1];
      var _e = react.useState(null);
      var err = _e[0];
      var setErr = _e[1];
      var _f = react.useState(0);
      var force = _f[0];
      var setForce = _f[1];
      var seq = react.useRef(0);

      react.useEffect(function () {
        if (!props.open) return;
        var my = ++seq.current;
        setLoading(true);
        setErr(null);
        fetch('/api/tokens-stats/summary?range=' + range)
          .then(function (r) { return r.json(); })
          .then(function (res) {
            if (my !== seq.current) return;
            if (!res || !res.ok) {
              setErr((res && res.error) || '加载失败');
              setData(null);
            } else {
              setData(res);
            }
          })
          .catch(function (e2) {
            if (my !== seq.current) return;
            setErr(String((e2 && e2.message) || e2));
            setData(null);
          })
          .finally(function () {
            if (my === seq.current) setLoading(false);
          });
      }, [props.open, range, force]);

      react.useEffect(function () {
        if (!props.open) return;
        function onKey(e2) { if (e2.key === 'Escape') props.onClose(); }
        document.addEventListener('keydown', onKey);
        return function () { document.removeEventListener('keydown', onKey); };
      }, [props.open]);

      // 主题切换时强制重渲染（深/浅色板切换）
      var _k = react.useState(0);
      var tick = _k[0];
      var setTick = _k[1];
      react.useEffect(function () {
        if (!props.open) return;
        var mo = new MutationObserver(function () { setTick(function (t) { return t + 1; }); });
        mo.observe(document.body, { attributes: true, attributeFilter: ['data-ds-dark-theme'] });
        return function () { mo.disconnect(); };
      }, [props.open]);

      if (!props.open) return null;

      // 模型颜色：按 key 字典序分配，跨范围切换颜色稳定；色板随主题
      var isDark = typeof document !== 'undefined' && document.body.hasAttribute('data-ds-dark-theme');
      var PALETTE = isDark ? MODEL_COLORS_DARK : MODEL_COLORS_LIGHT;
      var modelKeys = [];
      if (data && data.models) {
        modelKeys = data.models.map(function (m) { return m.key; }).sort();
      }
      var colorIdx = {};
      for (var i = 0; i < modelKeys.length; i++) colorIdx[modelKeys[i]] = i;
      function colorOf(key) {
        var idx = colorIdx[key];
        if (idx === undefined) idx = 0;
        return PALETTE[idx % PALETTE.length];
      }

      return react.createElement('div', { className: 'tks-overlay' },
        react.createElement('div', { className: 'tks-mask', onClick: props.onClose }),
        react.createElement('div', { className: 'tks-panel', role: 'dialog', 'aria-label': 'Tokens统计' },
          react.createElement('div', { className: 'tks-header' },
            react.createElement('div', { style: { display: 'flex', alignItems: 'baseline', minWidth: 0 } },
              react.createElement('span', { className: 'tks-title' }, 'Tokens统计'),
              data ? react.createElement('span', { className: 'tks-sub' },
                '扫描 ' + data.sessionCount + ' 个会话日志' + (data.scannedAt ? ' · ' + new Date(data.scannedAt).toLocaleTimeString('zh-CN', { hour12: false }) : '')
              ) : null
            ),
            react.createElement('div', { className: 'tks-actions' },
              react.createElement('button', { className: 'tks-iconbtn', onClick: function () { setForce(force + 1); }, title: '刷新' }, '↻'),
              react.createElement('button', { className: 'tks-iconbtn', onClick: props.onClose, title: '关闭 (Esc)', 'aria-label': '关闭' }, '✕')
            )
          ),
          react.createElement('div', { className: 'tks-body' },
            react.createElement('div', { className: 'tks-ranges' },
              RANGES.map(function (r) {
                return react.createElement('button', {
                  key: r.key,
                  className: 'tks-range' + (r.key === range ? ' tks-range-active' : ''),
                  onClick: function () { setRange(r.key); },
                }, r.label);
              })
            ),
            data ? react.createElement(StatCards, { total: data.total, hitRate: data.hitRate }) : null,
            loading && !data
              ? react.createElement('div', { className: 'tks-loading' }, '统计中…')
              : err
                ? react.createElement('div', { className: 'tks-error' }, '加载失败：' + err)
                : data
                  ? react.createElement(Chart, { buckets: data.buckets, models: data.models, colorOf: colorOf })
                  : null,
            data && data.models && data.models.length > 0
              ? react.createElement(Legend, { models: data.models, colorOf: colorOf })
              : null
          )
        )
      );
    }

    // ---------- 统计卡片（主题自适应配色） ----------
    var CARD_DEFS = [
      { label: '总 token', color: 'var(--tks-cyan)', bg: 'var(--tks-cyan-bg)', bd: 'var(--tks-cyan-bd)' },
      { label: '输入缓存命中', color: 'var(--dsw-alias-state-business-primary)' },
      { label: '输入未命中', color: 'var(--tks-purple)', bg: 'var(--tks-purple-bg)', bd: 'var(--tks-purple-bd)' },
      { label: '输出', color: 'var(--dsw-alias-state-warn-primary)' },
      { label: '缓存命中率', color: 'var(--dsw-alias-state-success-primary)' },
    ];
    function StatCards(props) {
      var total = props.total || {};
      var hitRate = typeof props.hitRate === 'number' ? props.hitRate : 0;
      var items = [
        { label: '总 token', value: fmtTokens(total.input + total.cacheRead + total.cacheWrite + total.output), color: CARD_DEFS[0].color, bg: CARD_DEFS[0].bg, bd: CARD_DEFS[0].bd },
        { label: '输入缓存命中', value: fmtTokens(total.cacheRead), color: CARD_DEFS[1].color },
        { label: '输入未命中', value: fmtTokens(total.input), color: CARD_DEFS[2].color, bg: CARD_DEFS[2].bg, bd: CARD_DEFS[2].bd },
        { label: '输出', value: fmtTokens(total.output), color: CARD_DEFS[3].color },
        { label: '缓存命中率', value: (hitRate * 100).toFixed(1) + '%', color: CARD_DEFS[4].color },
      ];
      return react.createElement('div', { className: 'tks-cards' },
        items.map(function (it) {
          return react.createElement('div', {
            key: it.label,
            className: 'tks-card',
            style: {
              color: it.color,
              background: it.bg || 'color-mix(in srgb, ' + it.color + ' 10%, transparent)',
              borderColor: it.bd || 'color-mix(in srgb, ' + it.color + ' 26%, transparent)',
            },
          },
            react.createElement('div', { className: 'tks-card-value', style: { color: it.color } }, it.value),
            react.createElement('div', { className: 'tks-card-label' }, it.label)
          );
        })
      );
    }

    // ---------- 堆叠柱状图（Y 轴 + 虚线网格 + 全槽位） ----------
    function Chart(props) {
      var buckets = props.buckets || [];
      var models = props.models || [];
      var colorOf = props.colorOf;
      var _t = react.useState(null);
      var tip = _t[0];
      var setTip = _t[1];
      // 实测 plot 容器高度（像素）：网格线、刻度、柱子共用同一高度计算，任何尺寸下精确对齐
      var _ph = react.useState(0);
      var plotH = _ph[0];
      var setPlotH = _ph[1];
      var plotRef = react.useRef(null);

      react.useEffect(function () {
        var el = plotRef.current;
        if (!el) return;
        function measure() { setPlotH(el.clientHeight); }
        measure();
        if (typeof ResizeObserver !== 'undefined') {
          var ro = new ResizeObserver(measure);
          ro.observe(el);
          return function () { ro.disconnect(); };
        }
        return undefined;
      }, []);

      var LABEL_H = 16;
      var barAreaH = Math.max(0, plotH - LABEL_H); // 柱区高度（容器高 - 底部标签行）

      var maxTotal = 1;
      var anyTotal = false;
      for (var i = 0; i < buckets.length; i++) {
        if (buckets[i].total > maxTotal) maxTotal = buckets[i].total;
        if (buckets[i].total > 0) anyTotal = true;
      }
      var n = buckets.length;
      var labelEvery = Math.max(1, Math.ceil(n / 14));
      // 模型 key → 顺序（堆叠段顺序与颜色一致）
      var orderIdx = {};
      for (var j = 0; j < models.length; j++) orderIdx[models[j].key] = j;

      function segsOf(bucket) {
        var arr = (bucket.byModel || []).slice();
        arr.sort(function (a, b) {
          var ia = orderIdx[a.key] === undefined ? 999 : orderIdx[a.key];
          var ib = orderIdx[b.key] === undefined ? 999 : orderIdx[b.key];
          return ia - ib;
        });
        return arr;
      }

      function onEnter(bucket, e) {
        setTip({ x: e.clientX, y: e.clientY, bucket: bucket });
      }
      function onMove(e) {
        if (!tip) return;
        setTip({ x: e.clientX, y: e.clientY, bucket: tip.bucket });
      }
      function onLeave() {
        setTip(null);
      }

      if (!anyTotal) {
        return react.createElement('div', { className: 'tks-chart' },
          react.createElement('div', { className: 'tks-chart-empty' }, '该时间段暂无用量记录')
        );
      }

      // Y 轴 5 档刻度；全部像素坐标（相对 plot 顶部）
      var yTicks = [1, 0.75, 0.5, 0.25, 0].map(function (p) {
        return { pct: p, val: Math.round(maxTotal * p) };
      });
      var lineAt = function (pct) { return Math.round(barAreaH * (1 - pct)) + 'px'; };
      var tickAt = function (pct) { return Math.max(7, Math.round(barAreaH * (1 - pct))) + 'px'; };

      var tipStyle = null;
      if (tip) {
        var TIP_W = 280;
        var TIP_H_EST = 150;
        var x = tip.x + 16;
        if (x + TIP_W > window.innerWidth - 8) x = tip.x - TIP_W - 16;
        var y = tip.y + 14;
        if (y + TIP_H_EST > window.innerHeight - 8) y = tip.y - TIP_H_EST;
        tipStyle = { left: x, top: y };
      }

      return react.createElement('div', { className: 'tks-chart' },
        react.createElement('div', { className: 'tks-chart-body' },
          react.createElement('div', { className: 'tks-yaxis' },
            yTicks.map(function (tk) {
              return react.createElement('div', {
                key: tk.pct,
                className: 'tks-yticks',
                style: { top: tickAt(tk.pct) },
              }, fmtTokens(tk.val));
            })
          ),
          react.createElement('div', { className: 'tks-plot', ref: plotRef },
            yTicks.map(function (tk) {
              return react.createElement('div', {
                key: tk.pct,
                className: 'tks-grid' + (tk.pct === 0 ? ' tks-grid-base' : ''),
                style: { top: lineAt(tk.pct) },
              });
            }),
            react.createElement('div', { className: 'tks-chart-bars', style: { height: plotH + 'px' } },
              buckets.map(function (b, idx) {
                var ratio = maxTotal > 0 ? b.total / maxTotal : 0; // 0~1
                var fillPx = ratio > 0 ? Math.max(2, Math.round(barAreaH * ratio)) : 0;
                var segs = segsOf(b);
                var totalTxt = fmtTokens(b.total);
                return react.createElement('div', {
                  key: b.start,
                  className: 'tks-bar',
                  onMouseEnter: function (e) { onEnter(b, e); },
                  onMouseMove: onMove,
                  onMouseLeave: onLeave,
                },
                  react.createElement('div', { className: 'tks-bar-fill', style: { height: fillPx + 'px' } },
                    segs.map(function (s, si) {
                      var segPx = b.total > 0 && fillPx > 0
                        ? Math.max(1, Math.round((s.input + s.cacheRead + s.cacheWrite + s.output) / b.total * fillPx))
                        : 0;
                      return react.createElement('div', {
                        key: s.key,
                        className: 'tks-bar-seg' + (si === 0 ? ' tks-bar-seg-first' : ''),
                        style: { height: segPx + 'px', background: colorOf(s.key) },
                        title: totalTxt,
                      });
                    })
                  ),
                  react.createElement('div', { className: 'tks-bar-label' },
                    idx % labelEvery === 0 || idx === n - 1 ? b.label : '\u00a0'
                  )
                );
              })
            )
          )
        ),
        tip
          ? react.createElement('div', { className: 'tks-tip', style: tipStyle },
              react.createElement('div', { className: 'tks-tip-title' }, tip.bucket.label + ' · 总用量 ' + fmtTokens(tip.bucket.total) + ' tokens'),
              react.createElement('div', { className: 'tks-tip-total' }, '完整数值 ' + fmtFull(tip.bucket.total)),
              segsOf(tip.bucket).map(function (s) {
                var mk = s.key.split('|');
                var name = mk.length === 2 ? mk[1] : s.key;
                var prov = mk.length === 2 ? mk[0] : '';
                return react.createElement('div', { key: s.key, className: 'tks-tip-row' },
                  react.createElement('span', { className: 'tks-tip-dot', style: { background: colorOf(s.key) } }),
                  react.createElement('span', { className: 'tks-tip-name', title: prov + ' · ' + name }, prov + ' · ' + name),
                  react.createElement('span', { className: 'tks-tip-val' }, fmtTokens(s.input + s.cacheRead + s.cacheWrite + s.output))
                );
              }),
              tip.bucket.byModel && tip.bucket.byModel.length > 0
                ? react.createElement('div', { className: 'tks-tip-detail' },
                    tip.bucket.byModel.map(function (s) {
                      var mk = s.key.split('|');
                      var name = mk.length === 2 ? mk[1] : s.key;
                      return react.createElement('div', { key: s.key },
                        name + '：输入总计 ' + fmtTokens(s.input + s.cacheRead + s.cacheWrite) + '（缓存命中 ' + fmtTokens(s.cacheRead) + ' / 未命中 ' + fmtTokens(s.input) + (s.cacheWrite ? ' / 写缓存 ' + fmtTokens(s.cacheWrite) : '') + '）· 输出 ' + fmtTokens(s.output) + (s.reasoning ? '（含推理 ' + fmtTokens(s.reasoning) + '）' : '')
                      );
                    })
                  )
                : null
            )
          : null
      );
    }

    // ---------- 图例 ----------
    function Legend(props) {
      var models = props.models;
      var colorOf = props.colorOf;
      return react.createElement('div', { className: 'tks-legend' },
        models.map(function (m) {
          return react.createElement('div', { key: m.key, className: 'tks-legend-item' },
            react.createElement('span', { className: 'tks-legend-dot', style: { background: colorOf(m.key) } }),
            react.createElement('span', { className: 'tks-legend-name', title: m.provider + ' · ' + m.model }, m.provider + ' · ' + m.model),
            react.createElement('span', { className: 'tks-legend-val' }, fmtTokens(m.total))
          );
        })
      );
    }

    // ---------- 插件装配 ----------
    var inject = ["slots"];
    function apply(ctx) {
      ctx.slots.inject('sidebar.footer.action', function () {
        return ctx.slots.register(
          { name: 'sidebar.footer.action', id: 'tokens-stats', order: 30 },
          function (props) { return react.createElement(TokensEntry, { wide: props.wide }); }
        );
      });
    }
    exports.apply = apply;
    exports.inject = inject;
    return module.exports;
  }
});
