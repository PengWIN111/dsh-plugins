# h-dsh-team-model · 团队模型

Gives each team teammate in DeepSeek Harness its own provider, model, reasoning effort and agent preset — matched by teammate-name glob, and edited live from the plugin's own settings page.

> DSH plugin for DeepSeek Harness desktop · 依赖：无外部程序、无 API Key（需宿主提供编队服务；peer 依赖 `@deepseek-ai/cordis` / `@deepseek-ai/schemastery` 由 DSH 自带）

> **【2026-11-30 停用警示】** 本机运行版 `0.2.2-rc.5` 的 `dsh-agent-team` 已无 `spawnTeammate`，本插件的队员名采集点（`lib/core.js:215`）会落 `method-missing`，健康行仍显示「注入正常」（假绿）。**插件当前已停用**（不在 `dsh.profile.bundles`）；启用前必须先改造采集点：改用 `spec.name`，见 `文档\DSH升级0.2.2-rc.2-兼容性预检-2026-11-12.md` §10。

## 它做什么

- **补原生编队的缺口**：`spawn_teammate` 的参数里没有 `model`，队员只能继承队长的路由与套装。本插件在**每次 spawn 时**按队员名补上 `agentOptions`（`provider` / `model` / `reasoningEffort`）与 `agentPreset`。
- 在 **设置 → 插件 → 本地 → 团队模型 → 配置** 里给一整页表单（槽位 `plugins.row.config`）：左栏「角色档案」、右栏「匹配规则」，另有一条「兜底 `*`」快捷行和页头总开关。
- 页头一行**健康态**：`注入正常`（绿）/ `降级`（黄，带原因）/ `未知`（灰，探针里没有本进程的安装记录）。
- 规则**自上而下、第一条命中即停**；`match` 是队员名 glob（`*` 任意串、`?` 单字符、整串匹配、大小写不敏感）。
- 只补空缺：调用方显式给的 `agentOptions` / `agentPreset` **优先**，本插件不覆盖。
- 配置为空、或关掉总开关 ⇒ 行为与未装本插件**完全一致**（注入包装随时可卸载并还原原型）。

## 安装

官方安装通道是 `dsh plugin --profile desktop add <spec>`：它把参数转给 profile 目录的 pnpm，并把声明了 `dsh.bundle` 的包追加进该 profile 的 `dsh.profile.bundles`（新装的组合包默认启用）。**不要**手工把目录拷进 `plugins\` 再往 `package.json` 里加 `file:` 依赖——那不是官方路径，装完常常不生效。

前置：DSH Desktop **至少启动过一次**（首次启动才会建好 `desktop` profile），**执行安装命令前先完全退出 DSH**。三种通道任选，按当前可用性排序；包名 `h-dsh-team-model`。

**① 从本仓本地目录装（现在就能用）**

```powershell
git clone <仓库地址> dsh-plugins
cd dsh-plugins
dsh plugin --profile desktop add ./team-model
```

**② tarball（离线分发 / 内网传递）**

```powershell
cd team-model
pnpm pack                        # 产出 h-dsh-team-model-0.2.0.tgz
dsh plugin --profile desktop add ./h-dsh-team-model-0.2.0.tgz
```

**③ npm（发布后可用）**

```powershell
dsh plugin --profile desktop add h-dsh-team-model
```

装完**重启 DSH**，打开 **设置 → 插件**（或侧栏「插件」页），确认它已安装、开关是开的。

本插件没有额外的安装脚本；但请确认宿主的**编队（Team）功能可用**：插件靠 `subagents` 与 `agentTeams` 两个服务工作，后者只在编队功能挂载时存在；缺它时插件不会装注入包装，页头健康行会停在「未知」。

## 前置条件

| 项目 | 要求 |
|---|---|
| DSH | Desktop 0.2.1 系列（`startActivation` 这个方法名自 0.2.1-rc.2 起） |
| 操作系统 | 平台中立 |
| 外部命令 | 无 |
| 宿主能力 | 编队（Team）功能需可用（提供 `agentTeams`） |
| peer 依赖 | `@deepseek-ai/cordis` / `@deepseek-ai/schemastery` 声明为 optional，由 DSH 自带解析 |
| 环境变量 / API Key | 无 |

## 使用

1. **设置 → 插件 → 本地** 找到「团队模型」这一行，展开「配置」。
2. 左栏「角色档案」点 **＋ 新档案**，填 `id`（如 `exec`）、`provider`、`model`；「思考强度」留空＝用该模型自己的默认档，「套装」留空＝继承队长。**`id` 不可改名**，只能新建或删除。
3. 右栏「匹配规则」在输入框里输入队员名 glob 回车（如 `expert*`），再选它对应的档案。列表顺序就是优先级，用 ↑ ↓ 调整；想让最后一条兜住所有队员就勾「兜底 `*`」。
4. 点 **保存**。表单一律**先草稿后提交**：有未修的问题（档案 id 重名、模型不在当前目录里、规则指向不存在的档案）就存不下去；如果在别处改过配置，会提示「设置已在别处更新」并拒绝覆盖，只能「放弃并重读」。
5. 保存后**不用重启**：下一次拉起队员就按新规则注入。全部字段都是 volatile，写回是原地换引用，不重装插件行。

> 例：档案 `exec`（某 provider / 某 model / 高推理档）+ 规则 `expert*` ⇒ 之后所有名字以 `expert` 开头的队员都跑这个路由。

## 配置

配置走插件自己的 `Config` schema，四组字段**全部 volatile**（所以能在设置页里改、改完立刻生效）：

| 字段 | 类型 | 默认 | 说明 |
|---|---|---|---|
| `enabled` | boolean | `true` | 总开关。关掉＝完全不注入任何东西 |
| `debug` | boolean | `false` | 每次 spawn 额外往探针文件追加一条 `phase:"spawn"` 记录（命中哪条规则、最终注入了什么） |
| `profiles` | array | `[]` | 角色档案。元素字段：`id`（必填，不可改名）、`provider`（必填）、`model`（必填）、`reasoningEffort`（默认 `''`＝目标模型自己的默认档）、`preset`（默认 `''`＝继承队长套装） |
| `rules` | array | `[]` | 匹配规则。元素字段：`match`（必填，队员名 glob）、`profile`（必填，档案 `id`）。**数组顺序＝匹配顺序** |

`profiles` / `rules` 是整体 volatile 的数组（元素内字段不能再单独标 volatile，schemastery 会拒）。

## 数据去向与隐私

**全部本地，无网络请求。**

- 配置由 DSH 的 profile 设置层承载（`cordis.patch.yml` 里插件的 `config` 行），不离开本地。
- 打开 `debug` 时，探针文件 `.team-model-probe.jsonl` 落在 profile 根目录（`%USERPROFILE%` 下 `.dsh` 里的当前 profile），只记录规则命中的档位与注入的 `agentOptions`，供页头健康行读取。
- 插件不发起外部请求、不上报任何使用数据；模型调用本身由 DSH 宿主发出，与本插件无关。

## 依赖与限制

- 依赖宿主的两个**内部方法名**：`subagents.startActivation`（旧宿主叫 `startContinuable`，两个名字都会探）与 `agentTeams.spawnTeammate`。这不是公开 API，**DSH 升级可能改名**；改名后包装装不上，健康行会明确给出「已装但注入点失效（injectMethod missing）」或「没有包装上任何方法（宿主方法名可能又变了）」——看到黄灯就是这种情况，不是配置写错。
- 队员名靠 `AsyncLocalStorage` 从 `spawnTeammate` 传播到注入点；**不经编队 `spawnTeammate` 拉起的子代理没有名字**，因此不会命中任何规则（这正好是「只管队员、不管普通子代理」的边界）。
- 页头那句「队员递归：已封顶（全局 maxDepth=1）」是写死的提示文案，不是本插件的配置项，也不代表本插件在限制递归。
- 探针文件 `.team-model-probe.jsonl`：默认落在 profile 根目录（`%USERPROFILE%` 下 `.dsh` 里的当前 profile），没有 profile 上下文时退化到插件目录的上一级。健康行只读它末尾 16 KB；打开 `debug` 后它会持续增长，可随时删掉。
- 插件**不校验** `model` 是否真实存在：设置页会用模型目录做提示与校验，但手工改 patch 能写入不存在的路由，错误要等到 spawn 时才由宿主报出。
- 注入用「实例 + 原型」两层包装（任一层失效另一层兜住，不会重复执行）；注册与卸载都走 `ctx.effect`，关掉插件行会还原原型，不留全局状态。
- client 半身是手写 bundle（`window.__ModuleLoader__.load`）：改 `lib/client.js` 由客户端 HMR 生效，不用重启；改 `lib/index.js` / `config.js` / `core.js`（host 半身）需重启。
- `peerDependencies` 里的 `@deepseek-ai/cordis`（`^4.0.1`）与 `@deepseek-ai/schemastery`（`^3.18.5`）声明为 optional：`file:` 装法由宿主解析，`link:` 装法则需要它们能被解析到。
- 在 DSH Desktop 0.2.1 系列上验证（`startActivation` 这个方法名自 0.2.1-rc.2 起）。

## 许可

MIT（见仓根 [LICENSE](../LICENSE)）
