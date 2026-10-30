<#
.SYNOPSIS
    Windows 11 系统通知 (Toast) + 音效提示，零依赖（无需安装任何模块）。

.DESCRIPTION
    主通道：原生 WinRT Toast，经 Windows PowerShell 5.1 调用
    Windows.UI.Notifications API，使用自定义 AUMID（DeepSeekHarness.DSH，
    由 register-aumid.ps1 双通道注册：注册表 DisplayName/IconUri + 开始菜单快捷方式）。
    双宿主：Windows PowerShell 5.1（Desktop）宿主 → 进程内联 WinRT Toast（单进程，
    Toast 秒出）；pwsh 7（Core）手动调用 → 落临时脚本 + Start-Process 5.1 子进程执行。
    音效：注册表系统事件 wav（音量跟随系统主音量），Toast 之后异步 Play + 保活 3s；
    Alarm 循环 3s 停；自定义 .wav 保持 PlaySync。wav 缺失时回退 toast 自带音频。
    兜底：Toast 失败时降级为 NotifyIcon 气球通知。

    v1.2.1 重建版（2026-09-10）：原 v1.2.1 于 9-10 清理/工作台切换中丢失，本文件按
    实测记录重建：
    双宿主单进程内联 + toastShownAt 计时 + 音效块后置异步化 + AUMID 变量修复
    （无 $AUMID 中间变量——PS 变量名大小写不敏感曾致 $AUMID/$aumid 互踩；
    lnk 缺失才降级 PowerShell 自带 AUMID 并后台补注册）。
    ⚠ 编码铁律：本文件必须保持 UTF-8 带 BOM（5.1 -File 直读无 BOM 的 UTF-8 会解析崩溃）。

.EXAMPLE
    powershell -NoProfile -ExecutionPolicy Bypass -File notify.ps1 -Title "任务完成" -Message "报告已生成" -Sound Reminder
#>
param(
    [string]$Title   = "任务完成",
    [string]$Message = "",
    [string]$Sound   = "Default"   # Default | Reminder | Mail | Alarm | None | *.wav 路径
)

$ErrorActionPreference = 'Continue'
$ps51 = "$env:WINDIR\System32\WindowsPowerShell\v1.0\powershell.exe"

# ---------- 从注册表获取系统事件音效 wav 路径（.Current 优先），失败返回 $null ----------
function Get-EventWav([string]$eventName) {
    foreach ($ver in @('.Current', '.Default')) {
        $k = 'HKCU:\AppEvents\Schemes\Apps\.Default\' + $eventName + '\' + $ver
        try {
            $p = Get-ItemProperty $k -ErrorAction Stop
            $v = $p.'(default)'
            if ($v) {
                $v = [Environment]::ExpandEnvironmentVariables($v)
                if (Test-Path $v) { return $v }
            }
        } catch { }
    }
    return $null
}

# ---------- 音效参数映射 ----------
# $toastAudio：仅当无独立播放时回退使用的 toast 音频（ms-winsoundevent）
# $playWav   ：独立播放通道（SoundPlayer，走系统主音量），有值则优先
$toastAudio = ''
$playWav    = ''
$playLoop   = $false
switch -Regex ($Sound) {
    '^Default$'  {
        $toastAudio = 'ms-winsoundevent:Notification.Default'
        $w = Get-EventWav 'Notification.Default'
        if ($w) { $playWav = $w; $toastAudio = '' }
    }
    '^Reminder$' {
        $toastAudio = 'ms-winsoundevent:Notification.Reminder'
        $w = Get-EventWav 'Notification.Reminder'
        if ($w) { $playWav = $w; $toastAudio = '' }
    }
    '^Mail$'     {
        $toastAudio = 'ms-winsoundevent:Notification.Mail'
        $w = Get-EventWav 'Notification.Mail'
        if ($w) { $playWav = $w; $toastAudio = '' }
    }
    '^Alarm$'    {
        $toastAudio = 'ms-winsoundevent:Notification.Looping.Alarm'
        $w = Get-EventWav 'Notification.Looping.Alarm'
        if ($w) { $playWav = $w; $playLoop = $true; $toastAudio = '' }
    }
    '^None$'     { $toastAudio = '' }
    '\.wav$'    {
        if (Test-Path $Sound) { $playWav = $Sound }
        else { $toastAudio = 'ms-winsoundevent:Notification.Default' }
    }
    default      { $toastAudio = 'ms-winsoundevent:Notification.Default' }
}
# 自定义 wav 保持 PlaySync（阻塞等播完）；系统音效走异步 Play + 保活
$customSync = ($playWav -and ($Sound -match '\.wav$'))

# ---------- 转义工具 ----------
function ConvertTo-XmlText([string]$s) {
    return $s.Replace('&', '&amp;').Replace('<', '&lt;').Replace('>', '&gt;').Replace('"', '&quot;')
}
function ConvertTo-PsLiteral([string]$s) {
    return "'" + $s.Replace("'", "''") + "'"
}

# ---------- Toast XML 单点构造（含点击回跳） ----------
# launch/arguments 的 dshfocus: 由 §7-E 的协议注册提供 → focus-dsh.vbs → 启动壳 exe
# → 壳的单实例信号把已存在的窗口还原并前置（由桌面壳的托盘逻辑调用）。
# ⚠ 文本必须经 ConvertTo-XmlText 转义；将来新增字段务必一并转义。
# 注：只放一个 protocol 动作，不放 system dismiss —— 若 §M0 判定要加 stub CLSID，
#     官方明确 stub CLSID 会破坏 protocol 以外的激活，故不留 system 动作。
function New-ToastXml([string]$xTitle, [string]$xMessage, [string]$xAudio) {
    $x = '<toast activationType="protocol" launch="dshfocus:focus">'
    $x += '<visual><binding template="ToastGeneric"><text>' + (ConvertTo-XmlText $xTitle) + '</text>'
    if ($xMessage) { $x += '<text>' + (ConvertTo-XmlText $xMessage) + '</text>' }
    $x += '</binding></visual>'
    if ($xAudio) { $x += '<audio src="' + $xAudio + '"/>' }
    $x += '<actions>'
    $x += '<action content="回到 DSH" activationType="protocol" arguments="dshfocus:focus"/>'
    $x += '</actions></toast>'
    return $x
}

# ---------- AUMID 选择：自定义标识（DeepSeek Harness）或 PowerShell 兜底 ----------
# v1.2.1：不再使用 $AUMID 中间变量（PS 变量名大小写不敏感，$AUMID/$aumid 曾互踩），
# 默认即字面量；仅当开始菜单快捷方式缺失（未注册）时降级 PowerShell 自带 AUMID，
# 并后台补注册（不等待）。
$lnkPath        = Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs\DeepSeek Harness.lnk'
$registerScript = Join-Path $PSScriptRoot 'register-aumid.ps1'
$aumid          = 'DeepSeekHarness.DSH'
$aumidLiteral   = "'DeepSeekHarness.DSH'"
if (-not (Test-Path $lnkPath)) {
    $aumid        = '{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\WindowsPowerShell\v1.0\powershell.exe'
    $aumidLiteral = "'{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\WindowsPowerShell\v1.0\powershell.exe'"
    try {
        Start-Process $ps51 -ArgumentList '-NoProfile', '-WindowStyle', 'Hidden', '-ExecutionPolicy', 'Bypass', '-File', $registerScript -WindowStyle Hidden | Out-Null
    } catch { }
}

# ---------- 主通道 A：5.1 Desktop 宿主 → 进程内联 WinRT Toast（单进程） ----------
function Show-ToastInline([string]$xTitle, [string]$xMessage, [string]$xAudio, [string]$xAumid) {
    try {
        [Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime] | Out-Null
        [Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom.XmlDocument, ContentType = WindowsRuntime] | Out-Null
        $xml = New-ToastXml $xTitle $xMessage $xAudio
        $doc = New-Object Windows.Data.Xml.Dom.XmlDocument
        $doc.LoadXml($xml)
        $toast = [Windows.UI.Notifications.ToastNotification]::new($doc)
        [Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier($xAumid).Show($toast)
        return $true
    } catch {
        return $false
    }
}

# ---------- 主通道 B：Core（pwsh 7）宿主 → 临时脚本 + Start-Process 5.1 子进程 ----------
# Core 宿主路径：XML 仍由 New-ToastXml 单点构造，这里只把成品作为 PS 字面量注入子脚本。
# ConvertTo-PsLiteral 双写单引号即足以承载（值注入不再二次解析）；已由同伴核实安全。
$toastBody = @"
`$ErrorActionPreference = 'Stop'
[Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime] | Out-Null
[Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom.XmlDocument, ContentType = WindowsRuntime] | Out-Null
`$aumid = $aumidLiteral
`$xml = $(ConvertTo-PsLiteral (New-ToastXml $Title $Message $toastAudio))
`$doc = New-Object Windows.Data.Xml.Dom.XmlDocument
`$doc.LoadXml(`$xml)
`$toast = [Windows.UI.Notifications.ToastNotification]::new(`$doc)
[Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier(`$aumid).Show(`$toast)
"@

# ---------- 执行主通道并计时（toastShownAt，毫秒） ----------
$sw           = [System.Diagnostics.Stopwatch]::StartNew()
$toastShownAt = -1
$ps51Exit     = -1
$toastOk      = $false
if ($PSVersionTable.PSEdition -eq 'Desktop') {
    $toastOk = Show-ToastInline $Title $Message $toastAudio $aumid
    $sw.Stop()
    $toastShownAt = $sw.ElapsedMilliseconds
    $ps51Exit = if ($toastOk) { 0 } else { 1 }
} else {
    $tmpScript = Join-Path $env:TEMP "dsh_toast_$PID.ps1"
    # 必须带 BOM，Windows PowerShell 5.1 才能正确读取中文
    [System.IO.File]::WriteAllText($tmpScript, $toastBody, [System.Text.UTF8Encoding]::new($true))
    $p = Start-Process $ps51 `
        -ArgumentList '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', $tmpScript `
        -Wait -PassThru -WindowStyle Hidden
    Remove-Item $tmpScript -ErrorAction SilentlyContinue
    $sw.Stop()
    $toastShownAt = $sw.ElapsedMilliseconds
    $ps51Exit = $p.ExitCode
    $toastOk = ($ps51Exit -eq 0)
}

# ---------- 独立音效通道（Toast 之后：系统音效异步 Play + 保活 3s；自定义 wav PlaySync） ----------
if ($playWav) {
    try {
        $player = New-Object System.Media.SoundPlayer $playWav
        if ($playLoop) {
            $player.PlayLooping()
            Start-Sleep -Seconds 3
            $player.Stop()
        } elseif ($customSync) {
            $player.PlaySync()
        } else {
            $player.Play()
            Start-Sleep -Seconds 3
        }
        $player.Dispose()
    } catch { }
}

# ---------- 兜底：Toast 失败时降级为气球通知 ----------
$balloon = $false
if (-not $toastOk -and -not $playWav) {
    try {
        Add-Type -AssemblyName System.Windows.Forms
        Add-Type -AssemblyName System.Drawing
        $n = New-Object System.Windows.Forms.NotifyIcon
        $n.Icon = [System.Drawing.SystemIcons]::Information
        $n.Visible = $true
        $n.ShowBalloonTip(5000, $Title, $Message, [System.Windows.Forms.ToolTipIcon]::Info)
        $balloon = $true
        Start-Sleep -Seconds 5
        $n.Dispose()
    } catch { }
}

# toastOk= / balloon= 是插件判定成败的唯一依据（exit code 恒为 0，不可用作判据）
# 注意：本行会被宿主以 legacy-out: 写进日志，故只放判据字段——$Title / $Message 可能含任务摘要，不打。
Write-Output "notify: Sound=$Sound playWav=$playWav loop=$playLoop aumid=$aumidLiteral toastShownAt=$toastShownAt ps51Exit=$ps51Exit toastOk=$toastOk balloon=$balloon"