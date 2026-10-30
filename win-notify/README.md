# h-dsh-notify · 系统通知

Native Windows toast notifications for DeepSeek Harness — on task completion, when the agent asks a
question, when it requests permission, and on errors. Also registers a `win_notify` tool the agent can
call itself.

> DSH plugin for DeepSeek Harness desktop · 平台：Windows（主链路也支持 Web UI）· 依赖：无（旧通道兜底需 PowerShell）

## 它做什么

- **任务真正完成时**弹通知（自动模式下每轮对话结束也弹一次，30 秒内不重复）。
- **提问 / 权限申请 / 出错**时分别提醒；同一错误码 5 秒内不重复。
- **`win_notify` 工具**：模型可以主动调用（`title` / `message` / `sound`），长任务、批量处理收尾时用。
- 通知**点击可抬窗口**（可选），音效五档（`Default` / `Reminder` / `Mail` / `Alarm` / `None`）。
- **如实回执**：通知是否真的被前端弹出，要等渲染器回执；拿不到回执就说「已降级为应用内横幅」，不假装成功。

主链路是「宿主入队 → 浏览器 `Notification` → 渲染器回执」，零文件依赖。另有一条**旧通道兜底**
（Windows PowerShell 5.1 直接调 WinRT Toast），默认关闭，由用户在设置页显式开启 —— 它只在渲染器
已经退出（窗口关闭、轮询中断）时才用得上。

## 安装

同仓根 README 的标准三步；本插件额外带 `scripts/`（通知与协议注册脚本），随包提供，不需要你另外准备。

装好后可选手动执行一次（仅旧通道兜底 / 通知点击回跳需要）：

```powershell
# 注册 dshfocus: 协议，让通知被点击时能唤起 DSH 窗口
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\register-focus-protocol.ps1
```

> `.ps1` 必须保持 **UTF-8 带 BOM**、`.cmd` 必须 **GBK + CRLF**（Windows PowerShell 5.1 直读无 BOM 的
> UTF-8 会解析失败）。仓库已用 `.gitattributes` 固定换行，不要手工转换。

## 使用

- **设置 → 系统通知**：开关通知总闸、自动模式、提问提醒、权限提醒、出错提醒、旧通道兜底、音效，
  以及「请求权限」按钮（浏览器通知权限需要用户点一次授权）。
- **会话输入区**：插件在输入框下沿加了一个拖动条 —— 向上拖扩大输入区，双击恢复自动高度。
- **模型侧**：`win_notify(title, message, sound)`；通知横幅点击会把 DSH 窗口提到前台。

## 配置

本插件没有 `Config` 字段，所有开关都在**设置 → 系统通知**里，改完即时生效。

| 设置项 | 默认 | 说明 |
|---|---|---|
| 系统通知 | 开 | 总闸；关掉后 `win_notify` 会返回「系统通知已关闭」 |
| 自动模式 | 开 | 每轮对话结束自动弹一次（30 秒内不重复） |
| 提问提醒 | 开 | 模型向你提问时弹 |
| 权限提醒 | 开 | 请求权限时弹 |
| 出错提醒 | 开 | 任务出错 / 被截断 / 阻塞时弹 |
| 旧通道兜底 | 关 | 用 PowerShell 5.1 直接发 WinRT Toast（渲染器不在线时才有意义） |
| 音效 | `Reminder` | `Default` / `Reminder` / `Mail` / `Alarm` / `None` |

## 依赖与限制

- 主链路依赖浏览器 **Notification API** 与授权：未授权时静默降级为应用内横幅，并在回执里说明原因。
- 旧通道与回跳协议**仅 Windows**（Windows PowerShell 5.1 + `wscript.exe`）；其他平台只走主链路。
- 旧通道的 AUMID 注册（通知上显示的应⽤名）只对**旧启动器布局**有意义：安装版桌面端由系统快捷方式
  承担该职责，脚本检测不到旧启动器资源时会直接跳过并打印说明，不报错。
- 只对**根会话**发通知，子代理（team 队员）不弹。
- 宿主半身改动需重启 DSH；`lib/client.js` 改动免重启（客户端热链）。
- 在 DSH Desktop 0.2.1-rc.3 上验证。

## 许可

MIT（见仓根 [LICENSE](../LICENSE)）
