@echo off
rem Starts the web remake with the trained AI teammates and opens the browser. Close the other game servers first (port 3000).
chcp 65001 >nul
setlocal EnableExtensions DisableDelayedExpansion
title AI teammates - server
node "%~dp0live\start.mjs" --open
if errorlevel 1 goto :fail
exit /b 0

:fail
echo.
echo It stopped: see the messages above. If the port is in use, close the other game server window first.
pause
exit /b 1
