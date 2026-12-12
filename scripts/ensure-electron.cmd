@echo off
rem Makes sure Electron's program files are in node_modules\electron.
rem Newer npm versions block install scripts, so Electron's own download step may never run.
rem This tries that step, and if it still isn't there, downloads the official build from GitHub
rem with the curl and PowerShell that come with Windows 10/11.
rem Run from the project folder. Exit code 0 = Electron is ready.

if exist "node_modules\electron\path.txt" if exist "node_modules\electron\dist\electron.exe" exit /b 0
if not exist "node_modules\electron\package.json" (
  echo Electron package is missing. Run npm install first.
  exit /b 1
)

echo Setting up Electron...
call node node_modules\electron\install.js >nul 2>nul
if exist "node_modules\electron\path.txt" if exist "node_modules\electron\dist\electron.exe" exit /b 0

set "EVER="
for /f "usebackq delims=" %%v in (`node -p "require('./node_modules/electron/package.json').version"`) do set "EVER=%%v"
if not defined EVER exit /b 1
set "EZIP=%TEMP%\ba-scout-electron-%EVER%.zip"

if exist "%EZIP%" goto unzip
echo Downloading Electron %EVER% from GitHub, about 110 MB. This takes a minute...
curl.exe -L --fail --progress-bar -o "%EZIP%" "https://github.com/electron/electron/releases/download/v%EVER%/electron-v%EVER%-win32-x64.zip"
if errorlevel 1 goto fail

:unzip
echo Unpacking Electron...
if exist "node_modules\electron\dist" rmdir /s /q "node_modules\electron\dist"
powershell -NoProfile -ExecutionPolicy Bypass -Command "Expand-Archive -LiteralPath $env:EZIP -DestinationPath 'node_modules\electron\dist' -Force"
if errorlevel 1 goto fail
if not exist "node_modules\electron\dist\electron.exe" goto fail
<nul set /p "=electron.exe" > "node_modules\electron\path.txt"
del "%EZIP%" >nul 2>nul
echo Electron is ready.
exit /b 0

:fail
if exist "%EZIP%" del "%EZIP%" >nul 2>nul
echo.
echo Couldn't download Electron automatically. Check your internet connection or antivirus, then try again.
echo Or put it in place by hand:
echo   1. Download https://github.com/electron/electron/releases/download/v%EVER%/electron-v%EVER%-win32-x64.zip
echo   2. Unzip it so electron.exe ends up in node_modules\electron\dist
echo   3. In node_modules\electron make path.txt containing only: electron.exe
exit /b 1
