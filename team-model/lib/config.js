/**
 * h-dsh-team-model —— 配置 schema（host 壳与真逻辑之外的单一块）
 *
 * ── 为什么单独一个文件 ────────────────────────────────────────────────
 * schema 只依赖 `@deepseek-ai/schemastery`（profile 里装得到、与宿主同版本 3.18.5），
 * 而 `lib/index.js` 还要 `@deepseek-ai/cordis` 的 `Service`。宿主对 `@deepseek-ai/*`
 * 的解析靠运行时拦截（`dsh-app-boot` 包装 `resolveSync` / `Module._resolveFilename`），
 * 纯 node 进程里没有这套拦截 ⇒ index.js 只能在宿主进程里加载。
 * 把 schema 拆出来，部署副本的「四组字段全 volatile / 表单认不认」就能在纯 node 下直接验。
 *
 * ── 四组字段全部 `.volatile()` 的理由 ────────────────────────────────
 *   · 只有 volatile 字段能经插件页表单写（否则 `Config field "…" is not volatile`）；
 *   · 普通字段变化会 remount 整行（有未注入窗口），热路径字段一个都不能漏；
 *   · 数组要**整体**标 volatile，元素内字段再标会被 schemastery 拒。
 * 字段语义见 README §4；`profiles` 是「档案」，`rules` 是「队员名 glob → 档案」。
 */
import z from '@deepseek-ai/schemastery'

export const Config = z.object({
  enabled: z.boolean().default(true).volatile(),
  debug: z.boolean().default(false).volatile(),
  profiles: z.array(z.object({
    id: z.string().min(1).required(),        // 不可改名：改了要联动改写所有规则
    provider: z.string().min(1).required(),
    model: z.string().min(1).required(),
    reasoningEffort: z.string().default(''), // 空 = 用目标模型自己的默认档
    preset: z.string().default(''),          // 空 = 继承队长的套装
  })).default([]).volatile(),
  rules: z.array(z.object({
    match: z.string().min(1).required(),     // 队员名 glob：* 任意串、? 单字符、整串、大小写不敏感
    profile: z.string().min(1).required(),
  })).default([]).volatile(),                // 数组顺序 = 命中顺序，第一条命中生效
})
