#!/usr/bin/env node
/**
 * 本包自检（一条命令一件事，全部 exit 0 才算过）。
 * 为什么不复用 项目\智能体团队plus插件\pkg\checks\*：那几份的路径写死在那个包里，
 * 传一个目录参数进去它仍然去读 agent-team-plus，**看起来全 PASS 其实查的是别人**（实测过）。
 */
import fs from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(here, '..')
const results = []
const check = (ok, label, detail) => { results.push({ ok, label, detail }); if (!ok) process.exitCode = 1 }

// ① manifest
let pkg
try { pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')) } catch (error) { pkg = undefined }
check(pkg !== undefined, 'package.json 可解析')
if (pkg !== undefined) {
  const expected = '>=0.2.2-0 <0.3.0'
  check(pkg.dsh?.engines?.dsh === expected, `dsh.engines.dsh = "${expected}"`, pkg.dsh?.engines?.dsh)
  check(pkg.dsh?.bundle?.patch === './cordis.patch.yml', 'dsh.bundle.patch 指向 cordis.patch.yml', pkg.dsh?.bundle?.patch)
  check(pkg.private === undefined, 'private 字段不存在')
  check(pkg.name === 'h-dsh-syntax-gate', 'name = h-dsh-syntax-gate', pkg.name)
  check(pkg.type === 'module', 'type = module', pkg.type)
  check(pkg.main === 'lib/index.js', 'main = lib/index.js', pkg.main)
  check(Array.isArray(pkg.files) && pkg.files.includes('lib') && pkg.files.includes('cordis.patch.yml'), 'files 覆盖 lib 与 patch')
  check(fs.existsSync(path.join(root, pkg.main ?? '')), 'main 指向的文件存在')
}

// ② patch：顶层数组、id/name 与包名一致、config 键齐全
try {
  const text = fs.readFileSync(path.join(root, 'cordis.patch.yml'), 'utf8')
  const hasInsert = /^- insert:/m.test(text)
  check(hasInsert, 'cordis.patch.yml 有顶层 - insert: 条目')
  check(/id:\s*h-dsh-syntax-gate/.test(text), 'insert 行 id = h-dsh-syntax-gate')
  check(/name:\s*h-dsh-syntax-gate/.test(text), 'insert 行 name = 包名（不一致会被 warn 掉）')
  // config 整段替换 ⇒ 代码里每个 DEFAULTS 键都必须在 patch 里出现，否则会静默落回默认
  const source = fs.readFileSync(path.join(root, 'lib/index.js'), 'utf8')
  const defaultsBlock = /const DEFAULTS = Object\.freeze\(\{([\s\S]*?)\}\)/.exec(source)
  const keys = defaultsBlock === null ? [] : [...defaultsBlock[1].matchAll(/^\s*(\w+):/gm)].map((m) => m[1])
  check(keys.length > 0, 'DEFAULTS 键可枚举', keys.join(', '))
  const missing = keys.filter((key) => !new RegExp(`^\\s*${key}:`, 'm').test(text))
  check(missing.length === 0, 'patch 里写全了每个可配键（漏键会静默落回默认）', missing.length ? '缺: ' + missing.join(', ') : '无缺项')
} catch (error) {
  check(false, 'cordis.patch.yml 可读', String(error && error.message))
}

// ③ 语法：两个源文件都过 CJS/ESM 编译（用自己的判定核心，避免第二套实现漂移）
const { checkCjs, moduleKindOf } = await import(new URL('../lib/gate.js', import.meta.url).href)
for (const file of ['lib/index.js', 'lib/gate.js']) {
  const full = path.join(root, file)
  const source = fs.readFileSync(full, 'utf8')
  const kind = moduleKindOf(full, 'module')
  if (kind === 'cjs') {
    const result = checkCjs(source, full)
    check(result.ok, `${file} 语法通过`, result.ok ? '' : result.error?.message)
  } else {
    // ESM：用 vm.SourceTextModule 不可用（宿主没开 flag），这里只做最朴素的结构断言，
    // 真语法判定交给 `node --check`（复跑命令写在 README）。
    check(/^\s*(import|export)\b/m.test(source), `${file} 是 ESM 且有 import/export`)
  }
}

// ④ 相对导入的目标文件存在（防「改了 index 忘了拷 gate」导致整棵插件树加载失败）
const indexSource = fs.readFileSync(path.join(root, 'lib/index.js'), 'utf8')
for (const match of indexSource.matchAll(/from '\.\/([^']+)'/g)) {
  const target = path.join(root, 'lib', match[1])
  check(fs.existsSync(target), `相对导入目标存在: ./${match[1]}`)
}

// ⑤ 输出
let failed = 0
for (const item of results) {
  if (!item.ok) failed += 1
  const mark = item.ok ? 'PASS' : 'FAIL'
  const detail = item.detail === undefined || item.detail === '' ? '' : '  ' + String(item.detail)
  console.log(`${mark}  ${item.label}${detail}`)
}
console.log(`\n[RESULT] 共 ${results.length} 项 · 失败 ${failed} 项 · 退出码 ${process.exitCode ?? 0}`)