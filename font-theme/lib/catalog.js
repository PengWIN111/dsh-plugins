// catalog.js —— 字体目录：**单一来源**。host 半身把它当注入表的一行 global 推到页面，
// client 半身读 globalThis.__h_dsh_font_theme__ 渲染下拉；head 引导脚本也读它。
//
// ⚠ 家族名必须与**系统注册名逐字一致**，否则静默回退。本文件里的名字全部是**实测值**：
//   GDI+ `[System.Drawing.FontFamily]::Families` 枚举（装完后新进程复核过）：
//     常见已装：HarmonyOS Sans SC Medium / Noto Sans SC Medium / Microsoft YaHei / Cascadia Code / Consolas
//           MiSans / MiSans Medium / 更纱黑体 UI SC / 等距更纱黑体 SC / Maple Mono CN
//           霞鹜新晰黑 / 霞鹜文楷 屏幕阅读版 / JetBrains Mono
//     需自行安装：思源黑体 CN / 思源黑体 CN Medium（与 Noto Sans SC 同源）
//   **中文名陷阱**：霞鹜三款与更纱两款的注册名是**中文**——
//     `霞鹜文楷 屏幕阅读版`（不是 LXGW WenKai Screen）、`更纱黑体 UI SC`（不是 Sarasa UI SC）、
//     `等距更纱黑体 SC`（不是 Sarasa Mono SC）。写英文名会静默回退，实测过。
//   目录里仍把英文名放第二位做兜底（别的机器/别的 locale 可能注册英文名）。

/** 官方基础样式表（dsh-client-ui-theme/lib/client.js:1047 的 base.css 段）原样照抄，用于「跟随官方默认」。 */
export const OFFICIAL_UI = '-apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Helvetica Neue", Helvetica, Arial, sans-serif'
export const OFFICIAL_CODE = '"SF Mono", "JetBrains Mono", "Fira Code", Consolas, "Liberation Mono", Menlo, Courier, "PingFang SC", "Microsoft YaHei"'

export const DEFAULT_UI = 'harmony'
export const DEFAULT_CODE = 'cascadia'

/**
 * status: installed=通常已装（立刻生效） ｜ local=需要用户自行安装后才生效
 */
export const CATALOG = {
  version: 3,
  defaults: { ui: DEFAULT_UI, code: DEFAULT_CODE },
  ui: [
    { id: 'harmony', label: '鸿蒙黑体 Medium', status: 'installed', note: '插件默认。中黑 + 大中宫，长文抗疲劳',
      stack: '"HarmonyOS Sans SC Medium", "Noto Sans SC Medium", "Microsoft YaHei", sans-serif' },
    { id: 'misans', label: 'MiSans', status: 'installed', note: '小米官方全球免费商用，屏显优化、气质接近苹方',
      stack: '"MiSans Medium", "MiSans", "HarmonyOS Sans SC Medium", "Noto Sans SC Medium", "Microsoft YaHei", sans-serif' },
    { id: 'sarasa-ui', label: '更纱黑体 UI SC', status: 'installed', note: 'Inter 西文 + 思源汉字，中英文比例最整齐',
      stack: '"更纱黑体 UI SC", "Sarasa UI SC", "HarmonyOS Sans SC Medium", "Microsoft YaHei", sans-serif' },
    { id: 'lxgw-xihei', label: '霞鹜新晰黑', status: 'installed', note: '现代黑体，笔画干净、免费',
      stack: '"霞鹜新晰黑", "HarmonyOS Sans SC Medium", "Noto Sans SC Medium", sans-serif' },
    { id: 'wenkai-screen', label: '霞鹜文楷 屏幕阅读版', status: 'installed', note: '楷体、阅读友好；适合细读，不建议满屏 UI',
      stack: '"霞鹜文楷 屏幕阅读版", "霞鹜新晰黑", "Noto Sans SC Medium", sans-serif' },
    { id: 'noto', label: 'Noto Sans SC Medium', status: 'installed', note: 'Google 发行的思源黑体简体版',
      stack: '"Noto Sans SC Medium", "HarmonyOS Sans SC Medium", "Microsoft YaHei", sans-serif' },
    { id: 'yahei', label: '微软雅黑', status: 'installed', note: 'Windows 原生，改造前的老样子',
      stack: '"Microsoft YaHei", "Microsoft YaHei UI", sans-serif' },
    { id: 'source-han', label: '思源黑体 CN Medium（需自行安装）', status: 'local', note: '与 Noto Sans SC 同源，装了基本重复；装好系统字体即生效',
      stack: '"思源黑体 CN Medium", "Noto Sans SC Medium", "HarmonyOS Sans SC Medium", sans-serif' },
    { id: 'system', label: '跟随官方默认', status: 'installed', note: '撤销本插件的字体覆盖（用 DSH 自带字体栈）',
      stack: OFFICIAL_UI },
  ],
  code: [
    { id: 'cascadia', label: 'Cascadia Code', status: 'installed', note: '插件默认。微软开源，带连字',
      stack: '"Cascadia Code", Consolas, monospace' },
    { id: 'sarasa-mono', label: '等距更纱黑体 SC', status: 'installed', note: '中英等宽，补上中英对齐这个缺口',
      stack: '"等距更纱黑体 SC", "Sarasa Mono SC", "Cascadia Code", Consolas, monospace' },
    { id: 'maple', label: 'Maple Mono CN', status: 'installed', note: '圆润风格 + 中英等宽（CN 版含汉字，17.7MB）',
      stack: '"Maple Mono CN", "Maple Mono", "Cascadia Code", Consolas, monospace' },
    { id: 'jetbrains', label: 'JetBrains Mono', status: 'installed', note: '开源 OFL，代码字体口碑顶级',
      stack: '"JetBrains Mono", "Cascadia Code", Consolas, monospace' },
    { id: 'consolas', label: 'Consolas', status: 'installed', note: 'Windows 原生等宽',
      stack: 'Consolas, "Cascadia Code", monospace' },
    { id: 'system', label: '跟随官方默认', status: 'installed', note: '撤销本插件的代码字体覆盖',
      stack: OFFICIAL_CODE },
  ],
}

/** 取某项的字体栈；找不到就回退官方默认（防空 id / 目录漂移）。 */
export function stackFor(kind, id) {
  const list = CATALOG[kind] ?? []
  const hit = list.find((entry) => entry.id === id)
  return hit === undefined ? CATALOG[kind === 'code' ? 'code' : 'ui'].find((e) => e.id === 'system').stack : hit.stack
}
