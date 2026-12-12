@echo off
rem Puts the built app (out\) together with Electron into a portable folder and zips it:
rem   portable\BA Scout <version>\BA Scout.exe   the app (run it from anywhere, no install)
rem   portable\BA Scout.cmd                      double-click to start the newest version
rem   portable\BA-Scout-Portable-<version>.zip   and the same zip in dist\, to move or share (and the
rem                                             release file). Inside: a plain "BA Scout\" folder (no
rem                                             version in the name, no data\) + its own BA Scout.cmd
rem Uses the Electron already in node_modules (the same one Quickstart.bat uses), so nothing extra is
rem downloaded. Run from the project folder after "npm run build:app". Exit code 0 = done.
setlocal
set "SRC=node_modules\electron\dist"

if not exist "%SRC%\electron.exe" (
  echo Electron isn't set up yet. Run scripts\ensure-electron.cmd first.
  exit /b 1
)
if not exist "out\main\index.js" (
  echo The app hasn't been built yet. Run "npm run build:app" first.
  exit /b 1
)

set "VER="
for /f "usebackq delims=" %%v in (`node -p "require('./package.json').version"`) do set "VER=%%v"
if "%VER%"=="" goto fail
set "NAME=BA Scout %VER%"
set "OUT=portable\%NAME%"
set "APP=%OUT%\resources\app"
if not exist portable mkdir portable

rem Settings, cache and logs: keep this version's data folder when rebuilding it; for a new version,
rem copy the data folder of the newest older portable copy (BA Scout x.y.z or the old "BA Scout")
if exist "portable\data-keep" rmdir /s /q "portable\data-keep"
if exist "%OUT%\data" move "%OUT%\data" "portable\data-keep" >nul
if exist "%OUT%" rmdir /s /q "%OUT%"
set "PREV="
if exist "portable\data-keep" goto havedata
for /f "usebackq delims=" %%d in (`powershell -NoProfile -ExecutionPolicy Bypass -Command "Get-ChildItem -LiteralPath portable -Directory | Where-Object { $_.Name -like 'BA Scout*' -and (Test-Path (Join-Path $_.FullName 'data')) } | Sort-Object LastWriteTime -Descending | Select-Object -First 1 -ExpandProperty FullName"`) do set "PREV=%%d"
:havedata
if defined PREV (
  echo Copying settings and cache from "%PREV%"...
  robocopy "%PREV%\data" "portable\data-keep" /E /NFL /NDL /NJH /NJS /NP >nul
  if errorlevel 8 goto fail
)

echo Copying Electron...
robocopy "%SRC%" "%OUT%" /E /NFL /NDL /NJH /NJS /NP >nul
if errorlevel 8 goto fail
ren "%OUT%\electron.exe" "BA Scout.exe"
if exist "%OUT%\resources\default_app.asar" del "%OUT%\resources\default_app.asar"

echo Copying BA Scout...
robocopy "out" "%APP%\out" /E /NFL /NDL /NJH /NJS /NP >nul
if errorlevel 8 goto fail
robocopy "build" "%APP%\build" icon.png icon.ico /NFL /NDL /NJH /NJS /NP >nul
if errorlevel 8 goto fail
robocopy "node_modules\node-sqlite3-wasm" "%APP%\node_modules\node-sqlite3-wasm" /E /NFL /NDL /NJH /NJS /NP >nul
if errorlevel 8 goto fail
rem A trimmed package.json: Electron only needs the name, version and entry point
node -e "const p=require('./package.json');require('fs').writeFileSync(process.argv[1],JSON.stringify({name:p.name,productName:'BA Scout',version:p.version,main:p.main},null,2))" "%APP%\package.json"
if errorlevel 1 goto fail

rem Our icon and name on the exe (instead of Electron's), so Explorer, the taskbar and Task Manager show BA Scout
if exist "build\icon.ico" (
  echo Setting the BA Scout icon on the exe...
  node scripts\set-exe-icon.js "%OUT%\BA Scout.exe" "build\icon.ico" "%VER%"
  if errorlevel 1 echo   Couldn't set the icon; the exe still works, it just shows Electron's icon.
)

if exist "portable\data-keep" move "portable\data-keep" "%OUT%\data" >nul

rem Launcher next to the version folder: a copy of the exe on its own can't run (it needs the files
rem around it), so this starts the real one inside the folder
> "portable\BA Scout.cmd" (
  echo @echo off
  echo rem Starts BA Scout %VER% from the folder next to this file.
  echo start "" "%%~dp0%NAME%\BA Scout.exe"
)

echo Zipping...
set "STAGE=portable\_zip"
if exist "%STAGE%" rmdir /s /q "%STAGE%"
rem From a clean copy, so a kept data folder (your settings) doesn't end up in the zip. The folder in
rem the zip is a plain "BA Scout" (no version): the updater unpacks it into the user's existing folder
robocopy "%OUT%" "%STAGE%\BA Scout" /E /XD data /NFL /NDL /NJH /NJS /NP >nul
if errorlevel 8 goto fail
> "%STAGE%\BA Scout.cmd" (
  echo @echo off
  echo rem Starts BA Scout from the folder next to this file.
  echo start "" "%%~dp0BA Scout\BA Scout.exe"
)
set "ZIPNAME=BA-Scout-Portable-%VER%.zip"
if exist "portable\%ZIPNAME%" del "portable\%ZIPNAME%"
powershell -NoProfile -ExecutionPolicy Bypass -Command "Compress-Archive -Path (Join-Path $env:STAGE '*') -DestinationPath (Join-Path 'portable' $env:ZIPNAME) -CompressionLevel Optimal"
if errorlevel 1 goto fail
rmdir /s /q "%STAGE%"
if not exist dist mkdir dist
copy /y "portable\%ZIPNAME%" "dist\%ZIPNAME%" >nul

echo Portable app ready: %OUT%\BA Scout.exe
echo Start it with: portable\BA Scout.cmd
echo Zip to share or move: portable\%ZIPNAME% (copy in dist\)
exit /b 0

:fail
echo Couldn't put the portable app together.
exit /b 1
