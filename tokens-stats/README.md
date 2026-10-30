# h-dsh-tokens-stats · Token 统计

Adds a sidebar entry that opens a token-usage dashboard — hour/day buckets, per-model breakdown and cache hit rate — aggregated from local DSH session logs, entirely on this machine.

> DSH plugin for DeepSeek Harness desktop · 依赖：Node 内置（`node:fs` / `node:path` / `node:zlib` 的 zstd 解压）；无外部程序、无 API Key

## 它做什么

- 在侧栏底部、**设置按钮旁边**加一枚柱状图图标按钮（收起态为圆形图标，展开态带「Tokens统计」文字）。
- 点开一个 800px 宽的弹窗（仿设置页外观，右上角 `↻` 刷新、`✕` 关闭，Esc 或点遮罩也能关）：
  - **顶部 5 张统计卡**：总 token、输入缓存命中、输入未命中、输出、缓存命中率。
  - **堆叠柱状图**：按模型分段着色，Y 轴 5 档刻度 + 虚线网格，鼠标悬停出明细 tooltip（该时段总量、每模型的输入/缓存命中/未命中/写缓存/输出，推理 token 单独列出）。
  - **图例**：每个 provider · model 一行的累计用量。
- **时间段**：当天（按小时）、最近 7 天、最近 30 天、本月、半年（按月）。
- host 半身注册 `GET /api/tokens-stats/summary?range=<today|7d|30d|month|halfyear>`，扫描 DSH 会话日志并聚合后返回 JSON。
- **全程本地**：只读本地会话日志、只在本地 HTTP 上返回数字，不进模型、不上传。

## 安装

官方安装通道是 `dsh plugin --profile desktop add <spec>`：它把参数转给 profile 目录的 pnpm，并把声明了 `dsh.bundle` 的包追加进该 profile 的 `dsh.profile.bundles`（新装的组合包默认启用）。**不要**手工把目录拷进 `plugins\` 再往 `package.json` 里加 `file:` 依赖——那不是官方路径，装完常常不生效。

前置：DSH Desktop **至少启动过一次**（首次启动才会建好 `desktop` profile），**执行安装命令前先完全退出 DSH**。三种通道任选，按当前可用性排序；包名 `h-dsh-tokens-stats`。

**① 从本仓本地目录装（现在就能用）**

```powershell
git clone <仓库地址> dsh-plugins
cd dsh-plugins
dsh plugin --profile desktop add ./tokens-stats
```

**② tarball（离线分发 / 内网传递）**

```powershell
cd tokens-stats
pnpm pack                        # 产出 h-dsh-tokens-stats-1.0.0.tgz
dsh plugin --profile desktop add ./h-dsh-tokens-stats-1.0.0.tgz
```

**③ npm（发布后可用）**

```powershell
dsh plugin --profile desktop add h-dsh-tokens-stats
```

装完**重启 DSH**，打开 **设置 → 插件**（或侧栏「插件」页），确认它已安装、开关是开的。

本插件没有额外的安装步骤：它读的是 DSH 自己的会话日志，装好开开关即可。

## 前置条件

| 项目 | 要求 |
|---|---|
| DSH | 0.1.5+（依赖分代会话日志格式 `session.jsonl` / `session.vN.jsonl`）；在 Desktop 0.2.1 系列上验证 |
| 操作系统 | 平台中立 |
| 外部命令 | 无 |
| 运行期 Node | **≥ 22.15**（用 `node:zlib` 的 `zstdDecompressSync`；DSH 自带运行时满足，无需另装） |
| 环境变量 / API Key | 无。可选 `DSH_HOME`：非空则用它作为数据源根，否则 `%USERPROFILE%\.dsh` |

## 使用

1. 侧栏底部、设置按钮旁出现柱状图按钮，角上不显示数字（本插件无角标）。
2. 点一下打开统计弹窗；默认「当天」。
3. 点时间段按钮切换；切换会重新请求一次接口。
4. 右上 `↻` 强制重扫刷新；`Esc` / `✕` / 点遮罩关闭。
5. 首次打开要扫历史日志，会有几秒的「统计中…」；之后靠本地账本缓存增量跳过。

## 配置

**本插件无可配置项**（没有 `Config` schema）。数据源位置自动判定：环境变量 `DSH_HOME`（非空则用），否则 `%USERPROFILE%\.dsh`。

## 数据去向与隐私

**只在本地读写，不上传。**

- **读**：本地 DSH 会话日志（`%USERPROFILE%\.dsh` 下的会话目录，或 `DSH_HOME` 指向的位置）；只解析 `assistant/message` 里自带的 `usage` 数字。
- **写**：只有一份本地账本缓存 `%USERPROFILE%\.dsh\storages\tokens-stats\ledger.json`（原子替换写入，随时可删，删掉下次重扫）。
- **不发网络请求**：数字不进模型、不进对话、不回传任何远端；统计数字只经本地 HTTP 返回给浏览器。
- 本地 HTTP 路由**无账号鉴权**，但强制只认回环：`Origin`（若有）与 `Host` 都必须是回环主机名（`127.0.0.1` / `localhost` / `[::1]`），否则 403。因此经局域网 IP 打开桌面端时面板不工作（与写请求同口径）。接口会返回 `provider` / `model` 名，属「本机同用户可见」，不做脱敏。

## 依赖与限制

- **需要 Node ≥ 22.15**：解压 `.zstd` 会话日志用 `node:zlib` 的 `zstdDecompressSync`；运行时没有该导出时插件**加载即失败**（明文日志不受影响，但模块解析这一步过不去）。
- **依赖 DSH 0.1.5+ 的分代会话日志格式**：`session.jsonl[.zstd]`（代 0）/ `session.vN.jsonl[.zstd]`（代 N）。每个会话目录只解析**代号最大**的那一个文件（跨代求和会把迁移后的历史双计）。日志格式变了会**静默统计为 0**，不报错。
- 只统计事件 `assistant/message` 且 `data.message.source.kind === 'model'` 的样本；取 `data.usage` 的 `inputTokens` / `cacheReadTokens` / `cacheWriteTokens` / `outputTokens` / `reasoningTokens`。子代理、工具调用不单独成项。
- 首次或文件变化后要**整文件解压 + 逐行解析**，大历史下首次打开较慢（无进度条）；之后按「文件 size + mtime」比对账本跳过未变会话。
- 会在 `%USERPROFILE%\.dsh\storages\tokens-stats\ledger.json` **写一份账本缓存**（原子替换写入）；随时可删，删掉下次重扫。会话日志被删而账本里还有记录时，会用账本里的旧数据兜底。
- 口径：**总 token** = 输入未命中 + 缓存命中 + 写缓存 + 输出（「输出」卡只算输出，推理 token 在 tooltip 明细里另标）；**缓存命中率** = 缓存命中 /（缓存命中 + 输入未命中），按 token 计。
- **只给 token 数，不折算成钱**：没有价格表，不显示费用。
- 时间分桶按**浏览器本地时区**；范围外的样本与未来时间槽会被丢弃（每个时间段固定留满空槽，柱状图宽度稳定）。
- API 路由**无账号鉴权**，但只服务回环 + 同源请求（细则见「数据去向与隐私」）；不提供写操作，全部是 GET。
- 侧栏入口靠 `sidebar.footer.action` 槽注册后**把按钮节点移进设置按钮所在容器**来并排（配 MutationObserver 兜底），DSH 侧栏结构调整时可能错位。
- 客户端热更新免重启；改 `lib/index.js`（host 半身）需重启。

## 许可

MIT（见仓根 [LICENSE](../LICENSE)）
