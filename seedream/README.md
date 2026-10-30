# h-dsh-seedream · AI 出图

Registers a `seedream_draw` tool that generates images through two switchable backends — ByteDance Seedream on Volcengine Ark and Qwen-Image on Alibaba DashScope — confirming model and resolution with the user first, then downloading the result into the workspace and embedding it into the chat.

> DSH plugin for DeepSeek Harness desktop · 依赖：插件**自带两条链路的出图脚本**（`scripts/`，纯 Node 内置模块）+ 你自备的 `ARK_API_KEY` / `DASHSCOPE_API_KEY`

> [!IMPORTANT]
> **密钥自备、永不外泄。** 本插件不附带任何 key，也不会把它写进插件配置、日志、结果或对话。
> 三种放法任选（环境变量 / `~/.dsh/.credentials.yaml` / `~/.dsh/.env`），见下方「给 Key」。
> **不要把 key 贴进对话**（模型能看到你输入的每个字），也不要提交进仓库或截图；
> `--check-key` 只报「从哪找到的」，不打印内容。key 一旦外泄，立即去火山方舟 / 阿里云百炼控制台轮换。

## 它做什么

- 注册工具 **`seedream_draw`**（`prompt` / `model` / `size` / `n` / `refImages` / `format`），按 `model` 前缀路由到两条后端链路：
  - **Seedream**（火山方舟 Ark · Images API）：`lite` / `pro` / `4-5` / `4-0`
  - **千问 图像生成与编辑**（阿里云百炼 DashScope）：`qwen-3.0-pro` / `qwen-3.0`，支持文生图与图生图 / 编辑
- **出图前弹两次窗**（走平台问答 seam，和内置 `ask_user_question` 同一个）：第一问选型号（请求里给的型号排首位并标「推荐」），第二问**按所选型号**生成合法分辨率选项 ⇒ 不会出现「千问 + 4K」这类非法组合；用户自己填的值优先。没有问答通道（无人值守会话 / 子代理）时**不报错**，按请求参数出图并在结果 `note` 里注明。
- 脚本返回后**立刻下载落盘**到 `outDir`，再用 `attachments.saveImage()` 存成会话附件 ⇒ 会话里自动出现图（接口返回的图片 URL 只保留 24 小时，落盘才是真结果）。
- 专用工具卡片（keyed 槽 `tool.call.toolview`，key = `seedream_draw`）：单图画大图、组图画 tile 网格、点图开灯箱；标题按 `model` 前缀写成「Seedream 出图」/「千问 出图」，出图中 / 失败各有状态行。
- 结果里附带可直接粘进正文的 `![说明](绝对路径)` 行：工具卡片会随本轮结束被折叠，**只有正文里的图片长期可见**。
- 张数与参考图按型号封顶（`pro` 只 1 张、`qwen-*` ≤6、其余 ≤15；参考图 Seedream ≤10 / 千问 ≤3），越界在调脚本之前就拦成可读错误。

## 安装

官方安装通道是 `dsh plugin --profile desktop add <spec>`：它把参数转给 profile 目录的 pnpm，并把声明了 `dsh.bundle` 的包追加进该 profile 的 `dsh.profile.bundles`（新装的组合包默认启用）。**不要**手工把目录拷进 `plugins\` 再往 `package.json` 里加 `file:` 依赖——那不是官方路径，装完常常不生效。

前置：DSH Desktop **至少启动过一次**（首次启动才会建好 `desktop` profile），**执行安装命令前先完全退出 DSH**。三种通道任选，按当前可用性排序；包名 `h-dsh-seedream`。

**① 从本仓本地目录装（现在就能用）**

```powershell
git clone <仓库地址> dsh-plugins
cd dsh-plugins
dsh plugin --profile desktop add ./seedream
```

**② tarball（离线分发 / 内网传递）**

```powershell
cd seedream
pnpm pack                        # 产出 h-dsh-seedream-0.1.0.tgz
dsh plugin --profile desktop add ./h-dsh-seedream-0.1.0.tgz
```

**③ npm（发布后可用）**

```powershell
dsh plugin --profile desktop add h-dsh-seedream
```

装完**重启 DSH**，打开 **设置 → 插件**（或侧栏「插件」页），确认它已安装、开关是开的。

装好后本插件还有两件事：

1. **给 Key**（必须自备，插件与脚本都不打印它）：`ARK_API_KEY`（Seedream / 火山方舟）、`DASHSCOPE_API_KEY`（千问 / 阿里云百炼）。三种放法任选，脚本按顺序找：
   - 环境变量：`ARK_API_KEY`（也认 `SEEDREAM_API_KEY` / `VOLC_ARK_API_KEY`）、`DASHSCOPE_API_KEY`（也认 `QWEN_API_KEY` / `ALIYUN_API_KEY`）
   - `~/.dsh/.credentials.yaml`（Windows 即 `%USERPROFILE%\.dsh\.credentials.yaml`）
   - `~/.dsh/.env` 里的 `ARK_API_KEY=xxx` / `DASHSCOPE_API_KEY=xxx`
2. **确认工作区根**（`outDir` 等相对路径的基准）：不写也行——插件按 `workspaceRegistry` → `DSH_WORKSPACE` / `DSH_WORKSPACE_ROOT` → 当前目录的顺序自动解析；想钉死就在 patch 的 `config:` 里写 `workspaceRoot`。

自检不用开 DSH，直接跑随包脚本（装好的位置在 profile 的 `node_modules\h-dsh-seedream\scripts\`）：

```powershell
node "$env:USERPROFILE\.dsh\profiles\desktop\node_modules\h-dsh-seedream\scripts\draw.cjs" --check-key
node "$env:USERPROFILE\.dsh\profiles\desktop\node_modules\h-dsh-seedream\scripts\qwen-draw.cjs" --check-key
```

## 前置条件

| 项目 | 要求 |
|---|---|
| DSH | Desktop 0.2.1 系列 |
| 运行期 Node | **≥ 18**（脚本用全局 `fetch`；DSH 自带运行时满足） |
| 操作系统 | 平台中立（脚本是纯 Node；默认输出目录相对工作区，换平台建议写绝对路径） |
| 网络 | 需要能访问 `ark.cn-beijing.volces.com`（火山方舟）与 `dashscope.aliyuncs.com`（阿里云百炼），看你用哪个后端 |
| 环境变量 / API Key | `ARK_API_KEY`、`DASHSCOPE_API_KEY`（至少备一个；放法见上） |
| 计费 | 真实计费：出图按官方单价扣费，`--n` 越大越贵 |

## 使用

1. 直接说需求（"画一张……"），或让模型调用 `seedream_draw`。
2. **第一次弹窗选型号**：

   | 档位 | 后端 | 特点 | 单次张数 | 参考图 |
   |---|---|---|---|---|
   | `lite` | Seedream | 最快最便宜，可 4K、可组图 | ≤15 | ≤10 |
   | `pro` | Seedream | 画质最好，**只能单张**，慢约 4 倍 | 1 | ≤10 |
   | `4-5` | Seedream | 上一代，多图融合一致性最稳，**只有 jpeg** | ≤15 | ≤10 |
   | `4-0` | Seedream | 上一代，最便宜的 4K 档，**只有 jpeg** | ≤15 | ≤10 |
   | `qwen-3.0-pro` | 千问 | 中文文字与图像编辑最强，PNG | ≤6 | ≤3 |
   | `qwen-3.0` | 千问 | 同上，更均衡的档 | ≤6 | ≤3 |

3. **第二次弹窗选分辨率**：选项按上一步选中的型号生成（档位如 `2K` / `4K`，或显式像素如 `3072x1920`、`2048x1152`）；没有合意的就自己填。
4. 出图后图落在 `outDir`（默认在工作区下的 seedream 输出目录，见「配置」表；也可在插件配置的 `outDir` 里改），同时出现在会话里和工具卡片里（点图看大图，Esc / 点背景关闭）。把结果里给的那几行 `![说明](路径)` **原样粘进回复正文**，图才能长期显示。

### 工具参数

| 参数 | 类型 | 默认 | 说明 |
|---|---|---|---|
| `prompt` | string | 必填 | 出图提示词 |
| `model` | string | 配置的 `defaultModel`（默认 `lite`） | 档位，见上表；`qwen-*` 走千问，其余走 Seedream |
| `size` | string | 配置的 `defaultSize`（默认 `2K`） | `1K` / `2K` / `3K` / `4K`，或显式像素 `宽x高`（千问总像素 512×512 ～ 2048×2048） |
| `n` | integer | `1` | 张数 1–15；`pro` 只能 1，`qwen-*` ≤6，其余 ≤15 |
| `refImages` | string[] | `[]` | 参考图，本地路径或 URL（脚本会把本地文件转成 data URI） |
| `format` | string | 不传＝脚本默认 | `png` / `jpeg`；千问固定 PNG（传 `jpeg` 会被拦） |

## 自带脚本

`scripts/draw.cjs`（Seedream）与 `scripts/qwen-draw.cjs`（千问）随插件一起安装，插件默认就用它们；`config` 里显式给了路径则完全以 config 为准。两者都是纯 Node 脚本（只 `require` `node:fs` / `node:path` / `node:os`，用 Node 18+ 的全局 `fetch` 调 API），可以脱离 DSH 单独用：

```text
node scripts/draw.cjs "深海霓虹风格的鲸鱼，极简，16:10" --model lite --size 4K
node scripts/qwen-draw.cjs "水墨风格的庐山云海，留白，竖幅" --n 4 --size 2048x1152
```

脚本支持 `--model` / `--size` / `--n` / `--image` / `--format` / `--out` / `--name` / `--timeout`，另外还有工具不透传、但命令行好用的几个开关：`--check-key`（只报 key 是否就位，报来源名不报 key）、`--dry-run`（只打印请求体，不调 API 也不需要 key）、`--probe`（只探端点可达性，401 = 通路正常）、`--json`（单行 JSON）、`--quiet`（只打印落盘路径）、`--watermark`、`--b64`；千问侧还有 `--negative` / `--seed` / `--no-extend`。完整清单见 `--help`。

**换成自己的脚本**：把 `scriptPath` / `qwenScriptPath` 指过去（相对 `workspaceRoot` 或绝对路径）。插件按下面的约定调它，`cwd` = `workspaceRoot`：

```text
node <script> "<prompt>" --json --model <model> --size <size> --n <n> [--image <ref>]… [--format png|jpeg] --out <outDirAbs>
```

- `--format` 只对 Seedream 链路传（千问链路固定 PNG，没有这个参数）。
- **stdout 必须是单个 JSON 对象**；stderr 随便写（失败时插件取末尾 12 行当 `errorDetail` 给用户看）。
- 成功时的 JSON（自带脚本长这样，`files` 与 `images` 两种形态插件都认）：

  ```jsonc
  {
    "ok": true,
    "model": "doubao-seedream-5-0-260128",
    "size": "2K", "n": 1, "elapsedMs": 12345,
    "files": ["<落盘绝对路径>"],
    "images": [{ "file": "<落盘绝对路径>", "width": 2048, "height": 2048, "bytes": 1234567 }]
  }
  ```

- 失败：非零退出码即可。**退出码 `2` 会被解释成「key 没配」**（Seedream → 查 `ARK_API_KEY`；千问 → 查 `DASHSCOPE_API_KEY`），退出码 `1` 当作脚本报错。

## 配置

配置项都在 patch 的 `config:` 段（profile 层用同 id 的 `config:` 覆盖时是**整份替换、不深合并**）。`Config` schema 只声明类型（`string` / `number` / `boolean`），**默认值在加载时兜底**：

| 字段 | 类型 | 默认 | 说明 |
|---|---|---|---|
| `scriptPath` | string | 留空 ⇒ 插件自带 `scripts/draw.cjs` | 换成自己的 Seedream 脚本时填（相对 `workspaceRoot` 或绝对路径）；**指向不存在的文件会在加载期报错** |
| `qwenScriptPath` | string | 留空 ⇒ 插件自带 `scripts/qwen-draw.cjs` | 同上，千问链路；不存在只在真用到千问时报错 |
| `workspaceRoot` | string | 留空 ⇒ `workspaceRegistry` → `DSH_WORKSPACE` / `DSH_WORKSPACE_ROOT` → 当前目录 | 工作区根：相对脚本路径 / `outDir` 的解析基准，也是脚本子进程的 `cwd` |
| `outDir` | string | 工作区下的 `seedream-out` | 出图落盘目录（两个后端共用）；相对路径按 `workspaceRoot` 解析。想按自己的目录习惯放（例如 `交付\Seedream出图`），在 config 里写即可 |
| `defaultModel` | string | `lite` | 未显式传 `model` 时使用；必须是 `lite` / `pro` / `4-5` / `4-0` / `qwen-3.0-pro` / `qwen-3.0` 之一，否则**加载期报错** |
| `defaultSize` | string | `2K` | 未显式传 `size` 时使用 |
| `timeoutSec` | number | `300` | 单次出图超时（秒）；必须为正数，超时会终止子进程 |
| `confirmBeforeDraw` | boolean | `true` | 出图前是否弹窗确认型号与分辨率；**显式写 `false` 才关** |

## 数据去向与隐私

**这是本仓唯一会主动把数据发到第三方的插件。**

- **发往哪里**：`prompt`、分辨率、张数等参数会 POST 到你选择的后端——Seedream 走火山方舟 Ark Images API，千问走阿里云百炼 DashScope。端点只在脚本里（`scripts/*.cjs`），插件本身不发别的请求。
- **参考图**：`refImages` 里的**本地文件会被读成 base64 data URI 一并上传**。不想外传的图不要放进 `refImages`。
- **落盘**：返回的图片 URL 只保留 24 小时，插件会立刻下载到 `outDir`（默认在工作区下的 seedream 输出目录，可改）。文件名与目录由你控制。
- **Key**：只从环境变量 / `.dsh/.credentials.yaml` / `.dsh/.env` 读取，**不进插件配置、不进对话、不进日志**；`--check-key` 只报来源，不打印内容。
- **无遥测**：不统计、不回传使用量；除上述出图请求外无其他外连。
- 出图结果是真实计费调用：按方舟 / 百炼的官方单价扣费。

## 依赖与限制

- **Key 一定得自备**：`ARK_API_KEY`（火山方舟）、`DASHSCOPE_API_KEY`（阿里云百炼）。Key 不进插件配置、不进对话、不进日志；脚本的 `--check-key` 只报「从哪找到的」，不打印内容。
- `~/.dsh/.credentials.yaml` 放法有坑：键**必须缩进在某个映射下**（如 `refs:` 里两空格缩进）。**顶层写 `ARK_API_KEY:` 会让 DSH 直接起不来**；`.env` 那种 `KEY=值` 写法没有这个问题。
- 模型档位与分辨率表在插件里（`lib/index.js` 的 `MODELS`）和脚本里各有一份：新增型号 / 改合法尺寸要两处一起改并重启。
- `size` 给档位时按该型号的支持表校验（如 `pro` 只有 `1K` / `2K`、`4.x` 只有 `2K` / `4K`）；要精确比例必须给显式像素。
- 图片内嵌有 **20 MB 单张上限**：超了图仍正常落盘，只是不进会话（`note` 里说明）；没有 `attachments` 服务时同样只落盘。
- 千问固定 PNG（传 `format=jpeg` 会被拦）；Seedream `4.x` 只有 jpeg。
- 出图**真实计费**：工具标了 `isConcurrencySafe: false`，同一时间只跑一个出图任务；`--n` 越大越贵。
- 需要 DSH 的 `tools` / `subprocess` 服务；弹窗需要 `userQuestions`，内嵌需要 `attachments` —— 后两者都可降级，缺了不报错，只是少了「确认」或「内嵌」这一块，结果里会注明。
- 默认输出目录相对 `workspaceRoot`（默认 `seedream-out`，见上表），**会随插件默认值变化，以你 `config.outDir` 的设置为准**；脚本示例按 Windows 路径习惯书写，脚本本身是纯 Node，跨平台可用（换平台请把路径写成绝对路径）。
- 改 `lib/client.js` 由客户端 HMR 生效，不用重启；改 `lib/index.js`（host 半身）需重启；改 `scripts/*.cjs` 不用重启（每次出图都是新起的子进程，下次出图即生效）。
- 在 DSH Desktop 0.2.1 系列 + Node 18 以上的 DSH 运行时上验证。

## 许可

MIT（见仓根 [LICENSE](../LICENSE)）
