<#
.SYNOPSIS
    注册 dshfocus: 私有协议，使系统通知（Toast）被点击时能唤起 DeepSeek Harness 壳窗口。

.DESCRIPTION
    写 HKCU\Software\Classes\dshfocus（URL Protocol 空串 + shell\open\command 指向
    与本脚本同目录的 focus-dsh.vbs），写后读回验证，失败即终止。协议忽略一切参数，
    只做「启动壳 exe」——壳是单实例，第二次启动会把已存在窗口还原并前置。
    幂等；每次服务器启动重跑；用户也可双击 注册回跳协议.cmd 手动重跑。
    ⚠ 编码铁律：本文件必须保持 UTF-8 带 BOM（PS 5.1 -File 直读无 BOM 的 UTF-8 会解析崩溃）。

.EXAMPLE
    powershell -NoProfile -ExecutionPolicy Bypass -File register-focus-protocol.ps1
#>

$ErrorActionPreference = 'Stop'

$proto   = 'dshfocus'
# 2026-10-30 发布改造：focus-dsh.vbs 就在本脚本同目录（插件自带脚本，不依赖工作区布局）
$vbs     = Join-Path $PSScriptRoot 'focus-dsh.vbs'
$wscript = Join-Path $env:WINDIR 'System32\wscript.exe'

if (-not (Test-Path $vbs))     { throw "focus-dsh.vbs 不存在: $vbs" }
if (-not (Test-Path $wscript)) { throw "wscript.exe 不存在: $wscript" }

$base = 'HKCU:\Software\Classes\' + $proto
$cmd  = '"' + $wscript + '" "' + $vbs + '" "%1"'

# 逐级建键：PowerShell 注册表 provider 不保证为多级路径创建中间键
$null = New-Item -Path $base -Force
Set-ItemProperty -Path $base -Name '(default)'     -Value ('URL:' + $proto + ' protocol') -Type String
Set-ItemProperty -Path $base -Name 'URL Protocol'  -Value '' -Type String
foreach ($sub in 'shell', 'shell\open', 'shell\open\command') {
    $null = New-Item -Path ($base + '\' + $sub) -Force
}
Set-ItemProperty -Path ($base + '\shell\open\command') -Name '(default)' -Value $cmd -Type String

# 全新读回验证
$got = (Get-ItemProperty -Path ($base + '\shell\open\command') -Name '(default)' -ErrorAction Stop).'(default)'
if ($got -ne $cmd) { throw "协议读回验证失败: 期望 '$cmd'，实际 '$got'" }

Write-Output "dshfocus 协议注册成功: $proto -> $cmd"
