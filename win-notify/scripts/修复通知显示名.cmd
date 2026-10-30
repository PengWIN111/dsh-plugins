@echo off
chcp 936 >nul
title DSH 通知显示名修复（AUMID 重注册）
echo ================================================
echo   DSH 通知显示名修复
echo   重注册 Toast AUMID（注册表 + 开始菜单快捷方式）
echo   日志写入: 通知修复日志.txt
echo ================================================
echo.
cd /d "%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0register-aumid.ps1" >> "%~dp0通知修复日志.txt" 2>&1
if %errorlevel%==0 (
    echo [OK] 修复完成，AUMID 已重新注册。
) else (
    echo [!!] 修复失败，请查看 通知修复日志.txt
)
echo.
pause
