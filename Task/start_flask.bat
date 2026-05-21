@echo off
:: ═══════════════════════════════════════════════════════════════
::  Task Management Platform  –  start_flask.bat
::  Windows 啟動 Flask API（背景服務）
::  建議：設定為 Windows 服務或 Task Scheduler 開機自動執行
:: ═══════════════════════════════════════════════════════════════

cd /d C:\Task

:: 確認 Python 存在
where python >nul 2>&1
if errorlevel 1 (
    echo [ERROR] Python not found. Please install Python 3.11+
    pause
    exit /b 1
)

:: 安裝套件（首次執行）
if not exist ".deps_installed" (
    echo Installing dependencies...
    python -m pip install -r requirements.txt
    echo. > .deps_installed
)

:: 建立必要目錄
if not exist "uploads" mkdir uploads
if not exist "exports" mkdir exports
if not exist "logs"    mkdir logs

:: 啟動 Flask
echo Starting Flask API on port 5000...
python app.py

pause
