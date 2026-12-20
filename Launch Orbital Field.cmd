@echo off
setlocal
cd /d "%~dp0"
if not exist ".orbital-cache\tmp" mkdir ".orbital-cache\tmp"
if exist ".orbital-cache\tmp\" (
  set "TEMP=%CD%\.orbital-cache\tmp"
  set "TMP=%CD%\.orbital-cache\tmp"
)
where node.exe >nul 2>&1
if errorlevel 1 (
  echo Install Node.js 22 or later and run this file again.
  pause
  exit /b 1
)
if not exist "node_modules\satellite.js\dist\satellite.es.js" goto install
if not exist "node_modules\satellite-bulk\wasm-build\base-release\index.js" goto install
if not exist "node_modules\astronomy-engine\esm\astronomy.js" goto install
if not exist "node_modules\three\build\three.module.js" goto install
goto launch

:install
call npm.cmd ci --omit=dev --no-fund --no-audit
if errorlevel 1 (
  pause
  exit /b 1
)

:launch
node launch.mjs
if errorlevel 1 pause
