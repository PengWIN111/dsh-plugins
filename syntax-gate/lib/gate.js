/**
 * h-dsh-syntax-gate · lib/gate.js —— 判定核心（纯函数：无 IO、不碰 cordis、不写文件）
 *
 * 为什么单独一份：闸门的对错必须能被**脱离宿主**跑起来验证。宿主里任何一次装载失败都只能靠
 * 猜（见 dsh 插件 skill §2.6 的教训），而这里所有分支都能用 node:test 直接打到。
 *
 * 三个实测锚点（2026-11-16，Node v24.21.0 / 桌面端 0.2.2）：
 *  ① `vm.compileFunction(src, [exports,require,module,__filename,__dirname])` 与
 *     `node --check` 对 .cjs **逐例同判**，包括「顶层 return 合法」这一条
 *     （`node --check` 放行、曾经的 vm.Script 方案误报）。
 *  ② .mjs / type:module 的 .js 不能用上面那条（import 会报 "Cannot use import statement
 *     outside a module"），必须走 `node --check` 或 vm.SourceTextModule（后者要
 *     --experimental-vm-modules，宿主没开，实测 `not a constructor`）。
 *  ③ 成本：compileFunction 约 0.2 ms/文件；起一次 `node --check` 约 116 ms
 *     （热跑 10 个文件 2.1 ms vs 1274 ms）。⇒ CJS 走快路，ESM 才付费。
 */
import vm from 'node:vm'

/** 默认参与检查的扩展名。.mjs 是 ESM，.cjs 恒为 CJS，.js 由最近的 package.json 决定。 */
export const DEFAULT_EXTENSIONS = Object.freeze(['.cjs', '.js', '.mjs'])

/** 路径段命中即跳过。node_modules 是别人的代码，.git 是内部存储。 */
export const DEFAULT_EXCLUDED_SEGMENTS = Object.freeze(['node_modules', '.git'])

/** 小写扩展名（含点）；没有扩展名回空串。 */
export function extensionOf(file) {
  const match = /\.[^./\\]+$/.exec(String(file ?? ''))
  return match === null ? '' : match[0].toLowerCase()
}

/** 是否值得为这个路径付出一次语法检查。 */
export function isCandidate(file, options = {}) {
  if (typeof file !== 'string' || file === '') return false
  const extensions = options.extensions ?? DEFAULT_EXTENSIONS
  const excluded = options.excludedSegments ?? DEFAULT_EXCLUDED_SEGMENTS
  if (!extensions.includes(extensionOf(file))) return false
  for (const segment of file.split(/[\\/]/)) {
    if (excluded.includes(segment)) return false
  }
  return true
}

/**
 * 这个文件在 Node 眼里是什么模块形态。
 * @param {string} file - 绝对或相对路径
 * @param {string|undefined} packageType - 最近一个 package.json 的 `type` 字段
 * @returns {'cjs'|'esm'}
 */
export function moduleKindOf(file, packageType) {
  const extension = extensionOf(file)
  if (extension === '.mjs') return 'esm'
  if (extension === '.cjs') return 'cjs'
  return packageType === 'module' ? 'esm' : 'cjs'
}

/** 从 VM 的 SyntaxError 里取出位置：栈首行带 `:line`，源行下一行的 `^` 给出列。 */
function describeSyntaxError(error, filename) {
  const message = String(error && error.message ? error.message : error)
  const stack = String(error && error.stack ? error.stack : '')
  const lines = stack.split('\n')
  let line = 0
  let column = 0
  const head = /:(\d+)\s*$/.exec((lines[0] ?? '').trim())
  if (head !== null) line = Number(head[1])
  for (let index = 1; index < Math.min(lines.length, 6); index += 1) {
    const caret = lines[index].indexOf('^')
    if (caret >= 0) { column = caret + 1; break }
  }
  return { name: String((error && error.name) || 'SyntaxError'), message, line, column, filename }
}

/**
 * CJS 语法判定：与 `node --check` 同判，且不需要起进程。
 * @param {string} source
 * @param {string} filename - 只用于报错定位，不会被读
 */
export function checkCjs(source, filename) {
  try {
    vm.compileFunction(String(source), ['exports', 'require', 'module', '__filename', '__dirname'], {
      filename: String(filename),
    })
    return { ok: true }
  } catch (error) {
    if (error && error.name === 'SyntaxError') return { ok: false, error: describeSyntaxError(error, filename) }
    // 非语法错（例如源码过大触发的 RangeError）不许伪装成「语法没问题」。
    return { ok: false, error: { name: String((error && error.name) || 'Error'), message: String((error && error.message) || error), line: 0, column: 0, filename } }
  }
}

/** 一行定位文本（`path:line:col`）。 */
export function locate(error) {
  const filename = String(error?.filename ?? '')
  const line = Number(error?.line ?? 0)
  const column = Number(error?.column ?? 0)
  if (line > 0 && column > 0) return `${filename}:${line}:${column}`
  if (line > 0) return `${filename}:${line}`
  return filename
}

/**
 * 给模型看的回灌文本：一段话 + 逐条定位。**不写建议、不写教程**，只说他必须改什么。
 * ⚠ failure 的形状是 `{ filename, name, error: { line, column, message } }`（checkOne 的产出）；
 *   line/column 在 `error` 里，不在 failure 顶层 —— 曾经在这里读错层级，回灌文本因此丢了行号。
 * ⚠ `options.unchecked`：被 `maxFilesPerTurn` 截掉、**这一轮根本没查**的文件数。必须点名 ——
 *   否则「本轮改动的 N 个」是个谎，闸门等于静默放行了没查过的文件（判据 probe-defects ①）。
 */
export function renderFeedback(failures, options = {}) {
  const checked = Number(options.checked ?? failures.length)
  const unchecked = Number(options.unchecked ?? 0)
  if (failures.length === 0) return ''
  const scope = unchecked > 0 ? `本轮改动的 ${checked + unchecked} 个脚本里，查了 ${checked} 个、有 ${failures.length} 个没通过语法检查` : `本轮改动的 ${checked} 个脚本里有 ${failures.length} 个没通过语法检查`
  const heading = `语法闸：${scope}。`
  const rule = '这些文件现在是坏的，先修到通过再继续；不要先向我确认，也不要只解释。'
  const items = failures.map((failure) => {
    const detail = failure.error ?? {}
    const where = locate({ filename: failure.filename, line: detail.line, column: detail.column })
    const reason = detail.message ?? failure.message ?? '语法错误'
    return `- ${where}  ${failure.name ?? 'SyntaxError'}: ${reason}`
  })
  const tail = unchecked > 0 ? [`另有 ${unchecked} 个本轮没检查（超过单次上限），下一轮继续查。`] : []
  return [heading, rule, '', ...items, ...tail].join('\n')
}

/** 写诊断日志用的一行摘要（不含正文，避免把源码带进日志）。 */
export function summarize(failures) {
  return failures.map((failure) => ({ file: String(failure.filename ?? ''), line: Number(failure.error?.line ?? 0), name: String(failure.name ?? ''), message: String(failure.error?.message ?? '').slice(0, 160) }))
}