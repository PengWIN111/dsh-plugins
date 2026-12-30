<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/banner-dark.svg">
  <img src="assets/banner-light.svg" alt="H-dsh plugins — nine plugins for the DeepSeek Harness desktop client" width="880">
</picture>

<p align="center">
  <a href="LICENSE"><img alt="License: MIT" src="https://img.shields.io/badge/license-MIT-2ea44f?style=flat-square"></a>
  <img alt="DSH desktop 0.2.2-rc.5" src="https://img.shields.io/badge/DSH%20desktop-0.2.2--rc.5-4D6BFE?style=flat-square">
  <img alt="9 plugins" src="https://img.shields.io/badge/plugins-9-4d5562?style=flat-square">
  <img alt="Platform: Windows 11 and Web UI" src="https://img.shields.io/badge/platform-Windows%2011%20%2B%20Web%20UI-6e7781?style=flat-square">
  <img alt="No build step" src="https://img.shields.io/badge/build%20step-none-6e7781?style=flat-square">
</p>

<p align="center"><b>English</b> · <a href="README.zh.md">中文</a></p>

<h3 align="center">Nine plugins for one desktop client — the ones I actually use.</h3>

<p align="center"><a href="#the-nine-plugins">Plugins</a> · <a href="#install">Install</a> · <a href="#security-and-keys">Security &amp; keys</a> · <a href="#compatibility">Compatibility</a> · <a href="#design-rules">Design rules</a> · <a href="#status">Status</a></p>

---

## What this is

**DeepSeek Harness (DSH)** is DeepSeek's agent harness; this repo targets its desktop client for Windows.
A DSH plugin is an ordinary npm-style package a *profile* loads at startup — a host half (`lib/index.js`)
and, optionally, a browser half (`lib/client.js`).

These nine are not samples. They are the plugins I run every day, cleaned up into self-contained
packages: no paths into my machine, no hidden scripts, no private config.

| Claim | What it means in practice |
|---|---|
| **Self-contained** | Scripts, assets and defaults ship inside the package. Nothing reaches back into a working directory. |
| **Honest receipts** | Where the platform can report back (notification shown, permission granted, image saved), the plugin waits for the receipt — and says "degraded to an in-app banner" when it does not get one. |
| **Overlay, not surgery** | Plugins mount through the profile's `file:` dependency and the patch layer. No host file is rewritten. |

> [!NOTE]
> The plugin ABI is **not frozen**. A DSH upgrade can break any of these; each plugin README states what it depends on, and the table below records what was tested.

## The nine plugins

<table>
<tr>
<td width="50%" valign="top"><img src="win-notify/icon-180.png" width="34" align="left"><b><a href="win-notify/README.md">win-notify</a></b> · v1.2.0<br><code>h-dsh-notify</code><br>Native toast when a task finishes, asks a question, or needs permission; also registers the <code>win_notify</code> tool</td>
<td width="50%" valign="top"><img src="seedream/icon-180.png" width="34" align="left"><b><a href="seedream/README.md">seedream</a></b> · v0.1.0<br><code>h-dsh-seedream</code><br>Image generation via two backends (Volcengine Ark Seedream, Alibaba Qwen); asks for model and size before drawing</td>
</tr>
<tr>
<td width="50%" valign="top"><img src="tokens-stats/icon-180.png" width="34" align="left"><b><a href="tokens-stats/README.md">tokens-stats</a></b> · v1.0.0<br><code>h-dsh-tokens-stats</code><br>Sidebar entry: token usage and cache hit rate per time range, read from local session logs</td>
<td width="50%" valign="top"><img src="team-model/icon-180.png" width="34" align="left"><b><a href="team-model/README.md">team-model</a></b> · v0.2.0<br><code>h-dsh-team-model</code><br>Pick a model, reasoning tier and preset per team sub-agent</td>
</tr>
<tr>
<td width="50%" valign="top"><img src="git-status/icon-180.png" width="34" align="left"><b><a href="git-status/README.md">git-status</a></b> · v0.1.0<br><code>h-dsh-git-status</code><br>Uncommitted-change badge, with a one-click commit message draft in the composer</td>
<td width="50%" valign="top"><img src="project-overview/icon-180.png" width="34" align="left"><b><a href="project-overview/README.md">project-overview</a></b> · v0.1.0<br><code>h-dsh-project-overview</code><br>Memory cards and handoff pages on one board: change status, copy references</td>
</tr>
<tr>
<td width="50%" valign="top"><img src="chat-enhance/icon-180.png" width="34" align="left"><b><a href="chat-enhance/README.md">chat-enhance</a></b> · v0.1.0<br><code>h-dsh-chat-enhance</code><br>Injects the per-turn user metadata the official web/App client carries (date, weekday, location, platform, language) into DSH sessions; optional persona layer</td>
<td width="50%" valign="top"><img src="syntax-gate/icon-180.png" width="34" align="left"><b><a href="syntax-gate/README.md">syntax-gate</a></b> · v0.1.0<br><code>h-dsh-syntax-gate</code><br>Checks the .cjs/.js/.mjs files a turn touched before it closes; failures go back to the model to fix</td>
</tr>
<tr>
<td width="50%" valign="top"><b><a href="compact-dial/README.md">compact-dial</a></b> · v0.1.0<br><code>h-dsh-compact-dial</code><br>Exposes the native context-compaction threshold, model policies, auto-compaction, retain-tail and summary model on a settings page</td>
</tr>
<tr>
<td colspan="2" valign="top">

<sub><b>Platform</b><br>Built and tested on Windows 11 + the Web UI; only <code>win-notify</code> and <code>git-status</code> are Windows-specific. See <a href="#compatibility">Compatibility</a>.</sub>

</td>
</tr>
</table>

Package names are `h-dsh-` + the directory name, except `win-notify` → `h-dsh-notify`. Nothing here is
published to npm yet: install from this repo.

## Install

Plugins are installed into a **profile**, not globally. Use the official channel — it hands the spec to
the profile's pnpm and appends the bundle to `dsh.profile.bundles`:

```powershell
git clone https://github.com/PengWIN111/dsh-plugins
cd dsh-plugins

# quit DSH completely first, then:
dsh plugin --profile desktop add ./win-notify
```

Do **not** copy the folder into `plugins\` and hand-edit `package.json` — that is not the official path
and often does not take effect.

<details>
<summary>Prerequisites and what "restart" means</summary>

- Start DSH Desktop **at least once first** — the first launch creates the `desktop` profile.
- Quit DSH **before** running the install command.
- After installing, start DSH and open **设置 → 插件** to flip the switch.
- Plugins with a browser half (`lib/client.js`) hot-reload and appear after a reload. Plugins that add
  host routes or register tools (`lib/index.js`) only load on a full DSH restart.

</details>

<details>
<summary>Why <code>file:</code> and not npm</summary>

There is no marketplace install for a local folder, and these packages are deliberately not on npm yet.
A `file:` dependency keeps the install path explicit and auditable — and keeps each plugin's version
independent from the rest of the family. `team-model` is the only package that declares peer dependencies
on the host's own `@deepseek-ai/*` packages (`cordis`, `schemastery`); those ship with DSH, not with this
repo.

</details>

## Security and keys

> [!IMPORTANT]
> **No credentials ship in this repo.** There is no key, token or password in the code, the history or the
> packages — `seedream` is the only plugin that talks to a paid API, and it needs **your own** key.

- **`seedream` needs a key you supply.** `ARK_API_KEY` (Volcengine Ark) and/or `DASHSCOPE_API_KEY`
  (Alibaba Bailian). The scripts look in this order: environment variable → `~/.dsh/.credentials.yaml` →
  `~/.dsh/.env` (on Windows, `%USERPROFILE%\.dsh\...`).
- **Never put a key inside the plugin folder, its config, or a commit.** The key must live in one of the
  three places above, never in `cordis.patch.yml`.
- **Never paste a key into the chat.** The model sees everything you type — a key typed into a session is
  a leaked key. If that happens, rotate it in the provider console.
- `--check-key` prints **where** the key was found, never its value. Logs and results never contain it.
- **Reference images are uploaded.** Files listed in `refImages` are read locally and sent to the image
  API as base64. Only pass files you are willing to send to that provider, and keep `--allow-outside`
  off (the default) so files outside the workspace cannot be pulled in.
- **Generated images stay on your disk** (in `outDir`, default `seedream-out` under the workspace).
- **`tokens-stats` exposes a loopback-only HTTP route.** It returns model names and token counts from your
  local session logs; requests whose `Host`/`Origin` are not loopback are rejected with `403`. It has no
  account authentication — do not expose the DSH port to a network.

## Compatibility

| | Windows 11 | Web UI | macOS / Linux |
|---|---|---|---|
| `h-dsh-notify` | ✅ toast + optional WinRT fallback | ✅ browser Notification | untested (browser Notification path only) |
| `h-dsh-seedream` | ✅ | ✅ | untested |
| `h-dsh-tokens-stats` | ✅ | ✅ | untested |
| `h-dsh-team-model` | ✅ | ✅ | untested |
| `h-dsh-git-status` | ✅ PowerShell probes | ⚠️ desktop-only badge | ❌ not supported |
| `h-dsh-project-overview` | ✅ | ✅ | untested |
| `h-dsh-syntax-gate` | ✅ | ✅ | untested |
| `h-dsh-chat-enhance` | ✅ | ✅ | untested |
| `h-dsh-compact-dial` | ✅ | ✅ | untested |

**Verified**: the first six rows on **2026-10-30** against DSH Desktop **0.2.1-rc.5**; `syntax-gate` and
`chat-enhance` on **2026-11-24** against **0.2.2-rc.5**. All on Windows 11 · PowerShell **7.6.10**.
The badge above tracks the DSH version currently targeted, not the version every row was tested on.
Anything newer is untested, not "unsupported" — each plugin README states the exact ABI surface it
touches. Runtime Node: **≥ 18** for every package except `h-dsh-tokens-stats`, which needs **≥ 22.15**
(it uses `node:zlib` `zstdDecompressSync`); DSH ships a runtime that satisfies this.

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

| Package | Version | Runtime Node |
|---|---|---|
| `h-dsh-notify` | 1.2.0 | ≥ 18 |
| `h-dsh-tokens-stats` | 1.0.0 | ≥ 22.15 |
| `h-dsh-team-model` | 0.2.0 | ≥ 18 |
| `h-dsh-seedream` | 0.1.0 | ≥ 18 |
| `h-dsh-git-status` | 0.1.0 | ≥ 18 |
| `h-dsh-project-overview` | 0.1.0 | ≥ 18 |
| `h-dsh-compact-dial` | 0.1.0 | ≥ 18 |

- All nine packages pass a syntax check, carry no secrets, and are MIT-licensed ([LICENSE](LICENSE)).
- `seedream`, `git-status` and `project-overview` are the newest (0.1.0): usable daily, still missing polish.
- Nothing is published to npm, and there is no release cadence — versions move when something breaks.
- `market-index.json` is a [DSH plugin-market index](https://github.com/deepseek-ai/deepseek-harness)
  (format 1) for all nine packages.

<details>
<summary>Roadmap</summary>

- [x] Rename the whole family to `h-dsh-*` and strip every absolute path
- [x] Self-contained `scripts/` for `notify` and `seedream`
- [x] Icons for every package (`icon-180.png`)
- [x] A marketplace index (`market-index.json`) so `设置 → 插件 → Discover` can list this repo
- [ ] Screenshots of the actual panels inside the desktop client
- [ ] Split host/client halves of the two 0.1.0 plugins

</details>

## License

[MIT](LICENSE) © 2026 PengWIN111

<!-- Screenshot slot: the desktop panel for each plugin, captured from the real client, cropped to the
     panel only and with session titles blurred out. Placeholder on purpose: no dead links. -->
