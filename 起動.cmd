@echo off
chcp 65001 >nul
cd /d "%~dp0"

if not exist "node_modules" (
  call npm.cmd install
  if errorlevel 1 (
    echo npm install でエラーが発生しました。
    pause
    exit /b 1
  )
)

call npm.cmd run dev
if errorlevel 1 (
  echo npm run dev でエラーが発生しました。
  pause
  exit /b 1
)

pause