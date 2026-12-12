@echo off
rem Quickstart: runs BA Scout straight from the source, no build needed. Double-click this file.
cd /d "%~dp0"
title BA Scout

where node >nul 2>nul
if errorlevel 1 goto nonode

if exist "node_modules" goto haveModules
echo Installing packages. The first time takes a few minutes...
call npm install
if errorlevel 1 goto fail
:haveModules

call scripts\ensure-electron.cmd
if errorlevel 1 goto fail

call npm run dev
pause
exit /b 0

:nonode
echo Node.js is not installed. Install the LTS version from https://nodejs.org, then double-click this file again.
pause
exit /b 1

:fail
echo.
echo Something went wrong. Copy the text above and send it to Claude.
pause
exit /b 1
