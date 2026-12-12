// Updater: swap.cmd, the helper that swaps the program files in place after BA Scout has closed.
// Paths, the PID and versions come in as environment variables (BA_APP, BA_PID, BA_FROM, BA_TO), never in
// the script text, so folders with spaces, &, %, ! or Japanese characters are safe. The only names written
// into the text are top-level item names, checked against SAFE_NAME first.

/** Top-level names the script may move: plain ASCII, no cmd special characters */
export const SAFE_NAME = /^[A-Za-z0-9][A-Za-z0-9 ._-]{0,80}$/

/** Electron / BA Scout files of an installed version, besides whatever the new version brings */
const APP_ITEM = /^(BA Scout\.exe|.+\.(dll|pak|bin|dat)|LICENSE.*|version|locales|resources|swiftshader|vk_swiftshader_icd\.json)$/i

/** Never moved, whatever the zip says */
const KEEP = new Set(['data', '_update', 'ba scout.cmd'])

/**
 * Which items of the app folder move out to _update\old: those the new version replaces, plus known
 * Electron/app files. Anything else (a user's own file) stays where it is.
 */
export function itemsToMoveOut(current: string[], incoming: string[]): string[] {
  const inc = new Set(incoming.map((n) => n.toLowerCase()))
  return current.filter((n) => SAFE_NAME.test(n) && !KEEP.has(n.toLowerCase()) && (inc.has(n.toLowerCase()) || APP_ITEM.test(n)))
}

/** Throws if a name can't go into the script */
export function checkIncoming(incoming: string[]): void {
  if (!incoming.length) throw new Error('nothing to install')
  for (const n of incoming) {
    if (!SAFE_NAME.test(n)) throw new Error(`unexpected file name in the update: ${JSON.stringify(n)}`)
    if (KEEP.has(n.toLowerCase())) throw new Error(`the update must not contain ${n}`)
  }
  if (!incoming.some((n) => n.toLowerCase() === 'ba scout.exe')) throw new Error('BA Scout.exe missing')
}

/** Reasons the helper passes to the old version after undoing (see UpdateState.last.reason) */
export type SwapFailure = 'locked' | 'move' | 'start'

export function swapScript(outNames: string[], inNames: string[]): string {
  checkIncoming(inNames)
  for (const n of outNames) if (!SAFE_NAME.test(n)) throw new Error(`bad name ${n}`)
  const out = outNames.map((n) => `if not defined FAIL call :out "${n}"`)
  const into = inNames.map((n) => `if not defined FAIL call :in "${n}"`)
  const takeback = inNames.map((n) => `call :back "${n}"`)
  const restore = outNames.map((n) => `call :restore "${n}"`)
  const lines = [
    '@echo off',
    'setlocal EnableExtensions DisableDelayedExpansion',
    'rem BA Scout update helper, written by BA Scout. Swaps the program files, never touches data.',
    'if not defined BA_APP exit /b 1',
    'if not defined BA_PID exit /b 1',
    'set "U=%BA_APP%\\_update"',
    'set "L=%BA_APP%\\_update\\swap.log"',
    'set "FAIL="',
    'set "NPID="',
    // Out of _update, so the folder isn't held open
    'cd /d "%SystemRoot%"',
    'call :log helper started: %BA_FROM% to %BA_TO%, waiting for process %BA_PID% to close',
    'set /a W=0',
    ':waitold',
    '"%SystemRoot%\\System32\\tasklist.exe" /FI "PID eq %BA_PID%" /NH 2>nul | "%SystemRoot%\\System32\\find.exe" "%BA_PID%" >nul',
    'if errorlevel 1 goto closed',
    'set /a W+=1',
    'if %W% geq 60 goto stillrunning',
    'call :sleep',
    'goto waitold',
    ':stillrunning',
    'call :log old version still running after 60 s: nothing changed',
    'goto finish',
    ':closed',
    // Electron's helper processes
    'call :sleep',
    'call :sleep',
    'if not exist "%U%\\old" mkdir "%U%\\old"',
    'if not exist "%U%\\failed" mkdir "%U%\\failed"',
    'call :log moving the old files to _update\\old',
    ...out,
    'if defined FAIL goto undo_out',
    'call :log moving the new files in',
    ...into,
    'if defined FAIL goto undo_in',
    'if exist "%U%\\ok" del /f /q "%U%\\ok"',
    'if exist "%U%\\pid" del /f /q "%U%\\pid"',
    'call :log starting the new version',
    'pushd "%BA_APP%"',
    'start "" "%BA_APP%\\BA Scout.exe" --update-from=%BA_FROM%',
    'popd',
    'set /a W=0',
    ':waitok',
    'if exist "%U%\\ok" goto started',
    'call :sleep',
    'set /a W+=1',
    'if not defined NPID if exist "%U%\\pid" set /p NPID=<"%U%\\pid"',
    'if not defined NPID goto waitok_time',
    '"%SystemRoot%\\System32\\tasklist.exe" /FI "PID eq %NPID%" /NH 2>nul | "%SystemRoot%\\System32\\find.exe" "%NPID%" >nul',
    'if errorlevel 1 goto died',
    ':waitok_time',
    'if %W% geq 90 goto notstarted',
    'goto waitok',
    ':died',
    'if exist "%U%\\ok" goto started',
    'call :log the new version closed before it started fine',
    'goto rollback',
    ':notstarted',
    'call :log the new version did not start fine within 90 s',
    'if defined NPID "%SystemRoot%\\System32\\taskkill.exe" /PID %NPID% /T /F >nul 2>&1',
    ':rollback',
    'call :sleep',
    'call :sleep',
    'call :takeback',
    'call :restoreall',
    'call :startold start',
    'goto finish',
    ':undo_out',
    'call :log some old files were busy: putting everything back',
    'call :restoreall',
    'call :startold locked',
    'goto finish',
    ':undo_in',
    'call :log some new files could not be moved in: putting everything back',
    'call :takeback',
    'call :restoreall',
    'call :startold move',
    'goto finish',
    ':started',
    'call :log the new version started fine',
    ':finish',
    'call :log helper done',
    '>"%U%\\swap.done" echo done',
    'endlocal',
    'exit /b 0',
    '',
    ':startold',
    'call :log starting the old version again (%~1)',
    'pushd "%BA_APP%"',
    'start "" "%BA_APP%\\BA Scout.exe" --update-failed=%~1 --update-to=%BA_TO%',
    'popd',
    'exit /b 0',
    '',
    ':takeback',
    ...takeback,
    'exit /b 0',
    '',
    ':restoreall',
    ...restore,
    'exit /b 0',
    '',
    // One item out of the app folder into _update\old, retried for 30 s (antivirus / OneDrive locks)
    ':out',
    'if not exist "%BA_APP%\\%~1" exit /b 0',
    'set /a T=0',
    ':out_again',
    'move /y "%BA_APP%\\%~1" "%U%\\old\\%~1" >nul 2>&1',
    'if not exist "%BA_APP%\\%~1" if exist "%U%\\old\\%~1" exit /b 0',
    'set /a T+=1',
    'if %T% geq 30 goto out_fail',
    'call :sleep',
    'goto out_again',
    ':out_fail',
    'call :log busy: %~1',
    'set "FAIL=1"',
    'exit /b 1',
    '',
    ':in',
    'if not exist "%U%\\new\\%~1" exit /b 0',
    'set /a T=0',
    ':in_again',
    'move /y "%U%\\new\\%~1" "%BA_APP%\\%~1" >nul 2>&1',
    'if not exist "%U%\\new\\%~1" if exist "%BA_APP%\\%~1" exit /b 0',
    'set /a T+=1',
    'if %T% geq 30 goto in_fail',
    'call :sleep',
    'goto in_again',
    ':in_fail',
    'call :log could not move in: %~1',
    'set "FAIL=1"',
    'exit /b 1',
    '',
    // Undo: a new item back out to _update\failed (everything with a new name in the app folder came from new)
    ':back',
    'if not exist "%BA_APP%\\%~1" exit /b 0',
    'set /a T=0',
    ':back_again',
    'move /y "%BA_APP%\\%~1" "%U%\\failed\\%~1" >nul 2>&1',
    'if not exist "%BA_APP%\\%~1" exit /b 0',
    'set /a T+=1',
    'if %T% geq 30 goto back_fail',
    'call :sleep',
    'goto back_again',
    ':back_fail',
    'call :log PROBLEM: could not take back %~1',
    'exit /b 1',
    '',
    ':restore',
    'if not exist "%U%\\old\\%~1" exit /b 0',
    'set /a T=0',
    ':restore_again',
    'move /y "%U%\\old\\%~1" "%BA_APP%\\%~1" >nul 2>&1',
    'if not exist "%U%\\old\\%~1" exit /b 0',
    'set /a T+=1',
    'if %T% geq 60 goto restore_fail',
    'call :sleep',
    'goto restore_again',
    ':restore_fail',
    'call :log PROBLEM: could not put back %~1 (it is in _update\\old)',
    'exit /b 1',
    '',
    ':sleep',
    '"%SystemRoot%\\System32\\ping.exe" -n 2 127.0.0.1 >nul 2>&1',
    'exit /b 0',
    '',
    ':log',
    '>>"%L%" echo %date% %time% %*',
    'exit /b 0',
    ''
  ]
  return lines.join('\r\n')
}
