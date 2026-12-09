@echo off
setlocal DisableDelayedExpansion
chcp 65001 >nul 2>&1
pushd "%~dp0" || (echo Cannot open the preview folder. & pause & exit /b 1)
where node.exe >nul 2>&1 || (echo Install Node.js 24.14.1 or later, then open this file again. & popd & pause & exit /b 1)
node.exe -e "const a=process.versions.node.split('.').map(Number);process.exit(a[0]>24||a[0]===24&&(a[1]>14||a[1]===14&&a[2]>=1)?0:1)"
if errorlevel 1 (
  echo Node.js 24.14.1 or later is required.
  node.exe --version
  popd
  pause
  exit /b 1
)
node.exe "%CD%\app\packages\character-core\bin\companion-local.mjs" "%CD%\preview-data"
set "code=%errorlevel%"
popd
if not "%code%"=="0" (
  echo AI Brain stopped with exit code %code%. See the message above.
  pause
)
exit /b %code%
