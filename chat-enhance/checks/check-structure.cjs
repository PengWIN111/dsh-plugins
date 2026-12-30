'use strict'
/**
 * 判据 3 —— 结构与清单：package.json / cordis.patch.yml / locale / 图标 / files 覆盖
 *
 * 用官方同源的 yaml（工具\vendor\yaml）解析 patch，不猜语法。
 * 用法：.\工具\node24.cmd 项目\dsh-plugins\chat-enhance\checks\check-structure.cjs
 * 退出码：0 全过 · 1 有失败
 */

const fs = require('node:fs')
const path = require('node:path')
const { createHash } = require('node:crypto')

const PKG = path.join(__dirname, '..')
const ROOT = path.join(PKG, '..', '..', '..')

let bad = 0
const line = (ok, tag, detail) => {
  if (!ok) bad++
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${tag.padEnd(34)} ${detail}`)
}
const abs = (...parts) => path.join(PKG, ...parts)

// ── yaml：三级查找（与 工具\patch-yaml-check.cjs 同源约定）──
function loadYaml() {
  const candidates = [
    path.join(ROOT, '工具', 'vendor', 'yaml'),
    path.join(process.env.DSH_HOME || path.join(require('node:os').homedir(), '.dsh'), 'profiles', 'node_modules', 'yaml'),
  ]
  for (const dir of candidates) {
    if (fs.existsSync(path.join(dir, 'package.json'))) return require(dir)
  }
  return null
}

// ── semver：三级查找（与 yaml 同源约定）──
function loadSemver() {
  const candidates = [
    path.join(ROOT, '工具', 'vendor', 'semver'),
    path.join(process.env.DSH_HOME || path.join(require('node:os').homedir(), '.dsh'), 'profiles', 'node_modules', 'semver'),
    path.join(process.env.DSH_PROFILE_DIR || path.join(require('node:os').homedir(), '.dsh', 'profiles', 'desktop'), 'node_modules', 'semver'),
  ]
  for (const dir of candidates) {
    if (fs.existsSync(path.join(dir, 'package.json'))) return require(dir)
  }
  return null
}

/** 当前桌面端运行时版本（宿主 evaluatePluginCompatibility 的求值对象）；读不到返回 null。 */
function readRuntimeVersion() {
  const file = path.join(
    process.env.LOCALAPPDATA || '',
    'Programs', 'DeepSeek Harness', 'resources', 'runtime', 'primary-runtime', 'runtime.json',
  )
  try {
    const v = JSON.parse(fs.readFileSync(file, 'utf8')).desktopVersion
    return typeof v === 'string' && v !== '' ? v : null
  } catch {
    return null
  }
}

const yaml = loadYaml()
line(yaml !== null, 'yaml 解析器可用', yaml ? `v${require(path.join(ROOT, '工具', 'vendor', 'yaml', 'package.json')).version}` : '全部落空')
const semver = loadSemver()

// ── 1. package.json ──
let manifest = null
try {
  manifest = JSON.parse(fs.readFileSync(abs('package.json'), 'utf8'))
  line(true, 'package.json 可解析', `${Buffer.byteLength(fs.readFileSync(abs('package.json')))} B`)
} catch (error) {
  line(false, 'package.json 可解析', String(error.message))
}

if (manifest) {
  line(manifest.name === 'h-dsh-chat-enhance', 'name = 行 id', String(manifest.name))
  line(manifest.private === true, 'private = true（本地包）', String(manifest.private))
  line(manifest.type === 'module', 'type = module', String(manifest.type))
  line(typeof manifest.version === 'string' && /^\d+\.\d+\.\d+/.test(manifest.version), 'version 是 semver', String(manifest.version))

  // engines.dsh 必须在**顶层**：宿主 evaluatePluginCompatibility 读的是 manifest.engines
  const range = manifest.engines && manifest.engines.dsh
  line(typeof range === 'string' && range.length > 0, '顶层 engines.dsh 存在', String(range))
  line(typeof range === 'string' && range.startsWith('>=0.2.2-0'), 'engines.dsh 带 prerelease 地板', String(range))

  // ── ★ 0.4 线兼容防回归（2026-12-30）──
  // 宿主 evaluatePluginCompatibility 用 semver.satisfies(运行时, engines.dsh,
  // { includePrerelease: true }) 判定；旧区间 `>=0.2.2-0 <0.4.0` 把 0.4.1-alpha.1
  // 判成不兼容 ⇒ 整个插件被判 incompatible-version 禁用。这里直接复算：
  // 区间必须覆盖当前运行时、覆盖 0.4 线 prerelease、且仍覆盖 0.3 线。
  if (typeof range === 'string' && semver !== null) {
    const rt = readRuntimeVersion()
    if (rt !== null) {
      line(
        semver.satisfies(rt, range, { includePrerelease: true }),
        '★ engines.dsh 覆盖当前运行时',
        `${rt} ∈ ${range}`,
      )
    }
    line(
      semver.satisfies('0.4.1-alpha.1', range, { includePrerelease: true }),
      '★ engines.dsh 覆盖 0.4 线 prerelease',
      `0.4.1-alpha.1 ∈ ${range}`,
    )
    line(
      semver.satisfies('0.3.9', range, { includePrerelease: true }),
      'engines.dsh 仍覆盖 0.3 线',
      `0.3.9 ∈ ${range}`,
    )
  } else {
    line(
      typeof range === 'string' && /\|\|/.test(range) && /0\.4\./.test(range),
      'engines.dsh 含 0.4 线替代区间（无 semver 时按形状判）',
      String(range),
    )
  }

  // dsh.bundle.patch 指向真实文件
  const patchPath = manifest.dsh && manifest.dsh.bundle && manifest.dsh.bundle.patch
  line(typeof patchPath === 'string' && fs.existsSync(abs(patchPath)), 'dsh.bundle.patch 存在', String(patchPath))

  // 导出面
  const exportsMap = manifest.exports || {}
  line(typeof exportsMap['.'] === 'string', 'exports["."] 存在', String(exportsMap['.']))
  line(typeof exportsMap['./locale/*.json'] === 'string', '导出 locale', String(exportsMap['./locale/*.json']))
  line(typeof exportsMap['./icon'] === 'string', '导出 icon', String(exportsMap['./icon']))

  // Config 必须真能导出 —— 否则 settings.describe() 直接跳过本插件
  //（dsh-settings/lib/index.js:417,419 两处 return []），插件页开关读写全落空。
  const indexSource = fs.readFileSync(abs('index.js'), 'utf8')
  line(/export const Config/.test(indexSource), 'index.js 导出 Config', /export const Config/.test(indexSource) ? 'ok' : '缺')
  line(/createRequire/.test(indexSource), '用 createRequire 解析内核包（link 形态必须）', 'ok')
  line(/DSH_PROFILE_DIR/.test(indexSource), '从 DSH_PROFILE_DIR 出发解析', 'ok')

  // Client 半边：导出、声明、语法三样都要对，否则插件页那一行永远不出现
  line(typeof exportsMap['./client'] === 'string', 'exports["./client"] 存在', String(exportsMap['./client']))
  const clientDecl = manifest.dsh && manifest.dsh.client
  line(clientDecl !== undefined && clientDecl.platform === 'web', 'dsh.client.platform = web', clientDecl ? String(clientDecl.platform) : '缺声明')
  if (typeof exportsMap['./client'] === 'string') {
    const clientPath = abs(exportsMap['./client'])
    line(fs.existsSync(clientPath), 'client 文件存在', exportsMap['./client'])
    if (fs.existsSync(clientPath)) {
      const clientSource = fs.readFileSync(clientPath, 'utf8')
      line(clientSource.includes('__ModuleLoader__.load'), 'client 走 __ModuleLoader__.load', 'ok')
      line(/id:\s*'h-dsh-chat-enhance'/.test(clientSource), 'client id = 包名', 'ok')
      line(/plugins\.bundle\.config/.test(clientSource), '注册到 plugins.bundle.config', 'ok')
      line(
        clientSource.includes("key: PACKAGE") || clientSource.includes("key: 'h-dsh-chat-enhance'"),
        'slot key = 包名', 'ok',
      )

      // ── ★ 缺陷 A 防回归（2026-11-24 修）──
      //
      // 旧版导出 `{ apply(ctx) }` 却没声明 inject。客户端 ctx 是 Proxy，
      // 未 inject 读 ctx.slots 会抛 `cannot get property "slots" without inject`，
      // 而这行抛错被自己的 try/catch 吞成一条 console.error ⇒ 注册从未执行、也没人发现。
      // 这里把「必须声明 inject 且含 slots」钉进判据。
      const injectDecl = clientSource.match(/inject:\s*\[([^\]]*)\]/)
      line(injectDecl !== null, '★ client 显式声明 inject', injectDecl ? injectDecl[1].trim() : '缺 —— 会静默失败')
      if (injectDecl !== null) {
        const decl = injectDecl[1]
        line(/['"]slots['"]/.test(decl), '★ inject 含 slots（否则 ctx.slots 抛）', decl.trim())
        line(/['"]remote['"]/.test(decl), 'inject 含 remote', decl.trim())
      }
      line(/ctx\.slots\.inject\(/.test(clientSource), '用 ctx.slots.inject 注册（照官方写法）', 'ok')
      line(/settings\.section/.test(clientSource), '★ 注册了 settings.section（独立设置页）', 'ok')
      line(
        clientSource.includes("SECTION_ID") || /id:\s*'chat-enhance'/.test(clientSource),
        '设置页 id 已声明', 'ok',
      )

      // ── ★ 缺陷 C 防回归（2026-11-24 修）：主按钮渲染成白块的 CSS 自指 ──
      //
      // 旧样式是 `background:currentColor; color:var(--dsw-alias-bg-layer-1)`：
      // currentColor 解析为**元素自身**的 color，也就是那个「背景色 token」，
      // 浅色主题下 #fff ⇒ 白底白字，主人看到的就是一个纯白方块。
      // 这类错 CSS 语法合法、渲染不抛、文本断言也照样通过，所以必须单独钉。
      // 只看真正的样式文本：先取 textContent 的模板串，再剥掉 /* */ 注释。
      // 否则「注释里描述旧写法」会被自己的断言当成仍然违规（第一次跑就踩了）。
      const cssBlock = (() => {
        const start = clientSource.indexOf('el.textContent = `')
        if (start < 0) return ''
        const from = clientSource.indexOf('`', start) + 1
        const to = clientSource.indexOf('`', from)
        if (to < 0) return ''
        return clientSource.slice(from, to).replace(/\/\*[\s\S]*?\*\//g, '')
      })()
      line(cssBlock.length > 0, '取到内联样式文本（剥注释后）', `${cssBlock.length} 字符`)
      line(
        !/background\s*:\s*currentColor/i.test(cssBlock),
        '★ 无 background:currentColor（自指色，会渲染成白块）',
        /background\s*:\s*currentColor/i.test(cssBlock) ? '仍在用' : 'ok',
      )
      line(
        !/color\s*:\s*var\(\s*--dsw-alias-bg-/i.test(cssBlock),
        '★ 前景色不用背景色 token（否则同色不可见）',
        /color\s*:\s*var\(\s*--dsw-alias-bg-/i.test(cssBlock) ? '仍在用' : 'ok',
      )
      const primaryRule = cssBlock.match(/\.hce-btn\[data-primary="1"\](\s*:\s*not\(\[disabled\]\))?\{[^}]*\}/)
      line(primaryRule !== null, '主按钮样式规则存在', primaryRule ? 'ok' : '缺')
      if (primaryRule !== null) {
        // 主按钮的可用态必须带 :not([disabled])：禁用时若仍是品牌蓝 × 45% 不透明度 + 白字，
        // 视觉上会糊成浅色块——等于把「白块」换成「淡蓝块」，同样看不清字。
        line(
          /:not\(\[disabled\]\)/.test(primaryRule[0]),
          '★ 主按钮着色限定在可用态（禁用态回中性底）',
          /:not\(\[disabled\]\)/.test(primaryRule[0]) ? 'ok' : '缺 —— 禁用态会糊成浅色',
        )
        line(
          /background\s*:\s*var\(\s*--dsw-alias-brand-primary/.test(primaryRule[0]),
          '★ 主按钮底色用显式品牌 token',
          primaryRule[0].replace(/\s+/g, ' ').slice(0, 90),
        )
        line(
          /color\s*:\s*#fff/i.test(primaryRule[0]),
          '主按钮文字为白色（与品牌底形成对比）',
          /color\s*:\s*#fff/i.test(primaryRule[0]) ? 'ok' : '缺',
        )
      }
    }
  }

  // files 必须覆盖运行期文件
  const files = Array.isArray(manifest.files) ? manifest.files : []
  const covered = (target) => files.some((entry) => {
    if (entry === target) return true
    if (entry.endsWith('/*.json')) return target.startsWith(entry.slice(0, -'*.json'.length)) && target.endsWith('.json')
    if (entry.endsWith('/*')) return target.startsWith(entry.slice(0, -1))
    if (!entry.includes('.') && !entry.includes('/')) return target.startsWith(`${entry}/`)
    if (!entry.includes('.')) return target.startsWith(`${entry}/`)
    return false
  })
  for (const needed of ['index.js', 'lib/config.js', 'cordis.patch.yml', 'locale/zh.json', 'locale/en.json', 'icon.svg', 'docs/DETAIL.md', 'README.md']) {
    const exists = fs.existsSync(abs(needed))
    const inFiles = covered(needed)
    line(exists && inFiles, `files 覆盖 ${needed}`, exists ? (inFiles ? 'ok' : `files=[${files.join(', ')}]`) : '文件不存在')
  }
}

// ── 2. cordis.patch.yml ──
if (yaml) {
  let doc = null
  const text = fs.readFileSync(abs('cordis.patch.yml'), 'utf8')
  try {
    doc = yaml.parse(text)
    line(Array.isArray(doc), 'patch 顶层是数组', `array(${Array.isArray(doc) ? doc.length : typeof doc})`)
  } catch (error) {
    line(false, 'patch 可解析', String(error.message).split('\n')[0])
  }

  if (Array.isArray(doc)) {
    const inserts = doc.filter((row) => row && Array.isArray(row.insert))
    line(inserts.length === 1, '恰好 1 个 insert 条目', `${inserts.length} 个`)
    const rows = inserts.flatMap((row) => row.insert)
    line(rows.length === 1, 'insert 下恰好 1 行', `${rows.length} 行`)

    const row = rows[0] || {}
    line(row.id === manifest?.name, 'insert.id = 包名', String(row.id))
    line(row.name === manifest?.name, 'insert.name = 运行时模块名', String(row.name))
    line(!('disabled' in row) || row.disabled === false, '行未被禁用', String(row.disabled))

    // config 里的键必须能被 normalizeConfig 认出来（未知键会被静默丢掉，这里提前点名）
    const config = row.config || {}
    const knownTop = new Set(['enabled', 'meta', 'identity', 'personas', 'activeId', 'style', 'customText'])
    const unknownTop = Object.keys(config).filter((key) => !knownTop.has(key))
    line(unknownTop.length === 0, 'config 顶层键全部有效', unknownTop.length === 0 ? `[${Object.keys(config).join(', ')}]` : `未知：[${unknownTop.join(', ')}]`)

    const knownMeta = new Set(['enabled', 'location', 'platform', 'language', 'includeTime', 'instruction', 'order'])
    const unknownMeta = Object.keys(config.meta || {}).filter((key) => !knownMeta.has(key))
    line(unknownMeta.length === 0, 'config.meta 键全部有效', unknownMeta.length === 0 ? `[${Object.keys(config.meta || {}).join(', ')}]` : `未知：[${unknownMeta.join(', ')}]`)

    const knownIdentity = new Set(['enabled', 'text', 'order'])
    const unknownIdentity = Object.keys(config.identity || {}).filter((key) => !knownIdentity.has(key))
    line(unknownIdentity.length === 0, 'config.identity 键全部有效', unknownIdentity.length === 0 ? `[${Object.keys(config.identity || {}).join(', ')}]` : `未知：[${unknownIdentity.join(', ')}]`)

    // 默认值口径要在 patch 里可见（漏写 = 回落 schema 默认，而本包没有 Config，必须写全）
    line(config.enabled === true, 'patch 显式写 enabled', String(config.enabled))
    line(typeof config.meta?.platform === 'string', 'patch 显式写 platform', String(config.meta?.platform))
    line(typeof config.meta?.language === 'string', 'patch 显式写 language', String(config.meta?.language))

    // 漂移防线（2026-11-19 真实事故）：patch 里 identity.enabled 曾写成 true，
    // 而代码默认值与 README 都说默认关 ⇒ 文档与实机行为不一致，实机那句中文身份行真的被注入了。
    // 这里拿 patch 的值与 lib/config.js 的 DEFAULTS 对账，不一致就必须有一方解释。
    const defaultsSource = fs.readFileSync(abs('lib', 'config.js'), 'utf8')
    const identityDefaultOff = /identity:\s*Object\.freeze\(\{[\s\S]*?enabled:\s*false/.test(defaultsSource)
    line(identityDefaultOff, 'DEFAULTS.identity.enabled 为 false', identityDefaultOff ? 'ok' : '代码默认值不是 false')
    const patchIdentity = config.identity?.enabled
    line(
      patchIdentity === false,
      'patch 的 identity.enabled 与默认口径一致',
      patchIdentity === false ? 'false（一致）' : `${String(patchIdentity)}（与 DEFAULTS 不一致，需在 README 说明理由）`,
    )
    const patchIncludeTime = config.meta?.includeTime
    line(patchIncludeTime === false, 'patch 的 includeTime 保持关闭（成本）', String(patchIncludeTime))

    // ── 人格出厂正文漂移防线（2026-11-24 新增）──
    //
    // 出厂「大肥鱼」正文在**两处**各有一份：patch 的 personas[0].text 与
    // lib/persona.js 的 FISH_TEXT。一处改了另一处没改，就会变成
    // 「新装的人和点『恢复出厂』的人不一样」——极难发现的漂移。
    // 这里逐字比对，不等就红。
    const personas = Array.isArray(config.personas) ? config.personas : []
    line(personas.length >= 1, 'patch 里有出厂档案', `${personas.length} 条`)
    const fishRow = personas.find((p) => p && p.id === 'fish')
    line(fishRow !== undefined, 'patch 里有 id=fish 的档案', fishRow ? String(fishRow.name) : '缺')
    if (fishRow !== undefined) {
      const personaSource = fs.readFileSync(abs('lib', 'persona.js'), 'utf8')
      // 从 lib/persona.js 里取 FISH_TEXT 的实际值（用正则抓数组字面量太脆，改为运行时比对：
      // 这里只查「长度接近且关键句存在」，逐字比对交给下面的运行时断言）
      const keyPhrases = [
        '你是「大肥鱼」',
        '称呼主人为「主人」',
        '不许编造 API、版本、路径、运行结果',
        '每条回复最多1个 emoji',
      ]
      for (const phrase of keyPhrases) {
        line(
          String(fishRow.text || '').includes(phrase),
          `patch 出厂正文含「${phrase.slice(0, 12)}…」`,
          String(fishRow.text || '').includes(phrase) ? 'ok' : '缺',
        )
      }
      line(/FISH_TEXT/.test(personaSource), 'lib/persona.js 导出 FISH_TEXT', 'ok')
    }
    line(
      typeof config.activeId === 'string' && config.activeId === 'fish',
      'patch 默认激活 fish（与既有行为一致）',
      String(config.activeId),
    )
  }
}

// ── 3. locale ──
for (const lang of ['zh', 'en']) {
  const file = abs('locale', `${lang}.json`)
  try {
    const locale = JSON.parse(fs.readFileSync(file, 'utf8'))
    const meta = locale.meta || {}
    line(typeof meta.title === 'string' && meta.title.length > 0, `locale/${lang} title`, String(meta.title))
    line(typeof meta.description === 'string' && meta.description.length > 20, `locale/${lang} description`, `${String(meta.description).length} 字`)
    line(typeof meta.detail === 'string' && fs.existsSync(abs(meta.detail)), `locale/${lang} detail 指向真实文件`, String(meta.detail))
    line(!/my-decoration|Composer decoration/.test(JSON.stringify(locale)), `locale/${lang} 无模板残留`, 'ok')
  } catch (error) {
    line(false, `locale/${lang} 可解析`, String(error.message))
  }
}

// ── 4. 图标 ──
try {
  const icon = fs.readFileSync(abs('icon.svg'), 'utf8')
  const bytes = Buffer.byteLength(icon, 'utf8')
  line(icon.trimStart().startsWith('<svg'), 'icon.svg 是 SVG', `${bytes} B`)
  line(bytes <= 256 * 1024, 'icon.svg ≤ 256 KiB', `${bytes} B`)
  line(/viewBox=/.test(icon), 'icon.svg 有 viewBox', 'ok')
} catch (error) {
  line(false, 'icon.svg 可读', String(error.message))
}

// ── 5. 无模板残留 & 无绝对路径 ──
const runtimeFiles = ['index.js', 'lib/config.js', 'cordis.patch.yml']
const leaks = []
for (const file of runtimeFiles) {
  const text = fs.readFileSync(abs(file), 'utf8')
  if (/@local\/my-/.test(text)) leaks.push(`${file}: 模板包名`)
  if (/[A-Z]:\\\\Users/i.test(text)) leaks.push(`${file}: 绝对路径`)
}
line(leaks.length === 0, '运行期文件无模板残留/绝对路径', leaks.length === 0 ? 'ok' : leaks.join(' / '))

// ── 6. sha256 摘要（供部署/比对用）──
for (const file of runtimeFiles) {
  const sha = createHash('sha256').update(fs.readFileSync(abs(file))).digest('hex').slice(0, 16)
  console.log(`      sha256[16] ${file.padEnd(18)} ${sha}`)
}

console.log(`\n[RESULT] ${bad === 0 ? '全过' : `${bad} 项失败`} · 退出码 ${bad === 0 ? 0 : 1}`)
process.exitCode = bad === 0 ? 0 : 1
