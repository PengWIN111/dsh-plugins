# h-dsh-font-theme · 字体主题

Switches the interface font and the code font of the DSH web UI from a built-in list of 15 font stacks — applied instantly from the settings page, with no restart and no first-paint flash.

> DSH plugin for DeepSeek Harness desktop · 依赖：无运行期依赖（Node 内置即可；所选的字体需自行安装到系统）

## 它做什么

- 在 **设置 → 通用** 里追加两行下拉：「界面字体（字体主题）」「代码字体（字体主题）」，选完**立刻生效、不用重启**。
- 下拉里每款字体都带一行中文说明和一行**该字体本身的字形预览**（`中文字形预览：汉字排版不易疲劳 Aa Bb Cc 0123`）。
- 内置 15 个字体栈：界面 9 款、代码 6 款，各含一个「跟随官方默认」选项（即撤销本插件覆盖）。
- 只覆盖两个 CSS 变量——`--dsw-font-family`（界面/正文）与 `--ds-font-family-code`（代码），带 `!important`；**不**逐元素写 `font-family`，因此不会打乱 DSH 自己的字号/行高阶梯。
- host 半身通过 `webserver/index-inject` 注入三行：默认字体栈 `<style>`、字体目录（`globalThis.__h_dsh_font_theme__`）、以及一段 **head 内同步执行**的引导脚本——它在首帧之前读回已保存的选择并覆盖默认栈，所以刷新时不会先闪一下默认字体。
- 选择保存在浏览器 `localStorage`（键 `h-dsh-font-theme:choice`），**按浏览器分别记住**：同一份服务发给多台客户端时，各机各选各的，互不干扰。

## 安装

同仓根 README 的标准步骤：

1. 把本目录拷到 profile 的插件目录：

   ```
   %USERPROFILE%\.dsh\profiles\desktop\plugins\font-theme\
   ```

2. 在该 profile 的 `package.json` 里声明依赖（左边必须等于本包 `name`）：

   ```jsonc
   "dependencies": { "h-dsh-font-theme": "file:plugins\\font-theme" }
   ```

3. 在 profile 目录内执行 `pnpm install`，重启 DSH，打开 **设置 → 插件**，把本插件的开关打开。

4. 本插件特有的一步：**先用系统方式装好你想要的字体**（见下表）。列表里的字体栈是固定的，缺字体不会报错，只会回退到下一个候选。

## 使用

1. 打开 **设置 → 通用**，往下找到「界面字体（字体主题）」「代码字体（字体主题）」两行。
2. 选择任意一款，**立即生效**；说明行会告诉你当前项的用途或回退目标。
3. 想恢复原状：两行都选「跟随官方默认」。
4. 关闭插件（插件页开关）后硬刷新，也会回到 DSH 自带字体。

可选字体（顺序与下拉一致；家族名一律按**系统注册名**书写）：

| 类别 | 选项 |
|---|---|
| 界面（9） | 鸿蒙黑体 Medium（默认）、MiSans、更纱黑体 UI SC、霞鹜新晰黑、霞鹜文楷 屏幕阅读版、Noto Sans SC Medium、微软雅黑、思源黑体 CN Medium、跟随官方默认 |
| 代码（6） | Cascadia Code（默认）、等距更纱黑体 SC、Maple Mono CN、JetBrains Mono、Consolas、跟随官方默认 |

## 配置

**本插件无可配置项**（没有 `Config` schema）。所有选择都在 **设置 → 通用** 的两行下拉里完成，并持久化到浏览器 `localStorage`。

> 为什么不写进 Host settings：第三方插件**不能**写 Host 的 settings 命名空间（白名单限制会报 `settings-not-exposed`），所以只能存 `localStorage`。

## 依赖与限制

- **字体需先装到系统**。未安装的字体不会报错，浏览器按字体栈里的下一款回退；下拉说明行会写明回退目标。
- **家族名必须逐字匹配系统注册名**，否则静默回退。几款中文 UI 字体的注册名是中文——`霞鹜文楷 屏幕阅读版`、`更纱黑体 UI SC`、`等距更纱黑体 SC`（**不是** `LXGW WenKai Screen` / `Sarasa UI SC` / `Sarasa Mono SC`）；`MiSans` 装好后会注册成两个家族（`MiSans` 与 `MiSans Medium`）。
- 字体清单**写死在 `lib/catalog.js`**，不支持在下拉里填任意自定义字体名。要加字体得自己改这个文件（改完需重启）。
- 版式表里标了「默认」的是插件默认字体；其余选项在你机器上没装也能选，只是会按栈回退——下拉说明行写明了回退目标。
- 只改两个 CSS 变量：自带 `font-family` 的组件（部分官方设置行、表单控件）不会跟随本插件；本插件自己的设置行已显式绑定 `var(--dsw-font-family)`。
- 选择存在 `localStorage`：隐私模式下只在本次会话生效；清缓存 / 换浏览器后回到默认。
- 依赖 DSH 的 `webserver/index-inject` 注入点与 `settings.general.item` 槽位，**DSH 大版本升级可能失效**（在 DSH Desktop 0.2.x 上验证）。
- 改 `lib/client.js` 由客户端 HMR 生效，无需重启；改 `lib/index.js` / `lib/catalog.js`（host 半身）**必须重启**。

## 许可

MIT（见仓根 [LICENSE](../LICENSE)）
