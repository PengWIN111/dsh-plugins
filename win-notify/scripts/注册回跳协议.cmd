@echo off
REM Double-click entry: registers the dshfocus: protocol for toast click-through.
REM The agent shell cannot write HKCU, so this MUST be run by the user.
setlocal
set "PS=powershell.exe"
"%PS%" -NoProfile -ExecutionPolicy Bypass -File "%~dp0register-focus-protocol.ps1"
echo.
echo exit=%ERRORLEVEL%
reg query "HKCU\Software\Classes\dshfocus\shell\open\command" /ve
echo.
pause
