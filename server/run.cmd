@echo off
setlocal
set "ROOT=%~dp0.."
cd /d "%ROOT%"
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js is required. Install Node 20 or newer, then run this again.
  exit /b 1
)
if not exist "node_modules\ws" (
  if exist "server\package.json" (
    pushd server
    call npm install
    popd
  ) else (
    call npm install
  )
)
set "SHOCKHUB_ROOT=%CD%"
if not exist "models\ggml-base.en-q8_0.bin" goto fetch
if not exist "whisper\win32-x64\whisper-server.exe" if not exist "whisper\linux-x64\whisper-server" goto fetch
goto run
:fetch
echo Speech models or whisper.cpp binaries are missing. Fetching...
node scripts/fetch-model.js
:run
node server/index.js %*
