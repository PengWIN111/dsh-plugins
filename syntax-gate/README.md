# syntax-gate · 语法闸

回合即将收尾时，把**本轮改过的** `.cjs` / `.js` / `.mjs` 过一遍语法检查；不过就把错误回灌给模型，
让它接着改。模型因此没法在红灯下宣布完工。

> 包名 `h-dsh-syntax-gate` · 运行期 Node ≥ 18 · 桌面端 DSH `0.2.2` 实测

## 它解决什么

「我改完了」是模型自己说的。它可能漏看，也可能急着收工 —— 语法错是最常见、最容易被自己漏掉、
也最适合机器判定的那一类。本插件把这句话变成一次检查：

```
模型说「做完了」
      ↓
agent/turn-stopping（回合即将关闭）
      ↓
查本轮改过的脚本 ──通过──→ 照常收工，你感觉不到
      ↓ 不通过
agent.steer(错误摘要) ──→ 本轮不结束，多走一步，模型必须先修
```

## 两个设计取舍（都不显然，写下来免得被"优化"掉）

**① 用 `agent/turn-stopping` + `agent.steer`，不用 Claude Code 的 Stop 钩子。**
`@deepseek-ai/dsh-hooks-claude-code` 在本机 profile 里根本解析不到（fail-open），
条目挂着也加载不了 —— 2026-11-03 踩过一次，结论在 `~\.dsh\cordis.patch.yml`。
`agent/turn-stopping` 是 **serial** 事件，没有否决位，**拦不住**收尾；官方给的正路是
`agent.steer(message)`：塞一条 user 消息进 `inbox.next-step`，循环看到它非空就**不结束本轮**。
`dsh-workspace-changes` 与 `dsh-plan-mode` 走的是同一条路。

**② CJS 走 `vm.compileFunction`，ESM 才起 `node --check`。**
实测（Node v24.21.0）：`compileFunction` 与 `node --check` 对 `.cjs` **逐例同判**，
包括「顶层 return 合法」这条 —— 曾经的 `vm.Script` 方案在这里误报过。
成本差 500 倍：10 个文件 2.1 ms vs 1274 ms（每次 spawn 约 116 ms）。
`.mjs`、以及最近 `package.json` 声明 `"type":"module"` 的 `.js` 用不了快路
（import 会报 "Cannot use import statement outside a module"），
而 `vm.SourceTextModule` 需要 `--experimental-vm-modules`，宿主没开 —— 所以 ESM 才付费起进程。

## 装

```powershell
# 从插件仓装（先完全退出 DSH）
dsh plugin --profile desktop add ./syntax-gate
```

装完**完全重启** DSH（host 侧注册工具的插件不吃热重载）。

## 配置

`cordis.patch.yml` 里的 `config` 是**整段替换**，漏键会静默落回下面这些默认值：

| 键 | 默认 | 说明 |
|---|---|---|
| `enabled` | `true` | 总开关 |
| `mode` | `enforce` | `enforce` = 红灯回灌；`report` = 只记日志不打扰（上线先看两周用这个） |
| `maxSteersPerTurn` | `2` | **本会话连续**回灌上限。不按轮记 —— 按轮记等于每轮重新发配额，上限形同不存在。**用尽即熔断**：停止检查与回灌，直到文件全部修好才重新获得配额 |
| `maxFilesPerTurn` | `40` | 单次检查文件上限。**超出部分不丢**：放回待查清单下一轮继续，且在回灌文本里点名「另有 N 个本轮没检查」 |
| `extensions` | `.cjs .js .mjs` | 参与检查的扩展名 |
| `excludedSegments` | `node_modules .git` | 路径段命中即跳过 |
| `debug` | `false` | 通过时也打一条 warn |

## 边界（不假装挡住）

- **只管语法**，不管语义、类型、测试是否通过 —— 那是 `收尾.cjs --check` 的事，两者分工不重叠。
- 只管经 `ctx.fs` 落的写（write / edit / str_replace_editor / 移动 / 补丁都覆盖）。
  直接用 `node:fs` 写的**插件自身副作用**不在其中。
- 判红的文件会**跨回合继续盯**，直到它真的通过。这是「只回话不改文件」绕不过去的原因，
  也是它与"每轮只看新改动"的关键差别。
- 配额用尽后**熔断**：停止检查与回灌（不是只停回灌）。理由：回了不修，再查也只是每轮白花时间，
  而且日志里每轮一条 `fail` 会让人误以为闸门还在工作。
- 会话级状态在 `session/disposed` 释放。

## 判据

```powershell
node test/gate.test.js     # 19 条，全绿才算过
```

⚠ **别加 `--test`**：`node --test` 会再 spawn 一个子进程，本机受限令牌下必 `spawn EPERM`，
看起来像"插件坏了"，其实是环境。直接跑同一个文件，`node:test` 照样报告 19 条。

负控纪律：每条断言都要在实现退化时能红。已有的例子（都在开发期真的抓到过 bug）：

| 判据 | 实现退化时 |
|---|---|
| 「只回话不改文件」 | 去掉跨回合欠账 ⇒ 立刻红 |
| 「上限生效」 | 把计数改回按轮 ⇒ 立刻红 |
| 「配额用尽后不再每轮白查」 | 把熔断挪到扫文件之后 ⇒ 立刻红（实测：删熔断块红 7 条） |
| 「截断不许静默丢」 | 去掉顺延放回 ⇒ 立刻红 |
| 「顶层 return」 | 换回 `vm.Script` 方案 ⇒ 立刻误报 |

⚠ 判据读诊断日志时**必须用唯一会话名**（`uniqueSession()`）：日志是追加的，固定 sessionId
跨多次运行会累积（实测同一名字跑到第 8 遍时数是 14，判据假红）。

## 诊断

`%TEMP%\h-dsh-syntax-gate\gate.jsonl`，每行一个 JSON：

| `event` | 含义 |
|---|---|
| `wire` | 哪条 seam 挂上没有（装载期唯一的线索） |
| `pass` | 本轮查了几个、顺延几个、耗时 |
| `fail` | 本轮查了几个、红了几个、顺延几个、当前配额、耗时、逐条摘要 |
| `steer` | 回灌了第几次 |
| `ceiling` | 配额用尽已熔断（此后本会话不再检查） |

宿主 `console.warn` 不落盘，所以插件自己写文件 —— 装载失败时这里是唯一的线索。

## 许可

MIT
