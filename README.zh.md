<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/banner-dark.svg">
  <img src="assets/banner-light.svg" alt="H-dsh plugins —— DeepSeek Harness 桌面端的九个插件" width="880">
</picture>

<p align="center">
  <a href="LICENSE"><img alt="License: MIT" src="https://img.shields.io/badge/license-MIT-2ea44f?style=flat-square"></a>
  <img alt="DSH desktop 0.2.2-rc.5" src="https://img.shields.io/badge/DSH%20desktop-0.2.2--rc.5-4D6BFE?style=flat-square">
  <img alt="9 plugins" src="https://img.shields.io/badge/plugins-9-4d5562?style=flat-square">
  <img alt="Platform: Windows 11 and Web UI" src="https://img.shields.io/badge/platform-Windows%2011%20%2B%20Web%20UI-6e7781?style=flat-square">
  <img alt="No build step" src="https://img.shields.io/badge/build%20step-none-6e7781?style=flat-square">
</p>

<p align="center"><a href="README.md">English</a> · <b>中文</b></p>

<h3 align="center">同一个桌面端的九个插件 —— 我每天都在用的那九个。</h3>

<p align="center"><a href="#九个插件">插件</a> · <a href="#安装">安装</a> · <a href="#安全与密钥">安全与密钥</a> · <a href="#适配性">适配性</a> · <a href="#设计原则">设计原则</a> · <a href="#状态">状态</a></p>

---

## 这是什么

**DeepSeek Harness（DSH）** 是 DeepSeek 的 agent harness；本仓面向它的 Windows 桌面端。
DSH 插件就是 profile 在启动时加载的普通 npm 风格包 —— 一个 host 半身（`lib/index.js`），
可选一个浏览器半身（`lib/client.js`）。

这九个不是示例，是我每天在跑的插件，清理成自包含的包：不指向我机器里的路径、没有隐藏脚本、
没有私有配置。

| 主张 | 落到实处的意思 |
|---|---|
| **自包含** | 脚本、素材、默认值都随包；不会反手去读某个工作目录。 |
| **只报事实** | 平台能回执的地方（通知真弹了、权限真给了、图真落盘了）会等回执；等不到就明说「降级成了站内横幅」，而不是报成功。 |
| **覆盖而非改造** | 插件通过 profile 的 `file:` 依赖与 patch 层挂载，不改写宿主文件。 |

> [!NOTE]
> 插件 ABI **没有冻结**。DSH 升级可能打断其中任何一个；每个插件 README 都写了它依赖什么，下表记录了验证过的环境。

## 九个插件

<table>
<tr>
<td width="50%" valign="top"><img src="win-notify/icon-180.png" width="34" align="left"><b><a href="win-notify/README.md">win-notify</a></b> · v1.2.0<br><code>h-dsh-notify</code><br>任务完成、提问、权限申请、出错时弹系统提醒；另注册 <code>win_notify</code> 工具</td>
<td width="50%" valign="top"><img src="seedream/icon-180.png" width="34" align="left"><b><a href="seedream/README.md">seedream</a></b> · v0.1.0<br><code>h-dsh-seedream</code><br>两条后端出图（火山方舟 Seedream、阿里云千问），出图前确认型号与分辨率</td>
</tr>
<tr>
<td width="50%" valign="top"><img src="tokens-stats/icon-180.png" width="34" align="left"><b><a href="tokens-stats/README.md">tokens-stats</a></b> · v1.0.0<br><code>h-dsh-tokens-stats</code><br>侧栏入口：按时间段看 token 用量与缓存命中率，数据只读本机会话日志</td>
<td width="50%" valign="top"><img src="team-model/icon-180.png" width="34" align="left"><b><a href="team-model/README.md">team-model</a></b> · v0.2.0<br><code>h-dsh-team-model</code><br>给团队每个子代理单独指定模型、推理档位与预设</td>
</tr>
<tr>
<td width="50%" valign="top"><img src="git-status/icon-180.png" width="34" align="left"><b><a href="git-status/README.md">git-status</a></b> · v0.1.0<br><code>h-dsh-git-status</code><br>有未提交改动就显示角标，一键把提交指令草稿填进输入框</td>
<td width="50%" valign="top"><img src="project-overview/icon-180.png" width="34" align="left"><b><a href="project-overview/README.md">project-overview</a></b> · v0.1.0<br><code>h-dsh-project-overview</code><br>把记忆卡与交接件收成一页看板：改状态、复制引用</td>
</tr>
<tr>
<td width="50%" valign="top"><img src="chat-enhance/icon-180.png" width="34" align="left"><b><a href="chat-enhance/README.md">chat-enhance</a></b> · v0.1.0<br><code>h-dsh-chat-enhance</code><br>把官方网页端/App 每轮带的那份用户元信息（日期、星期、所在地、平台、语言）注入 DSH 会话；可选人格层</td>
<td width="50%" valign="top"><img src="syntax-gate/icon-180.png" width="34" align="left"><b><a href="syntax-gate/README.md">syntax-gate</a></b> · v0.1.0<br><code>h-dsh-syntax-gate</code><br>回合收尾前检查本轮改过的 .cjs/.js/.mjs；不过就把错误回灌给模型，先修好才能收工</td>
</tr>
<tr>
<td width="50%" valign="top"><b><a href="compact-dial/README.md">compact-dial</a></b> · v0.1.0<br><code>h-dsh-compact-dial</code><br>把 DSH 原生上下文压缩的阈值、适用模型、自动开关、保留原文与摘要模型暴露到设置页</td>
</tr>
<tr>
<td colspan="2" valign="top">

<sub><b>平台</b><br>在 Windows 11 + Web UI 上开发与验证；只有 <code>win-notify</code> 与 <code>git-status</code> 绑定 Windows。详见 <a href="#适配性">适配性</a>。</sub>

</td>
</tr>
</table>

包名 = `h-dsh-` + 目录名，只有 `win-notify` → `h-dsh-notify`。目前**都没发 npm**，从本仓装。

## 安装

插件装进 **profile**，不是全局。走官方通道 —— 它把参数交给 profile 的 pnpm，并把组合包追加进
`dsh.profile.bundles`：

```powershell
git clone https://github.com/PengWIN111/dsh-plugins
cd dsh-plugins

# 先把 DSH 完全退出，再执行：
dsh plugin --profile desktop add ./win-notify
```

**不要**手工把目录拷进 `plugins\` 再改 `package.json` —— 那不是官方路径，装完常常不生效。

<details>
<summary>前置条件与「重启」的含义</summary>

- 先**至少启动一次** DSH 桌面端 —— 首次启动才会建好 `desktop` profile。
- 执行安装命令**之前先完全退出 DSH**。
- 装完启动 DSH，打开 **设置 → 插件** 打开开关。
- 带浏览器半身（`lib/client.js`）的插件热重载，刷新页面即出现；带 host 路由或注册工具
  （`lib/index.js`）的插件要**完整重启** DSH 才加载。

</details>

<details>
<summary>为什么用 <code>file:</code> 而不是 npm</summary>

本地目录没有「市场安装」，这些包也刻意没发 npm。`file:` 依赖让安装路径显式可审计，也让每个插件
的版本互相独立。只有 `team-model` 声明了对宿主 `@deepseek-ai/*` 的 peer 依赖（`cordis`、
`schemastery`），那些随 DSH 发行，不在本仓。

</details>

## 安全与密钥

> [!IMPORTANT]
> **本仓不含任何凭据。** 代码、历史、包里都没有 key、token 或密码 —— 只有 `seedream` 会调付费接口，
> 它需要**你自己的** key。

- **`seedream` 必须自备 key**：`ARK_API_KEY`（火山方舟）与/或 `DASHSCOPE_API_KEY`（阿里云百炼）。
  脚本按这个顺序找：环境变量 → `~/.dsh/.credentials.yaml` → `~/.dsh/.env`
  （Windows 即 `%USERPROFILE%\.dsh\...`）。
- **key 不能放进插件目录、插件配置或提交里。** 它只应待在上面三个位置之一，绝不写进
  `cordis.patch.yml`。
- **不要把 key 贴进对话。** 模型能看到你输入的一切 —— 贴进会话的 key 就等于泄露。真贴了，尽快去
  控制台轮换。
- `--check-key` 只报**从哪儿找到的**，不打印内容；日志与结果里也不会出现 key。
- **参考图会被上传。** `refImages` 里的本地文件会读成 base64 发给图片接口。只传你愿意交给该厂商的
  文件；`--allow-outside` 默认关闭，工作区外的文件拉不进来。
- **出图落在你自己盘上**（`outDir`，默认工作区下的 `seedream-out`）。
- **`tokens-stats` 只开回环 HTTP 路由。** 它返回模型名与 token 数（数据源是本机会话日志）；
  `Host`/`Origin` 不是回环的请求一律 403。它没有账号鉴权 —— **别把 DSH 端口暴露到网络**。

## 适配性

| | Windows 11 | Web UI | macOS / Linux |
|---|---|---|---|
| `h-dsh-notify` | ✅ 系统 toast + 可选 WinRT 兜底 | ✅ 浏览器 Notification | 未验证（只能走浏览器 Notification） |
| `h-dsh-seedream` | ✅ | ✅ | 未验证 |
| `h-dsh-tokens-stats` | ✅ | ✅ | 未验证 |
| `h-dsh-team-model` | ✅ | ✅ | 未验证 |
| `h-dsh-git-status` | ✅ PowerShell 探针 | ⚠️ 仅桌面端角标 | ❌ 不支持 |
| `h-dsh-project-overview` | ✅ | ✅ | 未验证 |
| `h-dsh-syntax-gate` | ✅ | ✅ | 未验证 |
| `h-dsh-chat-enhance` | ✅ | ✅ | 未验证 |
| `h-dsh-compact-dial` | ✅ | ✅ | 未验证 |

**实测口径**：前六行于 **2026-10-30** 在 DSH 桌面端 **0.2.1-rc.5** 上验证；`syntax-gate` 与
`chat-enhance` 于 **2026-11-24** 在 **0.2.2-rc.5** 上验证。均在 Windows 11 · PowerShell **7.6.10**。
顶部徽章标的是当前对标的 DSH 版本，不是每一行的实测版本。
更新的版本属「未验证」，不叫「不支持」—— 每个插件 README 写清了它摸到的 ABI 面。
运行期 Node：除 `h-dsh-tokens-stats` 要 **≥ 22.15**（用 `node:zlib` 的 `zstdDecompressSync`）外，
其余都是 **≥ 18**；DSH 自带的运行时满足。

## 设计原则

**1 · 不自包含就不发布。**
需要作者机器里某个路径的插件是坏插件。脚本放 `scripts/`、素材随包、默认值写在代码里。

**2 · 只说真实发生的事。**
通知真弹了吗？权限真给了吗？图真落盘了吗？平台能给回执就等回执；给不了就在结果里说明，而不是报成功。

**3 · 覆盖宿主，绝不改造宿主。**
一切都走 profile 的 `file:` 依赖与 patch 层，卸载＝删一行。不得不动宿主时，在插件 README 里写清楚。

**4 · 界面中文优先，内部中性。**
界面跟随 DSH 客户端的中文 UI；代码、公开注释与安装步骤保持语言中性。

## 状态

| 包 | 版本 | 运行期 Node |
|---|---|---|
| `h-dsh-notify` | 1.2.0 | ≥ 18 |
| `h-dsh-tokens-stats` | 1.0.0 | ≥ 22.15 |
| `h-dsh-team-model` | 0.2.0 | ≥ 18 |
| `h-dsh-seedream` | 0.1.0 | ≥ 18 |
| `h-dsh-git-status` | 0.1.0 | ≥ 18 |
| `h-dsh-project-overview` | 0.1.0 | ≥ 18 |
| `h-dsh-compact-dial` | 0.1.0 | ≥ 18 |

- 九个包都过语法检查、都不含机密、都是 MIT（[LICENSE](LICENSE)）。
- `seedream`、`git-status`、`project-overview` 是最新的（0.1.0）：能日用，细节还在打磨。
- 都没发 npm，也没有发版节奏 —— 坏什么就什么时候改版本。
- `market-index.json` 是给 DSH 插件市场用的索引（format 1），覆盖全部九个包。

<details>
<summary>路线图</summary>

- [x] 全家族改名 `h-dsh-*`，清掉所有绝对路径
- [x] `notify` 与 `seedream` 自带 `scripts/`
- [x] 每个包都有图标（`icon-180.png`）
- [x] 市场索引（`market-index.json`），`设置 → 插件 → Discover` 可列本仓
- [ ] 桌面端里真实面板的截图
- [ ] 拆开两个 0.1.0 插件的 host/client 半身

</details>

## 许可

[MIT](LICENSE) © 2026 PengWIN111

<!-- 截图位：每个插件在桌面端里的真实面板，只截面板本身，会话标题打码。刻意留空：不放死链。 -->
