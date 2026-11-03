# h-dsh-git-status · 未提交提醒

Puts a dirty-file badge in the session header; one click lists uncommitted files of the registered workspace repositories and can drop a ready-to-edit commit request into the input box — it never stages, commits or sends anything.

> DSH plugin for DeepSeek Harness desktop · 依赖：外部程序 `git`（需在 PATH 中）

## 它做什么

- 在**会话头右侧工具组**加一枚 28×28 的循环箭头图标按钮（注册 `order: -20`，排在同组最左）。
- 按钮角上显示**未提交条目总数**的红色角标（>99 显示 `99+`）；查询失败时显示橙色 `!`。
- 点一下 → 展开气泡，按仓分组列出：仓名、未提交条数，以及 `git status --porcelain -z` 解析出的每条「状态码 + 路径」（等宽字体显示）。单仓超过 200 条则标注「列表已截断」。
- 气泡底部按钮：
  - **填入草稿**：把一段中文提交指令（仓名、仓根路径、逐条文件清单）填进**当前会话输入框**——只填不发送，按回车才发。
  - **复制草稿**：同样内容写进剪贴板（拿不到草稿接口时的退路）。
  - 干净时只有 **重新检查**。
- **只读、安全边界明确**：后端只跑 `git status`，不 stage、不 commit、不写工作区任何文件；仓列表由插件自己解析，**不接受调用方传仓路径**。
- **不做定时轮询**：点击、窗口切回可见、窗口重新获得焦点时才查；客户端 2 秒防抖 + 3 秒超时，服务端同一次结果 2 秒内复用、并保证同一时刻只有一次查询在飞。

## 附带：git add 硬约束（宿主原生 guard · 2026-11-03 起）

这个插件除了角标，还承担本工作区的**一条硬约束**：禁止「暂存整个工作区」的 git 命令
（`git add -A` / `git add .` / `--all` / `:/` / `*`）。原因：本工作区会同时有别的会话在写，
`git add -A` 已实测卷走过对方 10 个未提交文件。

- **实现**：`lib/git-add-guard.js` 的 `gitAddVerdictOf`（纯函数）＋ `createGitAddGuard`；
  `lib/index.js` 的 `apply()` 里用 **`ctx.tools.guard(fn)`** 注册（因此 `inject` 多了 `tools`）。
  这个 seam 是**同步、单调**的：返回字符串即拒（拒因逐字交回模型）、`undefined` 放行，
  且任何守卫都不能 force-allow 别人已拒的调用。
- **与角标互不牵连**：装不上只 `warn` 一句，不拖累未提交角标那条链路。
- **判定口径**：按 `&&` `;` `|` `&` 与换行切段，只认**引号外**的 `git add` 命令词 ——
  所以 `git commit -m "禁用 git add -A"` 这种**描述**不会误拦；`git add -- <显式路径>`
  与 `git add -u`（只动已跟踪文件）也不拦。
- **日志**：`~\.dsh\state\h-dsh-git-status\guard.log`，一行一条 JSON。
  `{"event":"native-guard","guard":"git-add","action":"install","ok":true,…}` ＝ 本版已加载且守卫装上；
  拦截时另写一行 `describe()` 统计（**不含命令原文**，可长期留档）。
- **失败策略是 fail-open**：`exec` 形状读不懂 ⇒ 放行并计入 `stats.unreadable`。
  理由：fail-closed 会让「所有 shell 命令全被拒」，宿主改一次 `exec` 形状就瘫掉会话，
  比漏拦一条 `git add -A` 严重得多；漏拦靠 `unreadable` 计数暴露。
- **已知绕过面**（不假装挡住）：`run_code`（PTC）里拼的命令、`cmd /c` / `pwsh -Command` 二段解析、
  `git -c … add`、把 `git add` 经 `xargs` 喂进去、以及任何不经 `pwsh` / `bash` 工具的写入。
- **迁移自**：2026-11-03 从 `local-personal-superagent` 插件剥离而来（工作区级约束不该挂在业务插件上）。
  `工具\hooks\git-add-guard.cjs --check` 有一条**反向断言**：superagent 侧一旦再出现
  `createGitAddGuard` / `gitAddVerdictOf` 就报红——防止两份 guard 同时装、同一条命令判两次。

## 安装

官方安装通道是 `dsh plugin --profile desktop add <spec>`：它把参数转给 profile 目录的 pnpm，并把声明了 `dsh.bundle` 的包追加进该 profile 的 `dsh.profile.bundles`（新装的组合包默认启用）。**不要**手工把目录拷进 `plugins\` 再往 `package.json` 里加 `file:` 依赖——那不是官方路径，装完常常不生效。

前置：DSH Desktop **至少启动过一次**（首次启动才会建好 `desktop` profile），**执行安装命令前先完全退出 DSH**。三种通道任选，按当前可用性排序；包名 `h-dsh-git-status`。

**① 从本仓本地目录装（现在就能用）**

```powershell
git clone <仓库地址> dsh-plugins
cd dsh-plugins
dsh plugin --profile desktop add ./git-status
```

**② tarball（离线分发 / 内网传递）**

```powershell
cd git-status
pnpm pack                        # 产出 h-dsh-git-status-0.1.0.tgz
dsh plugin --profile desktop add ./h-dsh-git-status-0.1.0.tgz
```

**③ npm（发布后可用）**

```powershell
dsh plugin --profile desktop add h-dsh-git-status
```

装完**重启 DSH**，打开 **设置 → 插件**（或侧栏「插件」页），确认它已安装、开关是开的。

本插件没有额外的安装脚本；但请确认 `git` 可在 PATH 中直接执行（`git --version` 有输出）。

## 前置条件

| 项目 | 要求 |
|---|---|
| DSH | Desktop 0.2.1 系列 |
| 操作系统 | **Windows**（实测平台；代码无 Windows 专属 API，macOS / Linux 未验证） |
| 外部命令 | `git` 需在 `PATH` 中（`git --version` 有输出） |
| 运行期依赖 | Node 内置（`node:child_process` 调 git） |
| 环境变量 / API Key | 无 |

## 使用

1. 打开任意会话：标题栏右侧工具组出现循环箭头按钮，角标是**所有被检查仓**的未提交条目总数。
2. 点按钮 → 气泡里看是哪个仓、哪几个文件。
3. 想让我（或任意会话里的智能体）接手提交：点 **填入草稿**，输入框里会出现一段包含仓名、仓根路径和文件清单的中文指令；**确认后再按回车**。
4. 再点一次按钮收起气泡；气泡里拿不到草稿接口时会显示探测原因，并退化为复制。

会被检查的仓（固定列表，不可在界面上改）：

- `workspaceRegistry` 中已注册、且根目录存在 `.git` 的工作区（worktree / submodule 的 `.git` 文件也认）。
- 另外 `%USERPROFILE%\.dsh`（若它本身是 git 仓）。
- 非 git 工作区与不存在的目录不会出现在列表里。

## 配置

**本插件无可配置项**（没有 `Config` schema）。仓列表由 DSH 的工作区注册表自动推导，没有配置文件或环境变量入口。

## 数据去向与隐私

**不外传、不联网。**

- 后端只执行只读的 `git status --porcelain -z`；不 stage、不 commit、不改工作区文件。
- 本地路由 `GET /api/gitstatus` **无鉴权**，只应在 `127.0.0.1` 回环地址下使用：响应里含**仓根绝对路径**与文件清单（「填入草稿」需要），但**不含文件内容**。
- 查询结果**不落库、不缓存到磁盘**、不发给任何远端，只在内存里供当前会话的按钮复用；git 的 stdout / stderr 会经系统临时目录下的 `h-dsh-git-status\` 落成临时文件（避开管道捕获），用完即删。

## 依赖与限制

- **需要 `git`**：`spawn('git', …)` 直接调 PATH 里的 git；找不到时报「无法启动 git」。
- **平台**：仅在 Windows 实测（`windowsHide`、超时强杀；临时文件写在系统临时目录的 `h-dsh-git-status/` 下、用完即删）。代码本身无 Windows 专属 API，但 macOS / Linux 未验证。
- 每个仓 **8 秒超时**，多仓**串行**执行（不并发起多个 git）；单仓失败只显示该仓错误，不影响其它仓。
- 每仓最多回 **200 条**文件（超出置 `truncated`），气泡里显示「列表已截断」。
- 条目数口径：`git status --porcelain -z` 下每条 `XY <path>` 记一条；`R`/`C` 记录后面紧跟的原路径不计数、不进列表——所以「条目数」与 `git status` 普通文本输出的**行数**不一定相同（一次已 stage 的改名是 1 条 / 2 个路径）。
- 未提交数是**整仓事实**，不按会话归因；多个会话头共用同一份查询结果，因此同一时刻不会每个会话各查一次。
- 状态**不缓存在磁盘**：点击即现跑，所以窗口一直开着不会自动更新，需要点击或切回窗口。
- 「填入草稿」依赖 DSH 的 `sessions` / `conversation` 服务（`conversation.input.for(actx).setDraft`）；宿主不带该接口时自动退化为复制，并把探测原因写在气泡里。**从不自动发送**。
- 草稿文本是固定的中文模板（仓名 + 仓根绝对路径 + 文件清单），内容会随本仓库版本演进，不建议脚本去解析它。
- API 路由 `GET /api/gitstatus` **无鉴权**，只应在 `127.0.0.1` 回环地址下使用；响应含仓根绝对路径（草稿需要），不含文件内容。
- 客户端热更新免重启；改 `lib/index.js`（host 半身）需重启。

## 许可

MIT（见仓根 [LICENSE](../LICENSE)）
