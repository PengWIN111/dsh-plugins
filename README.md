<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/banner-dark.svg">
  <img src="assets/banner-light.svg" alt="H-dsh plugins — seven plugins for the DeepSeek Harness desktop client" width="880">
</picture>

<p align="center">
  <a href="LICENSE"><img alt="License: MIT" src="https://img.shields.io/badge/license-MIT-2ea44f?style=flat-square"></a>
  <img alt="DSH desktop 0.2.1-rc.3" src="https://img.shields.io/badge/DSH%20desktop-0.2.1--rc.3-4D6BFE?style=flat-square">
  <img alt="7 plugins" src="https://img.shields.io/badge/plugins-7-4d5562?style=flat-square">
  <img alt="Platform: Windows 11 and Web UI" src="https://img.shields.io/badge/platform-Windows%2011%20%2B%20Web%20UI-6e7781?style=flat-square">
  <img alt="No build step" src="https://img.shields.io/badge/build%20step-none-6e7781?style=flat-square">
</p>

<h3 align="center">Seven plugins for one desktop client — the ones I actually use.</h3>

<p align="center"><a href="#the-seven-plugins">Plugins</a> · <a href="#install">Install</a> · <a href="#compatibility">Compatibility</a> · <a href="#design-rules">Design rules</a> · <a href="#status">Status</a></p>

---

## What this is

**DeepSeek Harness (DSH)** is DeepSeek's agent harness; this repo targets its desktop client for Windows.
A DSH plugin is an ordinary npm-style package a *profile* loads at startup — a host half (`lib/index.js`)
and, optionally, a browser half (`lib/client.js`).

These seven are not samples. They are the plugins I run every day, cleaned up into self-contained
packages: no paths into my machine, no hidden scripts, no private config.

| Claim | What it means in practice |
|---|---|
| **Self-contained** | Scripts, assets and defaults ship inside the package. Nothing reaches back into a working directory. |
| **Honest receipts** | Where the platform can report back (notification shown, permission granted, image saved), the plugin waits for the receipt — and says "degraded to an in-app banner" when it does not get one. |
| **Overlay, not surgery** | Plugins mount through the profile's `file:` dependency and the patch layer. No host file is rewritten. |

> [!NOTE]
> The plugin ABI is **not frozen**. A DSH upgrade can break any of these; each plugin README states what it depends on, and the table below records what was tested.

## The seven plugins

<table>
<tr>
<td width="50%" valign="top"><img src="win-notify/icon-180.png" width="34" align="left"><b><a href="win-notify/README.md">win-notify</a></b> · v1.2.0<br><code>h-dsh-notify</code><br>任务完成、提问、权限申请、出错时弹提醒；注册 <code>win_notify</code> 工具</td>
<td width="50%" valign="top"><img src="seedream/icon-180.png" width="34" align="left"><b><a href="seedream/README.md">seedream</a></b> · v0.1.0<br><code>h-dsh-seedream</code><br>Seedream（火山方舟）与千问双后端出图，出图前确认型号与分辨率</td>
</tr>
<tr>
<td width="50%" valign="top"><img src="tokens-stats/icon-180.png" width="34" align="left"><b><a href="tokens-stats/README.md">tokens-stats</a></b> · v1.0.0<br><code>h-dsh-tokens-stats</code><br>侧栏入口，按时间段查看用量与缓存命中率</td>
<td width="50%" valign="top"><img src="font-theme/icon-180.png" width="34" align="left"><b><a href="font-theme/README.md">font-theme</a></b> · v0.2.1<br><code>h-dsh-font-theme</code><br>界面与代码字体十五款，下拉即切，服务端首帧注入不闪回</td>
</tr>
<tr>
<td width="50%" valign="top"><img src="team-model/icon-180.png" width="34" align="left"><b><a href="team-model/README.md">team-model</a></b> · v0.2.0<br><code>h-dsh-team-model</code><br>给每个团队子代理单独指定模型、推理档位与预设</td>
<td width="50%" valign="top"><img src="git-status/icon-180.png" width="34" align="left"><b><a href="git-status/README.md">git-status</a></b> · v0.1.0<br><code>h-dsh-git-status</code><br>未提交时显示角标，一键把提交指令草稿填进输入框</td>
</tr>
<tr>
<td width="50%" valign="top"><img src="project-overview/icon-180.png" width="34" align="left"><b><a href="project-overview/README.md">project-overview</a></b> · v0.1.0<br><code>h-dsh-project-overview</code><br>把记忆卡与交接件收成一页看板，可改状态、复制引用</td>
<td width="50%" valign="top">

<sub><b>Platform</b><br>Windows 11 + Web UI；只有 `win-notify` 与 `git-status` 需要 Windows。</sub>

</td>
</tr>
</table>

Package names are `h-dsh-` + the directory name, except `win-notify` → `h-dsh-notify`. Nothing here is
published to npm: install from this repo.

## Install

Plugins are installed into a **profile**, not globally.

```powershell
$profile = "$env:USERPROFILE\.dsh\profiles\desktop"

# 1. copy the plugin folder into the profile
Copy-Item -Recurse .\win-notify "$profile\plugins\win-notify"

# 2. add it to that profile's package.json (left side = the plugin's package name)
#    "dependencies": { "h-dsh-notify": "file:plugins\\win-notify" }

# 3. let the loader resolve it
Set-Location $profile; pnpm install

# 4. restart DSH, then open 设置 → 插件 and flip the switch
```

<details>
<summary>What "restart" means here</summary>

Plugins with a browser half (`lib/client.js`) hot-reload and appear after a reload. Plugins that add
host routes or register tools (`lib/index.js`) only load on a full DSH restart.

</details>

<details>
<summary>Why <code>file:</code> and not npm</summary>

There is no marketplace install for a local folder, and these packages are deliberately not on npm.
A `file:` dependency keeps the install path explicit and auditable — and keeps each plugin's version
independent from the rest of the family. Two plugins declare peer dependencies on the host's own
`@deepseek-ai/*` packages; those ship with DSH, not with this repo.

</details>

## Compatibility

| | Windows 11 | Web UI | macOS / Linux |
|---|---|---|---|
| `h-dsh-notify` | ✅ toast + optional WinRT fallback | ✅ browser Notification | ⚠️ browser Notification only |
| `h-dsh-seedream` | ✅ | ✅ | ✅ |
| `h-dsh-tokens-stats` | ✅ | ✅ | ✅ |
| `h-dsh-font-theme` | ✅ | ✅ | ✅ |
| `h-dsh-team-model` | ✅ | ✅ | ✅ |
| `h-dsh-git-status` | ✅ PowerShell probes | ⚠️ desktop-only badge | ❌ |
| `h-dsh-project-overview` | ✅ | ✅ | ✅ |

Tested on **DSH Desktop 0.2.1-rc.3 · Windows 11 · PowerShell 7.6**. Anything newer is untested, not
"unsupported" — each plugin README states the exact ABI surface it touches.

## Design rules

**1 · Self-contained or it does not ship.**
A plugin that needs a path inside its author's machine is a broken plugin. Scripts live in `scripts/`,
assets in the package, defaults in code.

**2 · Say what actually happened.**
Notification shown? Permission granted? Image written to disk? If the platform gives a receipt, wait for
it. If it does not, say so in the result instead of reporting success.

**3 · Overlay the client, never rewrite it.**
Everything goes through the profile's `file:` dependency and the patch layer, so uninstalling is deleting
a line. When a host change is unavoidable, it is documented in the plugin README.

**4 · Chinese-first UI, neutral internals.**
The interface follows the DSH client's Chinese UI. Code, public comments and install steps stay
language-neutral.

## Status

- All seven packages pass a syntax check, carry no secrets, and are MIT-licensed ([LICENSE](LICENSE)).
- `project-overview` and `git-status` are the newest (0.1.0): usable daily, still missing polish.
- Nothing is published to npm, and there is no release cadence — versions move when something breaks.

<details>
<summary>Roadmap</summary>

- [x] Rename the whole family to `h-dsh-*` and strip every absolute path
- [x] Self-contained `scripts/` for `notify` and `seedream`
- [x] Icons for every package (`icon-180.png`)
- [ ] Screenshots of the actual panels inside the desktop client
- [ ] A marketplace index so `设置 → 插件 → Discover` can list this repo
- [ ] Split host/client halves of the two 0.1.0 plugins

</details>

## License

[MIT](LICENSE) © 2026 PengWIN111

<!-- Screenshot slot: the desktop panel for each plugin, captured from the real client, cropped to the
     panel only and with session titles blurred out. Placeholder on purpose: no dead links. -->
