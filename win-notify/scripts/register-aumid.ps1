<#
.SYNOPSIS
    为 DSH 注册 Toast 应用标识（AUMID），使系统通知显示为 "DeepSeek Harness"。

.DESCRIPTION
    v1.1 双通道（2026-09-09 方案；本文件为 2026-09-10 重建版，原文件随
    原文件曾因打包清理误删，现按 2026-09-09 的实测记录重建）：
      通道1（主）：注册表法（官方 Option 2）—— 写
                  HKCU\Software\Classes\AppUserModelId\DeepSeekHarness.DSH
                  的 DisplayName / IconUri，纯 PowerShell 稳定，写后读回验证，失败即终止。
      通道2（附加）：开始菜单快捷方式 + COM IPropertyStore 写 AppUserModel.ID
                  （服务进程曾出现 COM 写属性失败，故降级为附加通道），写后读回验证，
                  失败仅警告不阻断。
    每次调用都会重写，幂等可重复执行。由服务器启动时调用一次；notify.ps1 发现
    快捷方式缺失时也会自愈调用。
    ⚠ 编码铁律：本文件必须保持 UTF-8 带 BOM（5.1 -File 直读无 BOM 的 UTF-8 会解析崩溃）。

.EXAMPLE
    powershell -NoProfile -ExecutionPolicy Bypass -File register-aumid.ps1
#>

param(
    # 旧启动器目录（内含 open-dsh.vbs 与 DeepSeek Harness.ico）。
    # 2026-10-30 发布改造：现役 DSH 桌面端是安装版，通知显示名由系统快捷方式承担，
    # 本通道默认跳过；确有旧启动器布局时显式传入 -LauncherRoot <目录> 即可恢复。
    [string]$LauncherRoot = ''
)

$ErrorActionPreference = 'Stop'

$AUMID   = 'DeepSeekHarness.DSH'
$lnkDir  = Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs'
$lnkPath = Join-Path $lnkDir 'DeepSeek Harness.lnk'
# 旧启动器资源（可选）：-LauncherRoot 未给 ⇒ 留空 ⇒ 下方提前退出（安装版桌面端为预期状态）
$vbs     = if ($LauncherRoot) { Join-Path $LauncherRoot 'open-dsh.vbs' } else { '' }
$icon    = if ($LauncherRoot) { Join-Path $LauncherRoot 'DeepSeek Harness.ico' } else { '' }
$wscript = Join-Path $env:WINDIR 'System32\wscript.exe'

# 没有旧启动器资源就直接跳过并在日志说明：注册 AUMID 的目的是让通知显示正确名称，
# 安装版桌面端由系统快捷方式承担该职责，此通道本就为降级保留。
if (-not $vbs -or -not (Test-Path $vbs) -or -not (Test-Path $icon)) {
    Write-Warning "未提供旧启动器资源（-LauncherRoot='$LauncherRoot'）→ 跳过 AUMID 注册（安装版桌面端为预期状态）。"
    exit 0
}

# ---------- 通道1（主）：注册表 AppUserModelId（官方 Option 2） ----------
$regPath = 'HKCU:\Software\Classes\AppUserModelId\' + $AUMID
$null = New-Item -Path $regPath -Force
Set-ItemProperty -Path $regPath -Name DisplayName -Value 'DeepSeek Harness'
Set-ItemProperty -Path $regPath -Name IconUri    -Value $icon

# 全新读回验证
$regOk = $false
if (Test-Path $regPath) {
    $dn = (Get-ItemProperty $regPath -Name DisplayName -ErrorAction Stop).DisplayName
    $iu = (Get-ItemProperty $regPath -Name IconUri -ErrorAction Stop).IconUri
    $regOk = ($dn -eq 'DeepSeek Harness') -and ($iu -eq $icon)
}
if (-not $regOk) { throw "注册表通道读回验证失败: $regPath" }

# ---------- 通道2（附加）：开始菜单快捷方式 + AppUserModel.ID 属性 ----------
$lnkWarn = $null
try {
    if (-not (Test-Path $lnkDir)) { New-Item -ItemType Directory -Path $lnkDir -Force | Out-Null }
    Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;

public static class DshAumid {
    [ComImport, Guid("00021401-0000-0000-C000-000000000046")]
    private class ShellLink { }

    [ComImport, InterfaceType(ComInterfaceType.InterfaceIsIUnknown), Guid("000214F9-0000-0000-C000-000000000046")]
    private interface IShellLinkW {
        void GetPath([Out, MarshalAs(UnmanagedType.LPWStr)] System.Text.StringBuilder pszFile, int cch, IntPtr pfd, uint fFlags);
        void GetIDList(out IntPtr ppidl);
        void SetIDList(IntPtr pidl);
        void GetDescription([Out, MarshalAs(UnmanagedType.LPWStr)] System.Text.StringBuilder pszName, int cch);
        void SetDescription([MarshalAs(UnmanagedType.LPWStr)] string pszName);
        void GetWorkingDirectory([Out, MarshalAs(UnmanagedType.LPWStr)] System.Text.StringBuilder pszDir, int cch);
        void SetWorkingDirectory([MarshalAs(UnmanagedType.LPWStr)] string pszDir);
        void GetArguments([Out, MarshalAs(UnmanagedType.LPWStr)] System.Text.StringBuilder pszArgs, int cch);
        void SetArguments([MarshalAs(UnmanagedType.LPWStr)] string pszArgs);
        void GetHotkey(out ushort pwHotkey);
        void SetHotkey(ushort wHotkey);
        void GetShowCmd(out int piShowCmd);
        void SetShowCmd(int iShowCmd);
        void GetIconLocation([Out, MarshalAs(UnmanagedType.LPWStr)] System.Text.StringBuilder pszIconPath, int cch, out int piIcon);
        void SetIconLocation([MarshalAs(UnmanagedType.LPWStr)] string pszIconPath, int iIcon);
        void SetRelativePath([MarshalAs(UnmanagedType.LPWStr)] string pszPathRel, uint dwReserved);
        void Resolve(IntPtr hwnd, uint fFlags);
        void SetPath([MarshalAs(UnmanagedType.LPWStr)] string pszFile);
    }

    [ComImport, InterfaceType(ComInterfaceType.InterfaceIsIUnknown), Guid("0000010B-0000-0000-C000-000000000046")]
    private interface IPersistFile {
        void GetClassID(out Guid pClassID);
        int IsDirty();
        void Load([MarshalAs(UnmanagedType.LPWStr)] string pszFileName, uint dwMode);
        void Save([MarshalAs(UnmanagedType.LPWStr)] string pszFileName, bool fRemember);
        void SaveCompleted([MarshalAs(UnmanagedType.LPWStr)] string pszFileName);
        void GetCurFile([Out, MarshalAs(UnmanagedType.LPWStr)] out string ppszFileName);
    }

    [ComImport, InterfaceType(ComInterfaceType.InterfaceIsIUnknown), Guid("886D8EEB-8CF2-4446-8D02-CDBA1DBDCF99")]
    private interface IPropertyStore {
        void GetCount(out uint cProps);
        void GetAt(uint iProp, out PROPERTYKEY pkey);
        void GetValue(ref PROPERTYKEY key, out PROPVARIANT pv);
        void SetValue(ref PROPERTYKEY key, ref PROPVARIANT pv);
        void Commit();
    }

    [StructLayout(LayoutKind.Sequential, Pack = 4)]
    private struct PROPERTYKEY {
        public Guid fmtid;
        public uint pid;
    }

    [StructLayout(LayoutKind.Explicit)]
    private struct PROPVARIANT {
        [FieldOffset(0)] public ushort vt;
        [FieldOffset(8)] public IntPtr pszVal;
    }

    /// <summary>创建/重写快捷方式并写入 AppUserModel.ID，写后读回验证；失败抛异常。</summary>
    public static string Register(string lnkPath, string appId, string targetPath, string arguments, string workingDir, string iconPath, string description) {
        var raw = (IShellLinkW)new ShellLink();
        raw.SetPath(targetPath);
        raw.SetArguments(arguments);
        raw.SetWorkingDirectory(workingDir);
        if (!string.IsNullOrEmpty(iconPath)) raw.SetIconLocation(iconPath, 0);
        raw.SetDescription(description);
        raw.SetShowCmd(1);

        var pf = (IPersistFile)raw;
        pf.Save(lnkPath, true);

        var ps = (IPropertyStore)raw;
        PROPERTYKEY key = new PROPERTYKEY { fmtid = new Guid("9F4C2855-9F79-4B39-A8D0-E1D42DE1D5F3"), pid = 5 };
        PROPVARIANT pv = new PROPVARIANT { vt = 31, pszVal = Marshal.StringToCoTaskMemUni(appId) };
        try {
            ps.SetValue(ref key, ref pv);
            ps.Commit();
        } finally {
            Marshal.FreeCoTaskMem(pv.pszVal);
        }

        // .lnk 的属性存储由 IPersistFile::Save 序列化到磁盘：Commit 之后必须再 Save 一次
        pf.Save(lnkPath, true);

        // 全新实例重开文件，验证磁盘上的真实属性
        var raw2 = (IShellLinkW)new ShellLink();
        var pf2 = (IPersistFile)raw2;
        pf2.Load(lnkPath, 0);
        var ps2 = (IPropertyStore)raw2;
        PROPVARIANT check = new PROPVARIANT();
        ps2.GetValue(ref key, out check);
        return (check.vt == 31 && check.pszVal != IntPtr.Zero) ? Marshal.PtrToStringUni(check.pszVal) : "";
    }
}
"@

    $actual = [DshAumid]::Register($lnkPath, $AUMID, $wscript, ('"' + $vbs + '"'), (Split-Path $vbs -Parent), $icon, 'DeepSeek Harness 启动器（系统通知应用标识注册）')
    if ($actual -ne $AUMID) { $lnkWarn = "lnk 属性读回不符: 期望 '$AUMID' 实际 '$actual'" }
} catch {
    $lnkWarn = 'lnk 通道失败（附加通道，不影响注册表主通道）: ' + $_.Exception.Message
}

if ($lnkWarn) {
    Write-Output "AUMID 注册成功（注册表主通道）: $regPath`n警告: $lnkWarn"
} else {
    Write-Output "AUMID 注册成功（双通道）: $regPath + $lnkPath -> $AUMID"
}