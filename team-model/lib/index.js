/**
 * h-dsh-team-model —— 让原生 Team 的队员（teammate）能单独指定模型 / 推理档位 / 角色套装
 *
 * ── 它补的洞 ──────────────────────────────────────────────────────────
 * `spawn_teammate` 的 schema 只有 name / description / prompt / context，**没有 model**；
 * 编队内部调用 `ctx.subagents.startActivation({ childId, provider, label, request:{prompt,parent}, signal })`
 * （0.2.1-rc.2 起的方法名；旧宿主叫 `startContinuable`，本插件两个名字都探）
 * **不带 agentOptions / agentPreset**，于是队员只能继承主会话的路由与套装。
 * 但注入点本身认这两样：
 *   `resolveChildAgentOptions(parent, request.agentOptions, childDepth)`
 *   ⇒ `{ ...父路由, ...requested, subagentDepth }`，且**路由一变、没显式给档位就清掉父的档位**；
 *   `request.agentPreset` ⇒ `childSessionMeta(..., request.agentPreset)` 参与子会话装配。
 *
 * ── 形态（2026-10-23 设置页改造）─────────────────────────────────────
 *   · 本文件是**薄壳**：`Service` 子类 + 转发 `mount()`；schema 在 `./config.js`，
 *     真逻辑在 `./core.js`（不 import 宿主包，工作区能直接测）。
 *   · 配置走插件 Config（`static Config`，四组字段**全部 volatile**）：宿主设置面板
 *     `form.mutate()` 写 profile 层 patch，volatile-only 变更走 `_commitVolatile()` **原地换引用**，
 *     不重装行、下次 spawn 立刻吃到新值（免重启）。
 *   · 注入包装在**每次 spawn 时**读 `this.config.*.get()`，绝不在 install 时快照。
 *   · 浏览器半身 `lib/client.js` 画插件页；健康行由本半身经 `webserver/index-inject` 的
 *     `global` 行交给它（`globalThis.__local_team_model__`）——真读探针，读不到就退灰态。
 *
 * ── 为什么 package.json 里声明了 `@deepseek-ai/*` 的 peer ─────────────
 *   宿主给 profile 插件的裸包解析靠运行时拦截（`dsh-app-boot` 的 ResolutionRouter 包装
 *   `resolveSync` / `Module._resolveFilename`，把宿主安装态那份递给插件）：
 *     · `file:` 装进 profile（本插件）⇒ 层类型 profile，`routeScoped` 自动转路由，**不需要** peer；
 *     · `link:` 装法 ⇒ 层类型 linked，`routeLinked` 只对**自己声明了该 peer** 的插件转路由。
 *   所以 peers 是「声明依赖 + 兜住 link: 装法」，`file:` 部署里不是硬要件；
 *   但纯 node 进程没有这套拦截 ⇒ 工作区测试只测 core.js / config.js（见 README §5-⑤）。
 *
 * ── 纪律 ──────────────────────────────────────────────────────────────
 * 官方文件零接触；包装全部可逆（ctx.effect 回收）；配置为空 / 关开关 = 与未装本插件完全一致。
 */
import { Service } from '@deepseek-ai/cordis'

import { Config } from './config.js'
import { mount } from './core.js'

export const name = 'h-dsh-team-model'

/** 插件本体：Service 子类 + `static Config`（模块级 `export const Config` 会被 unwrapExports 丢掉）。 */
export class LocalTeamModel extends Service {
  static Config = Config

  constructor(ctx, config) {
    super(ctx, 'localTeamModel')
    this.config = config
    mount(ctx, config)
  }
}

export default LocalTeamModel
export { Config as schema }
