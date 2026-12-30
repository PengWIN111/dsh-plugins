# 压缩旋钮（h-dsh-compact-dial）

中文显示名「压缩旋钮」，英文 Compaction Dial，包名 `h-dsh-compact-dial`。给 DeepSeek Harness（0.4.0-rc.1）用的最小上下文压缩设置页：只把原生 `compaction-basic` 的五个字段显性化。

## 页面里有什么

1. **适配模型（多选）**：勾选要让阈值生效的模型，写入 `modelPolicies`。
2. **触发阈值（tokens）**：默认 `400000`。原生只认 `thresholdRatio` 比例，插件按每个模型窗口换算成 `(T + 0.5) / W`，保证向下取整后正好是 `T`。
3. **自动压缩**：写顶层 `auto`（全局开关）。
4. **压缩后原样保留最近对话**：写所选模型策略里的 `retainTail: true` + `retainRatio: 0.16`。
5. **摘要模型**：写所选模型策略里的 `summarizationProvider` / `summarizationModel`；留空表示跟随当前会话。
6. **恢复 DSH 原生默认**：清空适配模型、自动压缩打开、原样保留关闭、阈值回 400000、摘要模型跟随当前会话并保存；宿主对账后删除五个预设里的 `modelPolicies`。按钮下有一行小字：停用插件前先点恢复，等显示已恢复后再停用。

## 行为边界

- 只管理所选模型的 `modelPolicies`；每次对账按当前多选结果重建这张表（和 `dsh-compaction-tuner` 同一策略：表由插件拥有，不要手写别的模型策略）。
- 阈值超过引擎上限 `模型窗口 − 32768`、模型窗口未知、阈值非正整数时不写入，并在设置页显示原因。
- 改动经 `configEditor.edit()` 写入各预设的 `compaction-basic` 行；只对之后新建或重新加载的会话生效，当前已加载会话沿用旧配置。
- 设置保存后宿主每 1.5 秒对账一次；设置页每 2 秒读取一次只读状态（模型窗口、实际触发点）。
- 停用插件不会自动撤回已写入的预设；必须先点「恢复 DSH 原生默认」（或手工清掉预设里的 `auto` / `modelPolicies`）。

## 开发自检

```powershell
node --check lib/index.js
node --check lib/policy.js
node --check lib/client.js
node test/policy.test.mjs
node test/client-smoke.cjs
```

`client-smoke.cjs` 是离线冒烟：用替身 react / primitives / 宿主 ctx 跑 `lib/client.js`，验 inject 键（`remote:models`）、API 分卡片标题、已选计数、摘要下拉的 `API 名 · 模型名 (模型 ID)` 选项与勾选写回表单。改 UI 后必跑。

## 安装

插件页「添加插件」填本目录，或 `install_bundle` 指向本目录。

改 `lib/*.js` 后需重启桌面端（由用户手动点）；只改文档不用。

## 宿主接口要点（0.4.0-rc.1 实测）

- 宿主 Config 五个字段全 `volatile()`：`modelsText`、`thresholdTokens`、`autoText`、`retainTailText`、`summaryRouteText`。
- 客户端 `inject` 必须写 `remote:models`（冒号不是点号），写 `remote.models` 会永不就绪、设置页静默不注册。
- `entry.fiber.state === 2` 为 ACTIVE；`hmr.executing.exit(fn)` 用于脱离 HMR 事务创建定时器。
- 显示名走 `locale/zh.json` / `locale/en.json` 的 `meta.title` / `meta.description`。
