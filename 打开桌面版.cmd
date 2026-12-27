@echo off
setlocal
pushd "%~dp0"
if exist "release\win-unpacked\VideoCut.exe" (
  start "" "release\win-unpacked\VideoCut.exe"
) else (
  call npm run desktop
  if errorlevel 1 pause
)
popd
endlocal
