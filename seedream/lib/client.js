// h-dsh-seedream - client half。
//
// 职责：把 seedream_draw 的调用渲染成专用卡片（keyed slot `tool.call.toolview`，
// key 必须与 wire 工具名逐字相同）。
//
// ⚠⚠ 2026-09-15 Phase 1 验收**证伪了原设计假设**（用户目检：「没看到图，卡片里只有路径等文字」）：
//   原来以为「图由 host 的 output.render 返回 image 块，平台会自己渲染出来，卡片一行都不用改」。
//   **不对**。平台那套图片画廊是内置 `tool.call.toolview` 那条**通用行**（client-ui-tool）声明的
//   `tool.call.images` 子槽渲染的；而 `tool.call.images` 是 **single 子槽，只允许一个 entry 声明**
//   （官方契约原文，已被 shipped 的 `read_image` 占用）⇒
//   ① 本卡**不能**再声明它（否则加载期抛错）；
//   ② 我们的 key 顶掉了通用行 ⇒ **通用行的图片画廊不再为 seedream_draw 渲染**。
//   结论：**图必须由本卡片自己用 owner props 里的 `loadImage` 画**。
//
// 官方依据（本机镜像，非推断）：
//   - `dsh-cordis-client-runner\lib\client.js:4508` 的 `ToolCallOwnerProps`：owner 自带
//     `block` / `openFile` / `cwd` / `home` / `loadImage: MessageImageLoader`；
//   - `dsh-client-ui-tool\lib\client.js:1454-1479`：owner 对象就是这几个字段，直接交给 keyed 注册者；
//   - `dsh-client-ui-attachment\lib\client.js:814-826`：`load(attachment)` 返回 Promise<url>，
//     `load.peek(attachment)` 是同步缓存；**URL 只能由 loadImage 给，禁手写 <img src>**。
//
// Phase 2 打磨（2026-09-15）：单图走大图、**组图走 tile 网格**、点图开**灯箱**（点背景 / Esc 关闭）。
//
// 2026-09-18：工具名与卡片 key 不变（仍是 wire 名 `seedream_draw`），但一个工具后面挂了两个后端
//   （Seedream / 千问）。卡片只多做一件事：按 args.model 前缀判断品牌，把标题与图片 alt 写成
//   「千问 出图」或「Seedream 出图」；回放数据里多一个 `confirmed`（参数是否经用户弹窗确认）。
//
// 热更新纪律（重要）：改本文件**不必重启、也不用手动刷新**——
//   `dsh-client-hmr`（`dsh-web-app` 补丁里**常挂**、无 disabled）每 500ms stat 轮询每个 bundle，
//   发现变化就 `ctx.clientModules.rebuilt(id)` → `/plugins/events` SSE → 浏览器侧**原地换掉本插件**。
//   依据：`dsh-client-hmr\README.zh.md:12/62/66`、`lib\index.js:46-113`（stat 轮询 + rehash + rebuilt）。
//   （host 侧 `lib/index.js` 的改动不在此列，那条要靠 cordis `hmr` 行或重启。）
//
// 回退纪律（官方要求）：本地校验 wire 值，格式错误/取不到就降级显示，绝不抛错。

window.__ModuleLoader__.load({
  id: 'h-dsh-seedream',
  factory: (require) => {
    var module = { exports: {} }
    var exports = module.exports
    Object.defineProperty(exports, Symbol.toStringTag, { value: 'Module' })
    var react = require('react')

    // ---------- CSS ----------
    var css = [
      '.sd-card { border: 1px solid rgba(128,128,128,.28); border-radius: 10px; padding: 10px 14px; margin: 4px 0; font-size: 13px; line-height: 1.7; }',
      '.sd-head { display: flex; align-items: center; gap: 8px; font-weight: 600; }',
      '.sd-run { color: #b8860b; }',
      '.sd-err { color: #e5484d; }',
      '.sd-kv { display: flex; gap: 8px; flex-wrap: wrap; align-items: baseline; }',
      '.sd-k { opacity: .6; min-width: 52px; flex: none; }',
      '.sd-prompt { word-break: break-word; }',
      '.sd-note { opacity: .75; font-size: 12px; margin-top: 6px; color: #b8860b; }',
      '.sd-hint { opacity: .6; font-size: 12px; margin-top: 6px; }',
      '.sd-files { margin-top: 4px; }',
      '.sd-path { font-family: ui-monospace, Consolas, monospace; font-size: 12px; word-break: break-all; }',
      '.sd-imgs { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 8px; }',
      '.sd-img { border-radius: 8px; cursor: zoom-in; background: rgba(128,128,128,.08); display: block; }',
      '.sd-img-single { max-width: 100%; max-height: 420px; }',
      '.sd-img-tile { width: 176px; height: 176px; object-fit: cover; }',
      '.sd-img-loading, .sd-img-err { opacity: .6; font-size: 12px; margin-top: 6px; }',
      '.sd-lightbox { position: fixed; inset: 0; z-index: 9999; background: rgba(0,0,0,.78); display: flex; align-items: center; justify-content: center; padding: 24px; cursor: zoom-out; }',
      '.sd-lightbox-img { max-width: 92vw; max-height: 92vh; border-radius: 6px; box-shadow: 0 12px 48px rgba(0,0,0,.5); }',
      '.sd-lightbox-hint { position: absolute; bottom: 14px; left: 0; right: 0; text-align: center; color: #fff; opacity: .7; font-size: 12px; }'
    ].join('\n')
    if (typeof document !== 'undefined' && document.querySelector('style[data-plugin-css="h-dsh-seedream"]') === null) {
      var tag = document.createElement('style')
      tag.dataset.plugin = 'h-dsh-seedream'
      tag.dataset.pluginCss = 'h-dsh-seedream'
      tag.textContent = css
      document.head.appendChild(tag)
    }

    // ---------- 纯函数：从冻结的调用切片取数据（绝不抛错） ----------
    // 运行中 = RunningToolCall（无 kind）；已结算 = ToolResultNode（kind: 'tool-result'）。
    function parseArgs(block) {
      var raw = ('kind' in block) ? (block.call && block.call.argsRaw) : block.argsRaw
      if (typeof raw !== 'string' || raw === '') return null
      try {
        var v = JSON.parse(raw)
        return (typeof v === 'object' && v !== null && !Array.isArray(v)) ? v : null
      } catch (e) { return null }
    }

    // 卡片回放数据来自 host 的 presentationMeta，持久化在 result.meta 上。
    function readMeta(block) {
      if (!('kind' in block)) return null
      var m = block.meta
      return (typeof m === 'object' && m !== null && !Array.isArray(m)) ? m : null
    }

    /**
     * 从**已结算**结果的 model-facing content 里取图片附件引用。
     * 与内置 read_image 的取法同源（client-ui-tool 的 imageReferences(block.content)）。
     * 运行中没有 content ⇒ 返回空数组（不会画占位图）。
     */
    function imageRefs(block) {
      if (!('kind' in block) || block.isError === true) return []
      var blocks = block.content
      if (!Array.isArray(blocks)) return []
      var out = []
      for (var i = 0; i < blocks.length; i += 1) {
        var b = blocks[i]
        if (b && b.type === 'image' && b.attachment && typeof b.attachment.attachmentId === 'string') {
          out.push(b.attachment)
        }
      }
      return out
    }

    function humanBytes(n) {
      if (typeof n !== 'number' || !isFinite(n) || n <= 0) return '体积未知'
      if (n < 1024) return n + ' B'
      if (n < 1048576) return (n / 1024).toFixed(1) + ' KB'
      return (n / 1048576).toFixed(2) + ' MB'
    }

    function row(key, label, value) {
      return react.createElement('div', { className: 'sd-kv', key: key },
        react.createElement('span', { className: 'sd-k' }, label),
        value
      )
    }

    /** 灯箱：点背景 / 按 Esc 关闭（无 window 的环境里自动跳过按键绑定）。 */
    function SeedreamLightbox(props) {
      var onClose = props.onClose
      react.useEffect(function () {
        if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') return undefined
        var onKey = function (e) { if (e && (e.key === 'Escape' || e.keyCode === 27)) onClose() }
        window.addEventListener('keydown', onKey)
        return function () { if (typeof window.removeEventListener === 'function') window.removeEventListener('keydown', onKey) }
      }, [onClose])
      return react.createElement('div', { className: 'sd-lightbox', onClick: onClose },
        react.createElement('img', { className: 'sd-lightbox-img', src: props.src, alt: props.alt || '出图' }),
        react.createElement('div', { className: 'sd-lightbox-hint' }, '点击任意处 / Esc 关闭')
      )
    }

    /**
     * 一张图：URL 只能来自 loadImage（会话授权），
     * 用法照官方 MessageImage（dsh-client-ui-attachment\lib\client.js:814-826）：
     * 先 peek 同步缓存，再 await load；失败降级为文字提示（图已落盘，路径在下方）。
     * 点击开灯箱（官方那套 ImageLightbox 是内置私有组件，这里自绘一个等价的）。
     */
    function SeedreamImage(props) {
      var image = props.image
      var load = props.load
      var variant = props.variant === 'tile' ? 'tile' : 'single'
      var alt = props.alt || '出图'

      var srcState = react.useState(null)
      var src = srcState[0]
      var setSrc = srcState[1]
      var errState = react.useState(false)
      var failed = errState[0]
      var setFailed = errState[1]
      var openState = react.useState(false)
      var open = openState[0]
      var setOpen = openState[1]

      react.useEffect(function () {
        if (typeof load !== 'function') return undefined
        var live = true
        try { if (typeof load.peek === 'function') setSrc(load.peek(image) || null) } catch (e) { /* 缓存未命中 */ }
        load(image).then(function (url) {
          if (live) setSrc(url)
        }).catch(function () {
          if (live) setFailed(true)
        })
        return function () { live = false }
      }, [image, load])

      if (typeof load !== 'function') {
        return react.createElement('div', { className: 'sd-img-err' }, '客户端未提供 loadImage，图未内嵌（文件已落盘）')
      }
      if (failed) {
        return react.createElement('div', { className: 'sd-img-err' }, '图片加载失败（文件已落盘，可用下方路径打开）')
      }
      if (src === null) {
        return react.createElement('div', { className: 'sd-img-loading' }, '图片加载中…')
      }
      var img = react.createElement('img', {
        className: 'sd-img sd-img-' + variant,
        src: src,
        alt: alt,
        title: '点击放大',
        onClick: function () { setOpen(true) },
      })
      if (!open) return img
      return react.createElement('div', null, img,
        react.createElement(SeedreamLightbox, { src: src, alt: alt, onClose: function () { setOpen(false) } }))
    }

    /**
     * 模型族 → 展示品牌。
     * 2026-09-18 起同一个工具（seedream_draw）带两个后端：qwen-* 走阿里云百炼千问，其余走火山方舟 Seedream。
     * 2026-12-14 起加第三个后端：minimax-* 走 MiniMax 开放平台（MiniMax-H3-Image）。
     */
    function brandOf(model) {
      if (typeof model !== 'string') return 'Seedream'
      if (model.indexOf('qwen') === 0) return '千问'
      if (model.indexOf('minimax') === 0) return 'MiniMax'
      return 'Seedream'
    }

    function SeedreamCard(props) {
      var block = props.block
      var args = parseArgs(block) || {}
      var settled = ('kind' in block)
      var failed = settled && block.isError === true
      var meta = readMeta(block)
      var refs = imageRefs(block)
      var rows = []

      // 展示值优先用**已结算结果**里的实际执行值：出图前那次弹窗可能把型号/分辨率/张数改掉了
      // （args 只是请求值）——卡片照 args 显示就会"说谎"。运行中尚无结果，才回落到请求值。
      var shownModel = (settled && meta && typeof meta.model === 'string' && meta.model) ? meta.model : args.model
      var shownSize = (settled && meta && typeof meta.size === 'string' && meta.size) ? meta.size : args.size
      var shownN = (settled && meta && typeof meta.n === 'number') ? meta.n
        : (args.n === undefined ? 1 : args.n)
      var brand = brandOf(shownModel)

      // 状态头
      var head
      if (failed) head = react.createElement('div', { className: 'sd-head sd-err', key: 'h' }, '出图失败')
      else if (!settled) head = react.createElement('div', { className: 'sd-head sd-run', key: 'h' }, '出图中…（' + brand + '）')
      else head = react.createElement('div', { className: 'sd-head', key: 'h' }, brand + ' 出图')
      rows.push(head)

      // 参数摘要
      rows.push(row('prompt', '提示词', react.createElement('span', { className: 'sd-prompt' },
        String(args.prompt || '（取不到参数）'))))
      rows.push(row('model', '参数', react.createElement('span', null,
        String(shownModel || 'lite（默认）') + ' · ' + String(shownSize || '2K（默认）')
        + ' · ' + String(shownN) + ' 张'
        + (args.refImages && args.refImages.length ? ' · 参考图 ' + args.refImages.length + ' 张' : ''))))

      // 结果
      if (meta && meta.error) {
        rows.push(react.createElement('div', { className: 'sd-err', key: 'err' }, String(meta.error)))
      } else if (settled && meta && Array.isArray(meta.files) && meta.files.length > 0) {
        rows.push(row('sum', '结果', react.createElement('span', null,
          String(meta.n === undefined ? meta.files.length : meta.n) + ' 张 · 用时 '
          + (typeof meta.elapsedMs === 'number' ? (meta.elapsedMs / 1000).toFixed(1) + 's' : '—')
          + (meta.confirmed === true ? ' · 参数已确认' : ''))))
        var list = []
        for (var i = 0; i < meta.files.length; i += 1) {
          var f = meta.files[i]
          if (typeof f !== 'object' || f === null) continue
          list.push(react.createElement('div', { className: 'sd-path', key: 'f' + i },
            String(f.path) + '（' + String(f.width) + '×' + String(f.height) + '，' + humanBytes(f.bytes) + '）'))
        }
        if (list.length > 0) {
          rows.push(react.createElement('div', { className: 'sd-files', key: 'files' },
            react.createElement('span', { className: 'sd-k' }, '文件'), list))
        }
        if (meta.note) {
          rows.push(react.createElement('div', { className: 'sd-note', key: 'note' }, String(meta.note)))
        }
      } else if (settled) {
        rows.push(react.createElement('div', { className: 'sd-hint', key: 'nometa' },
          '已结算，但回放数据取不到（回放旧结果时属预期）'))
      }

      // 图片（卡片自己画；见文件头说明为什么不是平台画）。1 张走大图，多张走 tile 网格。
      if (refs.length > 0) {
        var variant = refs.length === 1 ? 'single' : 'tile'
        var imgs = []
        for (var k = 0; k < refs.length; k += 1) {
          imgs.push(react.createElement(SeedreamImage, {
            key: 'img' + k,
            image: refs[k],
            load: props.loadImage,
            variant: variant,
            alt: brand + ' 出图',
          }))
        }
        rows.push(react.createElement('div', { className: 'sd-imgs', 'data-count': refs.length, key: 'imgs' }, imgs))
      }
      if (settled && !failed && refs.length === 0 && meta && Array.isArray(meta.files) && meta.files.length > 0) {
        rows.push(react.createElement('div', { className: 'sd-hint', key: 'noimg' },
          '本次卡片没拿到图片引用（附件未落库时会这样；图已落盘，路径见上）'))
      }

      return react.createElement('div', { className: 'sd-card', 'data-tool': String(props.toolName || '') }, rows)
    }

    // 0.1.5 声明式注入：slots 走 inject（裸 ctx.get('slots') 无等待语义，时序一变会静默跳过）。
    var inject = ['slots']

    function apply(ctx) {
      var slots = ctx.slots
      if (slots === undefined) {
        console.error('[h-dsh-seedream] slots 服务缺失，卡片无法注册')
        return
      }
      slots.inject('tool.call.toolview', function () {
        return slots.register(
          // key 必须与 wire 工具名**逐字相同**，否则静默不渲染。
          // ⚠ 这里**不能**加 `children: { 'tool.call.images': … }`：single 子槽已被 read_image 占用，
          //   第二个声明者在加载期抛错（图片由本卡自绘，见文件头）。
          { name: 'tool.call.toolview', key: 'seedream_draw' },
          SeedreamCard
        )
      })
    }

    exports.apply = apply
    exports.inject = inject
    return module.exports
  }
})
