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

const yaml = loadYaml()
line(yaml !== null, 'yaml 解析器可用', yaml ? `v${require(path.join(ROOT, '工具', 'vendor', 'yaml', 'package.json')).version}` : '全部落空')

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
    const knownTop = new Set(['enabled', 'meta', 'identity', 'style', 'customText'])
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
