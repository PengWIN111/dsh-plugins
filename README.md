# DSH Plugins

My self-built plugins for **DeepSeek Harness (DSH)** desktop — the Windows desktop client for
DeepSeek's agent harness. Each subdirectory is one self-contained plugin package.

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

## How a DSH plugin is installed

DSH plugins are ordinary npm-style packages declared in a **profile**. There is no marketplace install
for a local folder — you copy the package in and declare it as a `file:` dependency:

1. Copy the plugin directory into your profile's `plugins/` folder:

   ```
   %USERPROFILE%\.dsh\profiles\desktop\plugins\<directory>\
   ```

2. Declare it in that profile's `package.json`:

   ```jsonc
   {
     "dependencies": {
       "h-dsh-notify": "file:plugins\\win-notify"
     }
   }
   ```

   The left side **must equal** the `name` field in the plugin's own `package.json`.

3. Install so the loader can resolve it (run inside the profile folder):

   ```powershell
   cd "$env:USERPROFILE\.dsh\profiles\desktop"
   pnpm install
   ```

4. Restart DSH, then open **设置 → 插件**. The package appears as *已安装 / 未启用* — flip its switch.
   Plugins with a browser half (`lib/client.js`) hot-reload without a restart; host-side changes
   (`lib/index.js`) need a restart.

Each plugin's README repeats these steps with its own specifics (extra scripts, environment variables,
external tools).

## Compatibility

- These plugins target the **DSH desktop plugin ABI** (host half exports `name` / `inject` / `apply` /
  `Config`; client half registers through `window.__ModuleLoader__.load`). That ABI is not frozen —
  a DSH upgrade can break a plugin, and each README states what it depends on.
- Plugin package names are `h-dsh-*` and are **not published to npm**; install from this repo.
- Windows is the only supported platform for `win-notify` (WinRT toast) and `git-status` (PowerShell
  calls). The others are web-UI only and mostly platform-neutral.

## License

[MIT](LICENSE) © 2026 PengWIN111
