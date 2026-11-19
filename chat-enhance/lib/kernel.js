/**
 * h-dsh-chat-enhance · 从宿主侧加载内核包（schemastery）
 *
 * 为什么需要这个文件：
 *   本插件是 `link:` 到工作区的，Node 向上查找链到不了 profile，
 *   所以裸 `import '@deepseek-ai/schemastery'` 会 ERR_MODULE_NOT_FOUND（已实测）。
 *   而 `settings.describe()` 只列「导出 Config schema 的插件」——
 *   dsh-settings/lib/index.js:417,419 两处 `return []` 把没有 schema 的条目直接跳过。
 *   ⇒ 不导出 Config，插件页那行开关的读写永远落空。
 *
 * 怎么解决：照宿主自己的做法（dsh-app-boot 的 nativePackageDir）——
 *   用 createRequire 从 profile 目录出发解析 `@deepseek-ai/schemastery`，
 *   拿到路径后动态 import。这与宿主找内核包是同一条路径，不是自创旁路。
 *
 * 纪律：加载失败必须降级（返回 undefined），绝不让 apply 抛错。
 */

import { createRequire } from 'node:module'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

/** 内核包名。只有它是「宿主一定装了、而插件解析不到」的那一类。 */
const KERNEL_PACKAGE = '@deepseek-ai/schemastery'

/** 找到 kernel 包目录：先按 profile，再按插件自身，最后按 cwd。 */
function candidateAnchors(profileDir) {
  const anchors = []
  if (typeof profileDir === 'string' && profileDir.length > 0) {
    anchors.push(join(profileDir, 'package.json'))
  }
  // 插件自身（link 形态下指向工作区，一般落空，但 junction 形态能用）
  anchors.push(join(process.cwd(), 'package.json'))
  return anchors
}

/**
 * 解析内核包的入口文件。
 * @param {string} [profileDir] - profile 目录（DSH_PROFILE_DIR）。
 * @returns {string | undefined} 绝对路径，找不到返回 undefined。
 */
export function resolveKernelEntry(profileDir) {
  for (const anchor of candidateAnchors(profileDir)) {
    if (!existsSync(anchor)) continue
    try {
      const requireFrom = createRequire(anchor)
      const paths = requireFrom.resolve.paths(KERNEL_PACKAGE) ?? []
      for (const searchPath of paths) {
        const pkgDir = join(searchPath, KERNEL_PACKAGE)
        if (!existsSync(join(pkgDir, 'package.json'))) continue
        // 优先走 exports/main 的解析结果，拿不到再退回 lib/index.cjs
        try {
          return requireFrom.resolve(KERNEL_PACKAGE)
        } catch {
          const fallback = join(pkgDir, 'lib', 'index.cjs')
          if (existsSync(fallback)) return fallback
        }
      }
    } catch {
      /* 换下一个 anchor */
    }
  }
  return undefined
}

/**
 * 加载 schemastery 的 Schema 对象（默认导出）。
 *
 * @param {string} [profileDir] - `process.env.DSH_PROFILE_DIR`。
 * @returns {Promise<object | undefined>} Schema 命名空间，失败返回 undefined（不抛）。
 */
export async function loadSchema(profileDir) {
  const entry = resolveKernelEntry(profileDir)
  if (entry === undefined) return undefined
  try {
    const mod = await import(pathToFileURL(entry).href)
    const candidate = mod.default ?? mod
    if (typeof candidate !== 'function' && typeof candidate !== 'object') return undefined
    return candidate
  } catch {
    return undefined
  }
}
