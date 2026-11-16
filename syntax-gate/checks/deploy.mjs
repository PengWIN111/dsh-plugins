#!/usr/bin/env node
/**
 * 把本插件装进桌面端 profile（幂等、可预演、改前自动备份）。
 *
 * 为什么要有它：插件装进 profile 是**三步**——拷文件、登记依赖、登记 bundle。
 *   少任何一步都不生效，而且宿主**不会报错**（bundle 不登记 ⇒ patch 根本不被应用）。
 *   走官方 `dsh plugin add` 也可以，但它要 wx 权限建 lock，且在沙箱内必失败；
 *   本脚本只做等价的三件事，且每一步都能预演。
 *
 * ⚠ 第四步是 **node_modules 里的包名链接**，最容易漏：
 *   profile 的 package.json 写了 dependencies 只是"声明"，pnpm 没跑过它就不会有
 *   `node_modules\<包名>`，而 bundle 加载器是**按包名**解析的 ⇒ patch 行登记了也没人装载，
 *   且宿主不报错。本脚本用 junction 补这一环（与已生效的 h-dsh-progress-tick 同形态）。
 *
 * 用法:
 *   node checks/deploy.mjs --dry      # 只打印将要做什么（默认就是 dry）
 *   node checks/deploy.mjs --apply    # 真做
 *   node checks/deploy.mjs --revert   # 从备份还原 package.json（不动已拷的文件）
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const source = path.resolve(here, '..')
const pkg = JSON.parse(fs.readFileSync(path.join(source, 'package.json'), 'utf8'))
const pluginName = pkg.name
const dirName = path.basename(source)

const dshHome = process.env.DSH_HOME || path.join(os.homedir(), '.dsh')
const profile = path.join(dshHome, 'profiles', 'desktop')
const target = path.join(profile, 'plugins', dirName)
const manifestPath = path.join(profile, 'package.json')

const apply = process.argv.includes('--apply')
const revert = process.argv.includes('--revert')
const say = (message) => console.log((apply && !revert ? '[apply] ' : revert ? '[revert] ' : '[dry] ') + message)

if (!fs.existsSync(profile)) {
  console.error(`FAIL: profile 不存在 ${profile}`)
  process.exit(2)
}

if (revert) {
  const backups = fs.readdirSync(profile).filter((name) => name.startsWith('package.json.bak-syntax-gate-')).sort()
  if (backups.length === 0) { console.error('FAIL: 没有找到本脚本产生的备份'); process.exit(2) }
  const latest = path.join(profile, backups.at(-1))
  fs.copyFileSync(latest, manifestPath)
  say(`已用 ${backups.at(-1)} 还原 package.json`)
  process.exit(0)
}

// ── ① 拷文件 ────────────────────────────────────────────────────────────────
const copyPlan = [
  ['lib', 'lib'],
  ['checks', 'checks'],
  ['package.json', 'package.json'],
  ['cordis.patch.yml', 'cordis.patch.yml'],
  ['README.md', 'README.md'],
  ['LICENSE', 'LICENSE'],
]
for (const [from] of copyPlan) say(`copy ${from} → ${path.join(target, from)}`)
if (apply) {
  fs.mkdirSync(target, { recursive: true })
  for (const [from] of copyPlan) {
    const src = path.join(source, from)
    if (!fs.existsSync(src)) continue
    fs.cpSync(src, path.join(target, from), { recursive: true, force: true })
  }
}

// ── ② 登记依赖 + ③ 登记 bundle ─────────────────────────────────────────────
const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'))
manifest.dependencies = manifest.dependencies ?? {}
manifest.dsh = manifest.dsh ?? {}
manifest.dsh.profile = manifest.dsh.profile ?? {}
const bundles = Array.isArray(manifest.dsh.profile.bundles) ? manifest.dsh.profile.bundles : []

const wantedDependency = `file:plugins\\${dirName}`
const hasDependency = manifest.dependencies[pluginName] !== undefined
const hasBundle = bundles.includes(pluginName)
say(`package.json dependencies["${pluginName}"] = "${wantedDependency}"` + (hasDependency ? `  （已有: ${manifest.dependencies[pluginName]}）` : '  （缺，将补）'))
say(`dsh.profile.bundles 追加 "${pluginName}"` + (hasBundle ? '  （已有，跳过）' : '  （缺，将补）'))

if (apply && (!hasDependency || !hasBundle)) {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  const backup = `${manifestPath}.bak-syntax-gate-${stamp}`
  fs.copyFileSync(manifestPath, backup)
  say(`已备份 package.json → ${path.basename(backup)}`)
  if (!hasDependency) manifest.dependencies[pluginName] = wantedDependency
  if (!hasBundle) bundles.push(pluginName)
  manifest.dsh.profile.bundles = bundles
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n', 'utf8')
  say('package.json 已写入')
}

// ── ④ node_modules 包名链接（漏了它 = 装了但不会被装载）──────────────────────
const linkPath = path.join(profile, 'node_modules', pluginName)
let linkExists = false
try { linkExists = fs.lstatSync(linkPath).isSymbolicLink() || fs.statSync(linkPath).isDirectory() } catch { linkExists = false }
say(`node_modules\\${pluginName} → plugins\\${dirName}` + (linkExists ? '  （已有，跳过）' : '  （缺，将建 junction）'))
if (apply && !linkExists) {
  fs.mkdirSync(path.dirname(linkPath), { recursive: true })
  fs.symlinkSync(target, linkPath, 'junction')
  say('junction 已创建')
}

// ── ⑤ 部署后对账：源与副本逐文件 sha256 ─────────────────────────────────────
if (apply) {
  const { createHash } = await import('node:crypto')
  const sha = (file) => createHash('sha256').update(fs.readFileSync(file)).digest('hex')
  let drift = 0
  const walk = (dir, base = '') => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const rel = base === '' ? entry.name : path.join(base, entry.name)
      const src = path.join(dir, entry.name)
      if (entry.isDirectory()) { walk(src, rel); continue }
      const dst = path.join(target, rel)
      if (!fs.existsSync(dst)) { console.log(`  DRIFT 缺文件: ${rel}`); drift += 1; continue }
      if (sha(src) !== sha(dst)) { console.log(`  DRIFT 内容不同: ${rel}`); drift += 1 }
    }
  }
  for (const [from] of copyPlan) {
    const src = path.join(source, from)
    if (!fs.existsSync(src)) continue
    if (fs.statSync(src).isDirectory()) walk(src, from)
    else if (sha(src) !== sha(path.join(target, from))) { console.log(`  DRIFT 内容不同: ${from}`); drift += 1 }
  }
  console.log(drift === 0 ? '\n[RESULT] 部署副本与源逐文件一致' : `\n[RESULT] 有 ${drift} 处漂移`)

  // ── ⑥ 装载面对账：按包名能不能解析到入口 ──────────────────────────────────
  const { createRequire } = await import('node:module')
  try {
    const req = createRequire(path.join(profile, 'package.json'))
    const entry = req.resolve(pluginName)
    console.log(`[RESULT] 包名可解析 → ${entry}`)
  } catch (error) {
    console.log(`[RESULT] 包名解析失败：${String(error && error.message).split('\n')[0]}`)
    console.log('         ⇒ bundle 加载器按包名解析，解析不到就不会装载（且宿主不报错）')
    process.exitCode = 1
  }
  process.exitCode = process.exitCode === 1 ? 1 : drift === 0 ? 0 : 1
} else {
  console.log('\n（预演结束。确认无误后加 --apply 真做）')
}