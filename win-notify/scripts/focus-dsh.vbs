' focus-dsh.vbs - bring the DeepSeek Harness shell window to the foreground.
' Invoked by the dshfocus: protocol (registered by register-focus-protocol.ps1).
' Launching a SECOND shell instance pokes its single-instance show signal, which
' restores and activates the existing window (Program.cs -> PokeExistingInstance
' -> EventWaitHandle 'Local\dsh-shell-show-signal' -> MainForm.ShowFromTray).
' Pure ASCII on purpose: wscript encoding behaviour is not controllable.
Option Explicit

Dim sh, fso, exe, lnk, sc, fallback
Set sh  = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")

exe = ""

' 1) Desktop shortcut is authoritative: it is re-pointed whenever the shell moves.
lnk = sh.SpecialFolders("Desktop") & "\DeepSeek Harness.lnk"
If fso.FileExists(lnk) Then
    On Error Resume Next
    Set sc = sh.CreateShortcut(lnk)
    If Err.Number = 0 Then
        If LCase(Right(sc.TargetPath, 4)) = ".exe" Then
            If fso.FileExists(sc.TargetPath) Then exe = sc.TargetPath
        End If
    End If
    Err.Clear
    On Error GoTo 0
End If

' 2) Fallbacks: the standard installer location, then the legacy out-of-workspace deploy path.
If exe = "" Then
    fallback = sh.ExpandEnvironmentStrings("%LOCALAPPDATA%") & "\Programs\DeepSeek Harness\DeepSeek Harness.exe"
    If fso.FileExists(fallback) Then exe = fallback
End If
If exe = "" Then
    fallback = sh.ExpandEnvironmentStrings("%LOCALAPPDATA%") & "\Programs\DSH-Shell\DeepSeek Harness.exe"
    If fso.FileExists(fallback) Then exe = fallback
End If

' 3) Nothing to focus: exit silently (never show an error box from a toast click).
If exe = "" Then WScript.Quit 0

' 4) Cold start must run with the shell's own directory as CWD (WebView2 user data).
sh.CurrentDirectory = fso.GetParentFolderName(exe)
sh.Run """" & exe & """", 1, False
