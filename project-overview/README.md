# h-dsh-project-overview · 项目一览

Turns a folder of Markdown status pages into a single-page project board: it parses each page's `> 工作：` line, renders a read-only derived dashboard with status filters, and offers guarded write actions plus copy-ready resume prompts.

> DSH plugin for DeepSeek Harness desktop · 依赖：Node 内置 + 系统 `git`（只在删除前的预检用）；无 API Key、不联网

## 它做什么

- 侧栏多一个「项目一览」入口，打开就是一整页看板：顶部状态计数 chips（在做 / 在等 / 做完了 / 弃用了，外加按需出现的「卡住」「超期」）、搜索框（项目名 / 下一步 / 路径）、每个项目一张卡片。
- **没有数据库**：打开时扫描工作区里两类 Markdown 页，解析页内 `> 工作：` 那一行；看板是**派生视图、不落盘**，页文件仍是唯一真源。
- 卡片可展开只读详情：按标题挑选「现状 / 决策 / 结论废案 / 指针」四块正文呈现（白名单 Markdown 渲染，全部走文本节点，不注入 HTML）。
- 一键复制 **继续** / **重新规划** 引用（以 `@<相对路径>` 开头的提示句，粘到输入框回车即可）；浏览器拦了剪贴板就弹手动复制框，还能换一句兜底文案。
- 三类写操作，**只改页内那一行**：「改状态…」「改复核日…」「归档」（可撤销）、「删除页…」（二级确认 + git 预检）。
- host 半身注册三条本地 HTTP 路由 `/api/project-overview/{list,detail,action}`；页面每 10 秒轮询一次，窗口失焦 / 页面隐藏时暂停，回到前台立刻补一次。

## 安装

官方安装通道是 `dsh plugin --profile desktop add <spec>`：它把参数转给 profile 目录的 pnpm，并把声明了 `dsh.bundle` 的包追加进该 profile 的 `dsh.profile.bundles`（新装的组合包默认启用）。**不要**手工把目录拷进 `plugins\` 再往 `package.json` 里加 `file:` 依赖——那不是官方路径，装完常常不生效。

前置：DSH Desktop **至少启动过一次**（首次启动才会建好 `desktop` profile），**执行安装命令前先完全退出 DSH**。三种通道任选，按当前可用性排序；包名 `h-dsh-project-overview`。

**① 从本仓本地目录装（现在就能用）**

```powershell
git clone <仓库地址> dsh-plugins
cd dsh-plugins
dsh plugin --profile desktop add ./project-overview
```

**② tarball（离线分发 / 内网传递）**

```powershell
cd project-overview
pnpm pack                        # 产出 h-dsh-project-overview-0.1.0.tgz
dsh plugin --profile desktop add ./h-dsh-project-overview-0.1.0.tgz
```

**③ npm（发布后可用）**

```powershell
dsh plugin --profile desktop add h-dsh-project-overview
```

装完**重启 DSH**，打开 **设置 → 插件**（或侧栏「插件」页），确认它已安装、开关是开的。

本插件还有一步：**让插件知道你的工作区根**。不写也能用——插件按 `workspaceRegistry` 列出的工作区、`DSH_WORKSPACE` / `DSH_WORKSPACE_ROOT` 环境变量的顺序自动解析（桌面端进程的 cwd 是 profile 目录，靠它猜不到）。要钉死就在 profile 层 patch 里用同 id 的行覆盖：

```yaml
- insert:
    - id: h-dsh-project-overview
      name: h-dsh-project-overview
      config:
        workspaceRoot: <你的工作区根目录>
```

注意 **id 级覆盖是整份替换、不深合并**：包内 patch 只声明了这一行、没有其它 `config:` 键，所以覆盖它不会丢东西。

## 前置条件

| 项目 | 要求 |
|---|---|
| DSH | Desktop 0.2.1 系列 |
| 操作系统 | 平台中立 |
| 宿主能力 | 需要 `webServer` 服务（桌面端自带；缺它插件在加载期直接抛错） |
| 外部命令 | 系统 `git`（**只在删除页前的预检用**；不用删除功能就不需要） |
| 工作区 | 需已有一个工作区根目录，且（若要看到卡片）里面有 `记忆库/` 与 `交接/` 两个目录 |
| 环境变量 / API Key | 无。可选 `DSH_WORKSPACE` / `DSH_WORKSPACE_ROOT` 兜底工作区根 |

## 使用

### 页格式（唯一真源）

页内必须有一行工作状态（**在前 20 行内**；不要假设它是第 1 行，放在页首引用块里最稳）：

```text
> 工作：在做（下一步：跑通专家评审 v2） · 复查 2026-11-04 · 复核 2026-10-21
```

| 部分 | 必填 | 格式 |
|---|---|---|
| 状态 | 是 | 四词之一：`在做` / `在等` / `做完了` / `弃用了` |
| 括号原因 | 是 | 在做→`下一步：…`；在等→等谁/等什么；做完了→结论；弃用了→理由 |
| 复查 | 否 | `YYYY-MM-DD`（在等的跟进日） |
| 复核 | 否 | `YYYY-MM-DD`（上次人工确认日；超过 90 天＝超期） |

- **扫描面**：工作区顶层两个固定目录 —— 卡片目录 `记忆库` 下的 `*.md`（不递归）、交接目录 `交接` 下的 `当前-*.md`。
- **不进看板**：`README.md` / `索引.md` / `模板.md`、子目录、交接目录里 `当前-*.md` 以外的文件（带日期的旧件、执行状态更新件等），以及**没有 `> 工作：` 行的页**（记为「未登记」，页脚只报数量；`list` 接口的 `skipped` 会逐条点名）。
- 状态写成别的词、或日期不是 `YYYY-MM-DD` ⇒ 该页不计入看板；`在做` 没写下一步、`在等` 没写等谁 ⇒ 打「卡住」标签。

### 第一次打开是空的：怎么开始

看板**没有示例数据，也不会自动建页**——它只认工作区顶层两个目录：卡片目录 `记忆库/` 下的 `*.md`（不递归）与交接目录 `交接/` 下的 `当前-*.md`。所以在一个陌生工作区里首次打开，页面上就是空的（若目录里有 md 但没工作行，页脚会报「另有 N 页没有工作行」）。

最小起手式（在工作区根执行）：

```powershell
mkdir 记忆库, 交接 -Force
@'
# 我的第一个项目

> 工作：在做（下一步：把这件事推进到可验收）
'@ | Set-Content -Encoding utf8 记忆库\示例项目.md
```

回到看板（或等 10 秒轮询 / 点「刷新」），这张卡会出现在「在做」筛选下。之后照下面的页格式继续写就行。

### 日常操作

1. 侧栏点「项目一览」。卡片上直接显示状态、下一步 / 原因、更新于、复查、复核、行数，以及「交接 / 卡住 / 超期」标签。
2. 点卡片展开详情：四块摘要（现状 / 决策 / 结论废案 / 指针）只读呈现；页面超过 200 KB 或命中敏感声明时只提示「需打开文件」。
3. 卡片上的「继续」把一句 `@<相对路径> 继续这个项目…` 复制到剪贴板；「⋯」菜单里还有「重新规划（复制引用）」「改状态…」「改复核日…」「删除页…」。
4. 「归档」把状态改成 `弃用了` 并保留原下一步，右下角 toast 里可以**撤销**（撤销会还原状态并把日期写回）。
5. 别人改了页文件，10 秒内自动刷新；点「刷新」立刻拉一次。写操作撞上「别处刚改过」会提示并让你「看最新重试」或放弃，**不会覆盖**。

## API（本地 HTTP）

三条 exact 路由，前缀 `/api/project-overview`。示例里的路径分隔符写作 `/`（Windows 上实际返回 `\`）。

### `GET /api/project-overview/list`

```jsonc
{
  "generatedAt": 1761000000000,
  "counts": { "在做": 3, "在等": 5, "做完了": 1, "弃用了": 0, "卡住": 1, "超期": 0, "total": 9 },
  "pages": [{
    "id": "<相对路径>",              // = path
    "path": "<相对路径>",
    "title": "页标题",
    "source": "handoff",             // handoff | card
    "status": "在做", "next": "…",
    "review": null, "reviewed": "2026-10-21",
    "updated": 1761000000000,        // 文件 mtime（epoch ms）
    "lines": 86,
    "stuck": false, "overdue": false, "overdueDays": 0
  }],
  "skipped": [{ "path": "<相对路径>", "reason": "未登记" }]
}
```

### `GET /api/project-overview/detail?path=<相对路径>`

```jsonc
{
  "path": "<相对路径>",
  "title": "页标题",
  "header": { "status": "在等", "reason": "等…", "review": "2026-11-04", "reviewed": "2026-10-21" },
  "updated": 1761000000000,
  "sha": "1a2b3c4d5e6f7788",          // = 写操作要带的 expectedUpdated 令牌
  "rawLength": 5210,
  "lines": 81,
  "sensitive": false,                  // true 时不返回 digest
  "digest": {
    "overview":    { "label": "现状",     "body": "…" },
    "decisions":   { "label": "决策",     "body": "…" },
    "conclusions": { "label": "结论废案", "body": "…" },
    "pointers":    { "label": "指针",     "body": "…" }
  }
}
```

### `POST /api/project-overview/action`

```jsonc
{ "action": "archive | set-status | set-review | delete",
  "path": "<相对路径>",
  "status": "在做",                    // set-status 必填
  "next": "…",                        // set-status：在做 / 在等 不得为空
  "reviewed": "2026-11-04",           // set-review：复核日（null = 清空），可同时给 review
  "expectedUpdated": "1a2b3c4d5e6f7788",
  "force": false }                    // delete：越过「状态为在做」的拦截
```

| action | 语义 |
|---|---|
| `archive` | 工作行改成 `弃用了（… 原下一步：…）`；回传 `oldLine` 供页面撤销 |
| `set-status` | 改状态四词 + 括号原因（正文一个字不动） |
| `set-review` | 改复核日（可同时改复查） |
| `delete` | 硬删文件；卡片目录里的页同时从该目录的索引页摘掉对应行并回写「在役 N 张」 |

响应：成功 `{ ok:true, updatedAt, sha, page?, oldLine? }`。错误码：`400` 参数 / `403` 越界 / `404` 不存在 / `409` 令牌不符（响应带最新摘要 `{ error, latest:{ sha, header, updatedAt } }`）/ `500`。
**幂等**：目标态与当前相同 ⇒ 200，不报 409。

## 配置

本插件**不导出 `Config` schema**，配置只从 patch 的 `config:` 段读：

| 字段 | 类型 | 默认 | 说明 |
|---|---|---|---|
| `workspaceRoot` | string | 无 —— 依次回退到 `workspaceRegistry` 列出的工作区、`DSH_WORKSPACE`、`DSH_WORKSPACE_ROOT` | **用户自行设置**：你的工作区根目录，必须是已存在的目录；相对路径的解析基准 |

## 数据去向与隐私

**只读写你自己的工作区，不联网。**

- 读：工作区里 `记忆库/*.md` 与 `交接/当前-*.md`（只读页首 8 KB 找工作行；展开详情时读整页，>200 KB 或勾了「敏感信息声明」的页不返回正文）。
- 写：只有你点的那三个操作会改页文件——改工作状态行、改复核日、归档/删除（删除前跑 `git` 预检），**不自动 commit**。
- 本地三条路由 `/api/project-overview/{list,detail,action}` **无鉴权**，只应在 `127.0.0.1` 回环地址下使用：同机程序能调用 `action` 改页。
- 无遥测、无远端请求：页内容与摘要都不出本地。

## 依赖与限制

- **扫描面写死**（没有对应配置键）：只有工作区顶层的卡片目录 `记忆库`（`*.md`，不递归）与交接目录 `交接`（`当前-*.md`）；UI 每 10 秒轮询一次，也不可配。
- 工作行必须在前 20 行内；`list` 每页只读前 8 KB 来找它（`lines` 需要全文，>200 KB 的页记为 0）。
- `detail` 只返回 ≤200 KB 的正文；超过、或页内「敏感信息声明」勾了「本卡含敏感信息」⇒ `sensitive:true` 且**不返回正文**，UI 只提示「需打开文件」。
- **删除要过 git 预检**：所在目录必须是 git 仓库、文件已被跟踪、没有未提交改动，且状态不是「在做」（否则要求先归档或带 `force`）。**没有 git 就不能删**。
- 接口只接受**相对路径**：`path.resolve` 后必须仍在页根内，`lstat` 拒链接 / reparse；`list` / `detail` 只读。
- 写操作带 sha256 前 16 位令牌（`expectedUpdated`）：写前读 → 校验令牌 → 原子写（同目录 tmp + rename）→ 复读比对；**保留原行尾**（CRLF / LF）；**不自动 commit**。
- 渲染是白名单 Markdown（标题 / 列表 / 表格 / 行内代码 / 链接），一律文本节点，**不使用 `dangerouslySetInnerHTML`**。
- 需要 `webServer` 服务：缺它插件在加载期直接抛错（`inject` 已声明，属于加载顺序异常）。
- 插件**不会自动建页、不迁移旧文件**：工作区里没有符合格式的页时看板就是空的（页脚会报「另有 N 页没有工作行」）。
- 内含的文案（四词状态、`继续` / `重新规划` 的引用句）在 host 与 client 两侧各有一份，改文案要两边同步。
- 改 `lib/client.js` 由客户端 HMR 生效，不用重启；改 `lib/index.js` / `lib/parse.js`（host 半身）需重启。
- 在 DSH Desktop 0.2.1 系列上验证。

## 许可

MIT（见仓根 [LICENSE](../LICENSE)）
