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

## 安装

同仓根 README 的标准步骤：

1. 把本目录拷到 profile 的插件目录：

   ```
   %USERPROFILE%\.dsh\profiles\desktop\plugins\git-status\
   ```

2. 在该 profile 的 `package.json` 里声明依赖（左边必须等于本包 `name`）：

   ```jsonc
   "dependencies": { "h-dsh-git-status": "file:plugins\\git-status" }
   ```

3. 在 profile 目录内执行 `pnpm install`，重启 DSH，打开 **设置 → 插件**，把本插件的开关打开。

4. 本插件特有的一步：确认 `git` 可在 PATH 中直接执行（`git --version` 有输出）。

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
- API 路由 `GET /api/gitstatus` **无鉴权**，只应在本机回环地址下使用；响应含仓根绝对路径（草稿需要），不含文件内容。
- 客户端热更新免重启；改 `lib/index.js`（host 半身）需重启。

## 许可

MIT（见仓根 [LICENSE](../LICENSE)）
