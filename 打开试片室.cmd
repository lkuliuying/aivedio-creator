@echo off
pushd "%~dp0"
node tools\round-a\open.ts
if errorlevel 1 (
  pause
) else (
  start "" "http://127.0.0.1:8790/?trial=forest"
)
popd
