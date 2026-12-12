@echo off
rem Update server: double-click to update the BA Scout cheater-list server on Cloudflare.
rem Shows every command first, waits for a key, runs them in order, stops at the first error.
setlocal
cd /d "%~dp0"
title BA Scout - Update server
set "WRANGLER_SEND_METRICS=false"
set "DB=ba-scout-global"
set "SITE=https://ba-scout-global.bascout.workers.dev"
set "TMPF=%TEMP%\ba-scout-server-%RANDOM%%RANDOM%.txt"
set "BAK="
set "STEP=0"

if not exist "wrangler.toml" goto wrongfolder
if not exist "schema.sql" goto wrongfolder

echo.
echo  BA Scout - Update server
echo  ------------------------
echo  These commands will run, in this order:
echo.
echo   1  node --version
echo        checks Node.js is installed
echo   2  npm install
echo        gets or updates the Cloudflare tool, wrangler
echo   3  npx wrangler whoami
echo        checks you are signed in to Cloudflare
echo        if not: npx wrangler login - your browser opens, click Allow
echo   4  npx wrangler d1 export %DB% --remote --output=backups\backup-DATE.sql
echo        backup of the database; the newest 10 are kept
echo   5  npx wrangler d1 execute %DB% --remote --file=schema.sql
echo        adds missing tables and applies safe fixes; if asked, type y
echo   6  npx wrangler deploy
echo        puts the new server code live
echo   7  npx wrangler secret list
echo        checks the admin key is set; shows only its name, never the key
echo        if missing: npx wrangler secret put ADMIN_KEY - you type a new key
echo   8  curl.exe %SITE%/v1/global
echo        checks the server answers
echo.
echo  Nothing else runs. Your admin key is never saved in a file.
echo.
echo  Press any key to start. To cancel, close this window.
pause >nul

set "STEP=1 of 8: Node.js"
call :head
where node >nul 2>nul
if errorlevel 1 goto nonode
node --version
set "NODEMAJOR=0"
for /f "tokens=1 delims=v." %%a in ('node --version') do set "NODEMAJOR=%%a"
if %NODEMAJOR% LSS 18 goto oldnode

set "STEP=2 of 8: npm install"
call :head
call npm install --no-audit --no-fund
if errorlevel 1 goto fail

set "STEP=3 of 8: Cloudflare sign-in"
call :head
call npx wrangler whoami > "%TMPF%" 2>&1
set "RC=%errorlevel%"
type "%TMPF%"
findstr /i /c:"not authenticated" "%TMPF%" >nul
if not errorlevel 1 goto login
if not "%RC%"=="0" goto fail
goto backup
:login
echo.
echo You are not signed in. Your browser opens now: sign in to Cloudflare and click Allow,
echo then come back to this window.
call npx wrangler login
if errorlevel 1 goto fail

:backup
set "STEP=4 of 8: database backup"
call :head
set "STAMP="
for /f "usebackq delims=" %%d in (`powershell -NoProfile -Command "Get-Date -Format yyyy-MM-dd_HHmm"`) do set "STAMP=%%d"
if not defined STAMP goto fail
if not exist "backups" mkdir "backups"
set "BAK=backups\backup-%STAMP%.sql"
call npx wrangler d1 export %DB% --remote --output="%BAK%"
if errorlevel 1 goto fail
if not exist "%BAK%" goto fail
echo Backup saved: server\%BAK%
set "BAK="
powershell -NoProfile -Command "Get-ChildItem -LiteralPath 'backups' -Filter 'backup-*.sql' | Sort-Object Name -Descending | Select-Object -Skip 10 | Remove-Item -Force"

set "STEP=5 of 8: database tables"
call :head
call npx wrangler d1 execute %DB% --remote --file=schema.sql
if errorlevel 1 goto fail

set "STEP=6 of 8: deploy"
call :head
call npx wrangler deploy
if errorlevel 1 goto fail

set "STEP=7 of 8: admin key"
call :head
call npx wrangler secret list > "%TMPF%" 2>&1
if errorlevel 1 goto failtmp
findstr /c:"ADMIN_KEY" "%TMPF%" >nul
if errorlevel 1 goto newkey
echo The admin key is set. It was not changed.
goto check
:newkey
echo No admin key is set yet. Type a new one: 24 or more characters.
echo Save it in your password manager first. Typing is hidden.
call npx wrangler secret put ADMIN_KEY
if errorlevel 1 goto fail

:check
set "STEP=8 of 8: server check"
call :head
curl.exe -s -f -o nul --max-time 20 "%SITE%/v1/global"
if errorlevel 1 goto slow
echo The server answers.
goto done
:slow
echo The update went through, but the server did not answer yet.
echo Wait a minute, then open %SITE%/admin in your browser.

:done
call :cleanup
echo.
echo ==== Done. The server is up to date. ====
echo Admin page: %SITE%/admin
echo.
pause
exit /b 0

:failtmp
if exist "%TMPF%" type "%TMPF%"
:fail
if defined BAK if exist "%BAK%" del "%BAK%" >nul 2>nul
call :cleanup
echo.
echo ==== Stopped at step %STEP%. ====
echo Nothing after this step was run. Steps before it are finished and safe to run again.
echo Copy the text above and send it to Claude.
echo.
pause
exit /b 1

:nonode
call :cleanup
echo Node.js is not installed. Your browser opens the download page now.
echo Install the LTS version, then double-click this file again.
start "" "https://nodejs.org/en/download"
pause
exit /b 1

:oldnode
call :cleanup
echo Node.js %NODEMAJOR% is too old: BA Scout needs 18 or newer. Your browser opens the download page now.
echo Install the LTS version, then double-click this file again.
start "" "https://nodejs.org/en/download"
pause
exit /b 1

:wrongfolder
echo This file must stay in the BA Scout "server" folder, next to wrangler.toml and schema.sql.
pause
exit /b 1

:head
echo.
echo ==== Step %STEP% ====
exit /b 0

:cleanup
if exist "%TMPF%" del "%TMPF%" >nul 2>nul
exit /b 0
