@echo off
setlocal
cd /d "%~dp0"
if not exist "%~dp0node_modules\electron\dist\electron.exe" (
  echo Electron is missing. Run npm.cmd ci in this folder.
  pause
  exit /b 1
)
rem Electron needs read and execute access for its sandboxed processes on Windows.
rem This applies only to its own folder; no permissions change on the desktop or the system.
icacls "%~dp0node_modules\electron\dist" /grant "*S-1-15-2-1:(OI)(CI)(RX)" >nul
if errorlevel 1 (
  echo Windows did not allow access to Electron to be set up.
  echo Double-click this file from your own Windows session.
  pause
  exit /b 1
)
start "" /D "%~dp0" "%~dp0node_modules\electron\dist\electron.exe" "%~dp0."
endlocal
