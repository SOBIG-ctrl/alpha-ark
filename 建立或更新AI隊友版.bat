@echo off
rem Installs or updates the web remake with the trained AI teammates, next to the other Stronghold-Protocol folders.
rem Put this file beside them (or inside one of them) and double-click it. The other folders are only read.
chcp 65001 >nul
setlocal EnableExtensions DisableDelayedExpansion
title AI teammates - setup
set "BASE=%~dp0"
if exist "%~dp0server\index.js" for %%I in ("%~dp0..") do set "BASE=%%~fI\"
if exist "%~dp0live\setup.mjs" for %%I in ("%~dp0..") do set "BASE=%%~fI\"
set "DIR=%BASE%Stronghold-Protocol-AI"
echo Folder: "%DIR%"

where git >nul 2>nul
if errorlevel 1 goto :nogit
where node >nul 2>nul
if errorlevel 1 goto :nonode

if exist "%DIR%\live\setup.mjs" goto :update
git clone --depth 1 --single-branch -b claude/ecstatic-heisenberg-tjxlcm https://github.com/SOBIG-ctrl/alpha-ark "%DIR%"
if errorlevel 1 goto :fail
goto :setup

:update
git -C "%DIR%" pull --ff-only
if errorlevel 1 goto :fail

:setup
node "%DIR%\live\setup.mjs" --beside
if errorlevel 1 goto :fail
echo.
echo Done. Starting the server. Next time, double-click the start file in "%DIR%".
node "%DIR%\live\start.mjs" --open
if errorlevel 1 goto :fail
exit /b 0

:nogit
echo git was not found. In PowerShell run:  winget install Git.Git   then double-click this file again.
pause
exit /b 1

:nonode
echo Node.js 22 or later was not found. In PowerShell run:  winget install OpenJS.NodeJS.LTS   then double-click this file again.
pause
exit /b 1

:fail
echo.
echo It stopped: see the messages above. If the port is in use, close the other game server window first.
pause
exit /b 1
