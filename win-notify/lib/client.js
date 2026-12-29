window.__ModuleLoader__.load({
  id: 'h-dsh-notify',
  factory: (require) => {
    var module = { exports: {} };
    var exports = module.exports;
    Object.defineProperty(exports, Symbol.toStringTag, { value: 'Module' });
    var react = require('react');
    // ---------- CSS ----------
    var css = [
      '.wnot-panel { border: 1px solid rgba(128,128,128,.25); border-radius: 10px; padding: 10px 14px; margin: 4px 0; font-size: 13px; line-height: 1.7; max-width: 420px; }',
      '.wnot-row { display: flex; align-items: center; gap: 8px; margin: 4px 0; flex-wrap: wrap; }',
      '.wnot-label { opacity: .75; min-width: 64px; }',
      '.wnot-btn { cursor: pointer; border: 1px solid rgba(128,128,128,.35); background: transparent; color: inherit; border-radius: 6px; padding: 3px 12px; font-size: 12px; }',
      '.wnot-btn.primary { background: #2f6feb; border-color: #2f6feb; color: #fff; }',
      '.wnot-btn:disabled { opacity: .45; cursor: not-allowed; }',
      '.wnot-select { background: transparent; color: inherit; border: 1px solid rgba(128,128,128,.35); border-radius: 6px; padding: 1px 6px; font-size: 12px; }',
      '.wnot-hint { opacity: .6; font-size: 12px; margin-top: 6px; }',
      '.wnot-note { opacity: .8; font-size: 12px; margin-left: 8px; }',
      '.wnot-badge { font-size: 12px; padding: 0 6px; border-radius: 999px; border: 1px solid rgba(128,128,128,.35); }',
      '.wnot-badge.ok { color: #2f9e44; border-color: rgba(47,158,68,.5); }',
      '.wnot-badge.bad { color: #e03131; border-color: rgba(224,49,49,.5); }',
      '.wnot-banner-host { position: fixed; right: 16px; top: 16px; z-index: 99999; display: flex; flex-direction: column; gap: 8px; max-width: 360px; }',
      '.wnot-banner { position: relative; background: rgba(32,32,36,.96); color: #fff; border: 1px solid rgba(255,255,255,.18); border-radius: 10px; padding: 10px 30px 10px 12px; font-size: 13px; line-height: 1.6; box-shadow: 0 6px 24px rgba(0,0,0,.35); }',
      '.wnot-banner-title { font-weight: 600; margin-bottom: 2px; }',
      '.wnot-banner-body { opacity: .85; white-space: pre-wrap; word-break: break-word; }',
      '.wnot-banner-close { position: absolute; right: 6px; top: 4px; background: transparent; border: 0; color: inherit; opacity: .6; cursor: pointer; font-size: 14px; line-height: 1; }',
      '.dsh-composer-resize { display: flex; align-items: center; justify-content: center; height: 12px; cursor: ns-resize; user-select: none; touch-action: none; margin: 0 auto -3px; position: relative; z-index: 2; }',
      '.dsh-composer-resize:hover .dsh-composer-resize-bar { background: rgba(128,128,128,.55); }',
      '.dsh-composer-resize:active .dsh-composer-resize-bar { background: #2f6feb; }',
      '.dsh-composer-resize-bar { width: 44px; height: 5px; border-radius: 999px; background: rgba(128,128,128,.28); transition: background .15s; }'
    ].join('\n');
    if (typeof document !== 'undefined' && document.querySelector('style[data-plugin-css="h-dsh-notify"]') === null) {
      var tag = document.createElement('style');
      tag.dataset.plugin = 'h-dsh-notify';
      tag.dataset.pluginCss = 'h-dsh-notify';
      tag.textContent = css;
      document.head.appendChild(tag);
    }
    // ---------- 插件 ----------
    // 0.1.5 适配（预防性加固）：'slots' 走 cordis 声明式注入（inject），不再
    // ctx.get('slots') 裸取 —— alpha.3 教训：裸取无等待语义，激活时序一变就
    // 返回 undefined 被静默跳过（设置页开关/拖拽手柄整块消失，无报错）。
    // 2026-12-28（DSH 0.4.0-rc.1）：客户端已无 `timer` 服务，且本插件从未用过 ctx.timer；
    // 继续声明会让注入永远等不齐 → 卡在「waiting for activation」。只等真正用到的 `slots`。
    var inject = ['slots'];
    function apply(ctx) {
      var slots = ctx.slots;
      function httpGet(path) {
        return fetch(path).then(function (r) { return r.json(); });
      }
      function httpPost(path, body) {
        return fetch(path, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: body ? JSON.stringify(body) : undefined
        }).then(function (r) { return r.json(); });
      }

      // ===== ⓪ 渲染器原生通知桥（2026-09-26 C 段实测：permission=granted / onshow / onclick 全通） =====
      // 宿主只决定「何时通知」并入队；这里轮询取走 → new Notification 弹出 → POST 回执。
      // 零外部依赖：不用 PowerShell、不用注册表、不依赖进程 cwd（桌面端 cwd ＝ profile 目录）。
      var STORE_KEY = 'dsh-wnotify-settings-v1';
      var POLL_MS = 1500;
      var POLL_HIDDEN_MS = 3000;
      var VERDICT_MS = 2500;   // 超过此时限仍未 ons how 即按「未上屏」回执（宿主超时 4000ms）
      // 跨插件重载共享：避免 HMR / 重新激活时起出第二条轮询（否则同一条通知弹两次）
      var shared = (typeof window !== 'undefined')
        ? (window.__dshWnotifyShared || (window.__dshWnotifyShared = { seen: {}, order: [], polling: false }))
        : { seen: {}, order: [], polling: false };

      function notifyApi() {
        try { return (typeof Notification === 'function') ? Notification : null } catch (e) { return null; }
      }
      function permState() {
        var N = notifyApi();
        if (!N) return 'unsupported';
        try { return String(N.permission || 'default'); } catch (e) { return 'unknown'; }
      }
      function esc(v) { return String(v === undefined || v === null ? '' : v); }

      // 应用内横幅：系统通知不可用 / 未上屏时的兜底（§4.5 降级链第一级）
      function showBanner(title, body) {
        try {
          var host = document.getElementById('dsh-wnotify-banner-host');
          if (!host) {
            host = document.createElement('div');
            host.id = 'dsh-wnotify-banner-host';
            host.className = 'wnot-banner-host';
            document.body.appendChild(host);
          }
          var card = document.createElement('div');
          card.className = 'wnot-banner';
          var h = document.createElement('div');
          h.className = 'wnot-banner-title';
          h.textContent = esc(title) || 'DSH 通知';
          var b = document.createElement('div');
          b.className = 'wnot-banner-body';
          b.textContent = esc(body);
          var x = document.createElement('button');
          x.className = 'wnot-banner-close';
          x.textContent = '×';
          x.onclick = function () { if (card.parentElement) card.parentElement.removeChild(card); };
          card.appendChild(h);
          if (esc(body)) card.appendChild(b);
          card.appendChild(x);
          host.appendChild(card);
          setTimeout(function () { if (card.parentElement) card.parentElement.removeChild(card); }, 12000);
        } catch (e) { /* 横幅只是兜底，失败不影响轮询 */ }
      }

      function markSeen(id) {
        shared.seen[id] = Date.now();
        shared.order.push(id);
        while (shared.order.length > 200) {
          var old = shared.order.shift();
          delete shared.seen[old];
        }
      }
      function alreadySeen(id) {
        return shared.seen[id] !== undefined && (Date.now() - shared.seen[id]) < 5 * 60 * 1000;
      }
      function ackItem(id, shown, reason) {
        try {
          httpPost('/api/wnotify/ack', { id: id, shown: shown === true, reason: esc(reason) }).catch(function () {});
        } catch (e) { /* ignore */ }
      }
      function reportClient() {
        try {
          httpPost('/api/wnotify/client', { permission: permState(), hasApi: !!notifyApi() }).catch(function () {});
        } catch (e) { /* ignore */ }
      }

      function deliver(item) {
        var id = esc(item && item.id);
        if (!id || alreadySeen(id)) return;
        markSeen(id);
        var title = esc(item.title) || 'DSH';
        var message = esc(item.message);
        var silent = esc(item.sound) === 'None';
        var N = notifyApi();
        var perm = permState();

        if (!N || perm !== 'granted') {
          // 权限不可用 → 直接横幅兜底并如实回执（宿主会据此报「已降级为应用内横幅」）
          showBanner(title, message);
          ackItem(id, false, !N ? 'no-api' : 'permission-' + perm);
          return;
        }

        var n;
        try {
          n = new N(title, { body: message, silent: silent, tag: 'dsh-wnotify-' + id });
        } catch (e) {
          showBanner(title, message);
          ackItem(id, false, 'ctor:' + esc((e && e.message) || e));
          return;
        }
        var shown = false;
        var acked = false;
        function done(ok, reason) {
          if (acked) return;
          acked = true;
          ackItem(id, ok === true && shown === true, reason);
        }
        try {
          n.onshow = function () { shown = true; done(true, 'onshow'); };
          n.onerror = function (ev) {
            if (shown) return;
            showBanner(title, message);
            done(false, 'error:' + esc((ev && ev.type) || ''));
          };
          n.onclick = function () {
            // 渲染器自聚焦抢不到前台（2026-09-26 实测：hasFocus 仍 false、visibility=hidden），
            // 而 window.dshDesktop 暴露面里没有聚焦能力 ⇒ 交给宿主用 Win32 抬窗口 + 抢前台。
            try { window.focus(); } catch (e) { /* ignore */ }
            var focused = false;
            try { focused = document.hasFocus() === true; } catch (e) { focused = false; }
            if (!focused) { try { httpPost('/api/wnotify/focus', { id: id }).catch(function () {}); } catch (e) { /* ignore */ } }
            try { n.close(); } catch (e) { /* ignore */ }
          };
          n.onclose = function () { if (shown) done(true, 'onshow+close'); };
        } catch (e) { /* ignore */ }
        setTimeout(function () {
          if (acked) return;
          if (!shown) showBanner(title, message);
          done(false, shown ? 'onshow-late' : 'no-onshow');
        }, VERDICT_MS);
      }

      function pollOnce() {
        httpGet('/api/wnotify/pending').then(function (res) {
          var items = (res && res.items) || [];
          for (var i = 0; i < items.length; i++) deliver(items[i]);
          reportClient();
        }).catch(function () { /* 宿主未就绪：静默重试 */ });
      }

      function startBridge() {
        if (shared.polling) return;
        shared.polling = true;
        (function loop() {
          pollOnce();
          var hidden = false;
          try { hidden = document.visibilityState === 'hidden'; } catch (e) { /* ignore */ }
          setTimeout(loop, hidden ? POLL_HIDDEN_MS : POLL_MS);
        })();
        // 权限变化时立即上报（用户在设置页点了「请求权限」）；共享标记防重复挂监听
        if (!shared.visHooked) {
          shared.visHooked = true;
          try {
            document.addEventListener('visibilitychange', function () { reportClient(); });
          } catch (e) { /* ignore */ }
        }
      }
      startBridge();

      // ===== ① 设置页「系统通知」 =====
      function NotifyPanel() {
        var _s = react.useState(null);
        var st = _s[0];
        var setSt = _s[1];
        var _n = react.useState(null);
        var note = _n[0];
        var setNote = _n[1];
        var _p = react.useState(permState());
        var perm = _p[0];
        var setPerm = _p[1];
        var _l = react.useState(null);
        var localNote = _l[0];
        var setLocalNote = _l[1];
        react.useEffect(function () {
          // 宿主状态是内存态：从 localStorage 恢复并推回宿主（重启后设置不丢）
          var saved = null;
          try { saved = window.localStorage.getItem(STORE_KEY); } catch (e) { saved = null; }
          var restored = null;
          if (saved) { try { restored = JSON.parse(saved); } catch (e) { restored = null; } }
          if (restored && typeof restored === 'object') {
            httpPost('/api/wnotify/state', restored).then(setSt).catch(function () { httpGet('/api/wnotify/state').then(setSt).catch(function () {}); });
          } else {
            httpGet('/api/wnotify/state').then(setSt).catch(function (e) { console.error(e); });
          }
          setPerm(permState());
          reportClient();
        }, []);
        if (!st) return react.createElement('div', { className: 'wnot-panel' }, '系统通知插件加载中…');
        function persist(s) {
          try {
            window.localStorage.setItem(STORE_KEY, JSON.stringify({
              enabled: s.enabled, auto: s.auto, ask: s.ask, approval: s.approval, error: s.error, sound: s.sound, legacy: s.legacy, focus: s.focus
            }));
          } catch (e) { /* ignore */ }
        }
        function patch(p) {
          httpPost('/api/wnotify/state', p).then(function (s) { setSt(s); persist(s); }).catch(function (e) { console.error(e); });
        }
        function test() {
          setNote('发送中…');
          httpPost('/api/wnotify/test', {}).then(function (res) {
            setNote(res && res.sent ? '已发送 ✅ ' + ((res && res.note) || '') : '失败 ❌ ' + ((res && res.note) || ''));
          }).catch(function (e) {
            setNote('失败 ❌ ' + String(e));
          });
        }
        // 本地测试：不经过宿主，直接在渲染器弹一条（诊断「渲染器这一层通不通」）
        function localTest() {
          var N = notifyApi();
          if (!N) { setLocalNote('此环境不支持 Notification API'); return; }
          var got = false;
          setLocalNote('已发出，看屏幕右下角…');
          try {
            var n = new N('DSH 本地测试', { body: '这条不经过宿主，纯渲染器弹出' });
            n.onshow = function () { got = true; setLocalNote('已上屏 ✅'); };
            n.onerror = function () { setLocalNote('未上屏 ❌（onerror）'); };
          } catch (e) {
            setLocalNote('失败 ❌ ' + String((e && e.message) || e));
            return;
          }
          setTimeout(function () { if (!got) setLocalNote('2.5 秒内未见上屏 ❌（查专注助手/勿扰、系统通知开关）'); }, 2500);
        }
        function askPerm() {
          var N = notifyApi();
          if (!N) { setLocalNote('此环境不支持 Notification API'); return; }
          try {
            var r = N.requestPermission();
            if (r && typeof r.then === 'function') {
              r.then(function (v) { setPerm(String(v)); setLocalNote('权限：' + String(v)); reportClient(); })
                .catch(function (e) { setLocalNote('请求失败：' + String((e && e.message) || e)); });
            } else {
              setPerm(permState());
              setLocalNote('权限：' + permState());
              reportClient();
            }
          } catch (e) {
            setLocalNote('请求失败：' + String((e && e.message) || e));
          }
        }
        var permOk = perm === 'granted';
        var clientSeen = !!(st.client && st.client.seen);
        return react.createElement('div', { className: 'wnot-panel' },
          react.createElement('div', { className: 'wnot-row' },
            react.createElement('span', { className: 'wnot-label' }, '系统通知'),
            react.createElement('input', {
              type: 'checkbox', checked: !!st.enabled,
              onChange: function (e) { patch({ enabled: e.target.checked }); }
            }),
            react.createElement('span', null, st.enabled ? '已开启' : '已关闭')
          ),
          react.createElement('div', { className: 'wnot-row' },
            react.createElement('span', { className: 'wnot-label' }, '通知权限'),
            react.createElement('span', { className: 'wnot-badge' + (permOk ? ' ok' : ' bad') }, perm),
            react.createElement('span', { className: 'wnot-badge' + (clientSeen ? ' ok' : '') },
              clientSeen ? '渲染器已连接' : '渲染器未上报'),
            permOk ? null : react.createElement('button', { className: 'wnot-btn', onClick: askPerm }, '请求权限')
          ),
          react.createElement('div', { className: 'wnot-row' },
            react.createElement('span', { className: 'wnot-label' }, '自动模式'),
            react.createElement('input', {
              type: 'checkbox', checked: !!st.auto, disabled: !st.enabled,
              onChange: function (e) { patch({ auto: e.target.checked }); }
            }),
            react.createElement('span', null, st.auto ? '每轮任务结束自动弹' : '仅模型主动调用时弹')
          ),
          react.createElement('div', { className: 'wnot-row' },
            react.createElement('span', { className: 'wnot-label' }, '提问提醒'),
            react.createElement('input', {
              type: 'checkbox', checked: !!st.ask, disabled: !st.enabled,
              onChange: function (e) { patch({ ask: e.target.checked }); }
            }),
            react.createElement('span', null, st.ask ? 'AI 提问时弹' : 'AI 提问时不弹')
          ),
          react.createElement('div', { className: 'wnot-row' },
            react.createElement('span', { className: 'wnot-label' }, '权限提醒'),
            react.createElement('input', {
              type: 'checkbox', checked: !!st.approval, disabled: !st.enabled,
              onChange: function (e) { patch({ approval: e.target.checked }); }
            }),
            react.createElement('span', null, st.approval ? '申请权限时弹' : '申请权限时不弹')
          ),
          react.createElement('div', { className: 'wnot-row' },
            react.createElement('span', { className: 'wnot-label' }, '出错提醒'),
            react.createElement('input', {
              type: 'checkbox', checked: !!st.error, disabled: !st.enabled,
              onChange: function (e) { patch({ error: e.target.checked }); }
            }),
            react.createElement('span', null, st.error ? '任务出错时弹' : '任务出错时不弹')
          ),
          react.createElement('div', { className: 'wnot-row' },
            react.createElement('span', { className: 'wnot-label' }, '音效'),
            react.createElement('select', {
              value: st.sound || 'Default', disabled: !st.enabled,
              onChange: function (e) { patch({ sound: e.target.value }); }
            },
              ['Default', 'Reminder', 'Mail', 'Alarm', 'None'].map(function (s) {
                return react.createElement('option', { key: s, value: s }, s);
              })
            )
          ),
          react.createElement('div', { className: 'wnot-row' },
            react.createElement('span', { className: 'wnot-label' }, '旧通道兜底'),
            react.createElement('input', {
              type: 'checkbox', checked: !!st.legacy, disabled: !st.enabled,
              onChange: function (e) { patch({ legacy: e.target.checked }); }
            }),
            react.createElement('span', null, st.legacy ? '窗口关闭后用 PowerShell 补发（只能气球降级）' : '关闭（推荐）')
          ),
          react.createElement('div', { className: 'wnot-row' },
            react.createElement('span', { className: 'wnot-label' }, '点击聚焦'),
            react.createElement('input', {
              type: 'checkbox', checked: st.focus !== false, disabled: !st.enabled,
              onChange: function (e) { patch({ focus: e.target.checked }); }
            }),
            react.createElement('span', null, st.focus !== false ? '点通知时把窗口调到最前（宿主侧 Win32）' : '点通知不调窗口')
          ),
          react.createElement('div', { className: 'wnot-row' },
            react.createElement('button', { className: 'wnot-btn primary', onClick: test, disabled: !st.enabled },
              st.enabled ? '🔔 测试通知' : '系统通知已关闭'),
            react.createElement('button', { className: 'wnot-btn', onClick: localTest }, '本地测试'),
            note ? react.createElement('span', { className: 'wnot-note' }, note) : null,
            localNote ? react.createElement('span', { className: 'wnot-note' }, localNote) : null
          ),
          react.createElement('div', { className: 'wnot-hint' },
            '任务真正完成时我会调用 win_notify 弹系统通知；自动模式开启时每轮对话结束也会自动弹（30 秒内不重复）；任务出错、被长度截断、被阻塞时会即时弹（同一错误码 5 秒内不重复）；提问/权限提醒开启时，我向你提问、或任何插件弹出确认卡片（如出图前的型号确认）、或申请权限，都会即时弹通知（5 秒内不重复）。',
            react.createElement('br', null),
            '通知由客户端界面（渲染器）用系统原生通知弹出，点通知可回到 DeepSeek Harness 窗口；设置已持久化（localStorage），重启后自动恢复。',
            st.enabled && st.error ? '' : ''
          ),
          react.createElement('div', { className: 'wnot-hint' },
            '诊断：权限 ' + perm + '；客户端上报 ' + (clientSeen ? '正常' : '未见') + '（' + esc(st.client && st.client.permission) + '）；待发 ' + esc(st.pending) + ' 条；'
            + '累计 入队 ' + esc(st.stats && st.stats.queued) + ' / 已上屏 ' + esc(st.stats && st.stats.acked) + ' / 未上屏 ' + esc(st.stats && st.stats.failed)
            + ' / 超时 ' + esc(st.stats && st.stats.timeouts) + ' / 旧通道 ' + esc(st.stats && st.stats.legacy) + '。'
            + ' 点击聚焦：' + (st.focusLast && st.focusLast.at ? ((st.focusLast.ok ? '✅ ' : '❌ ') + esc(st.focusLast.note) + '（IL=' + esc(st.focusLast.il) + '，' + esc(st.focusLast.ms) + 'ms）') : '未测试')
          )
        );
      }
      slots.inject('settings.section', function () {
        return slots.register(
          { name: 'settings.section', id: 'win-notify', label: '系统通知', order: 30 },
          function (props) { return react.createElement(NotifyPanel); }
        );
      });
      // ===== ② 输入栏拖拽手柄：向上拉扩大输入区，双击恢复 =====
      function ResizeHandle() {
        var barRef = react.useRef(null);
        react.useEffect(function () {
          var el = barRef.current;
          if (!el) return;
          var active = false;
          var startY = 0;
          var startH = 0;
          var maxH = 600;
          var scrollEl = null;
          function findScroll() {
            var node = el;
            for (var i = 0; i < 8 && node; i++) {
              var card = node.querySelector('[data-composer-card]');
              if (card) return card.querySelector('[data-input-scroll]');
              node = node.parentElement;
            }
            return null;
          }
          function onDown(e) {
            scrollEl = findScroll();
            if (!scrollEl) return;
            active = true;
            startY = e.clientY;
            startH = scrollEl.getBoundingClientRect().height;
            maxH = Math.round(window.innerHeight * 0.8);
            scrollEl.style.flex = 'none';
            scrollEl.style.height = startH + 'px';
            e.preventDefault();
            if (el.setPointerCapture) { try { el.setPointerCapture(e.pointerId); } catch (err) {} }
          }
          function onMove(e) {
            if (!active || !scrollEl) return;
            var delta = startY - e.clientY;
            var h = Math.round(Math.min(Math.max(88, startH + delta), maxH));
            scrollEl.style.height = h + 'px';
          }
          function onUp(e) {
            if (!active) return;
            active = false;
            if (el.releasePointerCapture) { try { el.releasePointerCapture(e.pointerId); } catch (err) {} }
          }
          function onDbl() {
            if (!scrollEl) scrollEl = findScroll();
            if (scrollEl) {
              scrollEl.style.height = '';
              scrollEl.style.flex = '';
            }
          }
          el.addEventListener('pointerdown', onDown);
          el.addEventListener('pointermove', onMove);
          el.addEventListener('pointerup', onUp);
          el.addEventListener('pointercancel', onUp);
          el.addEventListener('dblclick', onDbl);
          return function () {
            el.removeEventListener('pointerdown', onDown);
            el.removeEventListener('pointermove', onMove);
            el.removeEventListener('pointerup', onUp);
            el.removeEventListener('pointercancel', onUp);
            el.removeEventListener('dblclick', onDbl);
          };
        }, []);
        return react.createElement('div', {
          ref: barRef,
          className: 'dsh-composer-resize',
          title: '向上拖动扩大输入区；双击恢复自动高度',
          'aria-label': '调整输入区高度'
        },
          react.createElement('div', { className: 'dsh-composer-resize-bar' })
        );
      }
      slots.inject('conversation.input.dock', function () {
        return slots.register(
          { name: 'conversation.input.dock', id: 'composer-resize', order: 30 },
          function (props) { return react.createElement(ResizeHandle); }
        );
      });
    }
    exports.apply = apply;
    exports.inject = inject;
    return module.exports;
  }
});
