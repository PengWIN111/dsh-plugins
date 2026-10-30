# DSH Plugins

My self-built plugins for **DeepSeek Harness (DSH)** desktop — the Windows desktop client for
DeepSeek's agent harness. Each subdirectory is one self-contained plugin package (**bundle**).

**Language:** the plugins are written for a Chinese-language DSH UI, so their READMEs, settings labels
and descriptions are in Chinese. Code and install steps are language-neutral.

> Tested on **DSH Desktop 0.2.1-rc.3**（Windows 11 · PowerShell 7.6）. See [Compatibility](#compatibility).

---

## Plugins

| Directory | Package name | What it does |
|---|---|---|
| [`font-theme/`](font-theme/README.md) | `h-dsh-font-theme` | 字体主题：界面字体与代码字体共 15 款，设置页下拉即切，刷新不闪回 |
| [`tokens-stats/`](tokens-stats/README.md) | `h-dsh-tokens-stats` | Token 统计：侧栏入口，按时间段查看用量与缓存命中率 |
| [`team-model/`](team-model/README.md) | `h-dsh-team-model` | 团队模型：给每个团队子代理单独指定模型、推理档位与预设 |
| [`win-notify/`](win-notify/README.md) | `h-dsh-notify` | 系统通知：任务完成 / 提问 / 权限申请弹窗提醒，并注册 `win_notify` 工具 |
| [`seedream/`](seedream/README.md) | `h-dsh-seedream` | AI 出图：Seedream（火山方舟）与千问双后端，出图前确认型号与分辨率 |
| [`git-status/`](git-status/README.md) | `h-dsh-git-status` | 未提交提醒：未提交状态角标，一键把提交指令草稿填入输入框 |
| [`project-overview/`](project-overview/README.md) | `h-dsh-project-overview` | 项目一览：把「记忆卡 / 交接件」收成一页纸看板，可改状态、复制引用 |

---

## Install

A DSH plugin is an npm-style package whose `package.json` declares `dsh.bundle` (a configuration
layer). Install it with the DSH CLI — it forwards to pnpm inside the target profile and then appends
the bundle to `dsh.profile.bundles`:

```powershell
# Prerequisites: Node.js + pnpm + the dsh CLI
npm install -g @deepseek-ai/dsh pnpm
```

**1 · From this repository** (clone once, then install the package you want):

```powershell
git clone https://github.com/PengWIN111/dsh-plugins.git
dsh plugin --profile desktop add ./dsh-plugins/win-notify
```

**2 · From a packed tarball** (built artifacts, no install-time build permission needed):

```powershell
cd dsh-plugins/win-notify
pnpm pack                      # -> h-dsh-notify-0.1.0.tgz
dsh plugin --profile desktop add ./h-dsh-notify-0.1.0.tgz
```

**3 · From npm** (once a package is published there):

```powershell
dsh plugin --profile desktop add h-dsh-notify
```

Then restart DSH and open **设置 → 插件**: the package appears as *已安装 / 未启用* — flip its switch.
Plugins with a browser half (`lib/client.js`) hot-reload without a restart; host-side changes
(`lib/index.js`) need a restart.

### Verify it actually mounted

Installing can succeed while the layer stays unmounted. Check the composed config:

```powershell
dsh --profile desktop --dump-config
```

You should see a row whose id/name is the package name (`h-dsh-*`). If it is missing, the usual cause
is a package whose `files` allowlist dropped `cordis.patch.yml` or the entry module.

> **Do not copy a plugin folder into the profile by hand.** pnpm's hoisted linker copies `file:`
> dependencies as real directories and the bundle layer never gets registered — the plugin shows up as
> installed but does nothing.

Each plugin's README repeats the steps with its own extras (scripts, environment variables, external
tools).

---

## Compatibility

- These plugins target the **DSH desktop plugin ABI** (host half exports `name` / `inject` / `apply` /
  `Config`; client half registers through `window.__ModuleLoader__.load`). That ABI is not frozen —
  a DSH upgrade can break a plugin, and each README states what it depends on.
- Packages are named `h-dsh-*`. They are **not published to npm yet**; today the repository and packed
  tarballs are the install sources.
- Platform support:

| Package | Platform | Extra requirements |
|---|---|---|
| `h-dsh-notify` | Windows only | Windows PowerShell 5.1 (ships with Windows) for the WinRT toast |
| `h-dsh-git-status` | Windows | `git` on `PATH`; PowerShell for the prompt draft |
| `h-dsh-seedream` | any | `ARK_API_KEY` (火山方舟) and/or `DASHSCOPE_API_KEY` (阿里云百炼) |
| `h-dsh-project-overview` | any | expects the memory-card / handoff page layout described in its README |
| `h-dsh-font-theme`, `h-dsh-tokens-stats`, `h-dsh-team-model` | any | — |

---

## Safety and data flow

- **No telemetry, no phone-home.** Nothing in this repository sends data anywhere on its own.
- **Network access is limited to the vendors you configure.** The only outbound calls are the image
  backends in `h-dsh-seedream` (Volcengine Ark / Alibaba DashScope, using your own API key). Note that a
  local reference image passed to `seedream_draw` is base64-encoded and uploaded to that endpoint.
- **Local HTTP endpoints are unauthenticated.** `h-dsh-project-overview`, `h-dsh-git-status`,
  `h-dsh-tokens-stats` and `h-dsh-notify` register routes on the DSH web server for their panels. They
  are meant to be reached on `127.0.0.1` only; do not expose the DSH port to a network.
- **Secrets stay on your machine.** API keys are read from environment variables or
  `~/.dsh/.credentials.yaml`; no key is logged (scripts print only key length).
- **Packaging hygiene.** Each package declares a `files` allowlist, so local build/deploy artifacts
  (change logs, backups, screenshots) can never end up in a published tarball. The repository contains
  no personal filesystem paths; a `pre-commit` hook enforces this for contributions
  (`git config core.hooksPath .githooks`).

---

## License

[MIT](LICENSE) © 2026 PengWIN111
