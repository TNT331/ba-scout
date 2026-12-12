@echo off
rem Builds the portable BA Scout. Double-click this file.
rem Result: portable\BA Scout <version>\ (the app; keeps its settings in a "data" folder inside),
rem portable\BA Scout.cmd (double-click to start it) and portable\BA-Scout-Portable-<version>.zip
rem (also in dist\) to move or share.
rem Needs Node.js LTS from https://nodejs.org and an internet connection the first time.
cd /d "%~dp0"
title Building BA Scout (portable)

where node >nul 2>nul
if errorlevel 1 goto nonode

echo Step 1 of 4: installing packages. The first time takes a few minutes...
call npm.cmd install
if errorlevel 1 goto fail

echo.
echo Step 2 of 4: setting up Electron...
call scripts\ensure-electron.cmd
if errorlevel 1 goto fail

echo.
echo Step 3 of 4: building BA Scout...
call npm.cmd run build:app
if errorlevel 1 goto fail

echo.
echo Step 4 of 4: making the portable app...
call scripts\make-portable.cmd
if errorlevel 1 goto fail

echo.
echo Done. In the "portable" folder, double-click "BA Scout.cmd" to start it.
echo The app itself is in the "BA Scout <version>" folder next to it; the zip is there too (and in "dist").
start "" "%~dp0portable"
echo.
pause
exit /b 0

:nonode
echo Node.js is not installed. Install the LTS version from https://nodejs.org, then double-click this file again.
pause
exit /b 1

:fail
echo.
echo The build stopped with an error. Copy everything above and send it to Claude.
pause
exit /b 1
