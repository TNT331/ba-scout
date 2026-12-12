// Updater: swap.ps1, the helper that swaps the program files in place after BA Scout has closed.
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

/**
 * The update helper as a PowerShell script (swap.ps1). It runs with no console and calls no console
 * programs (cmd's tasklist/find/ping each opened a visible window and find could hang), so nothing shows.
 * Steps: wait for the old app to close, move its files to _update\old, move the new ones in, start the
 * new version, wait up to 90 s for its "ok" file; otherwise put everything back and start the old one.
 */
export function swapScript(outNames: string[], inNames: string[]): string {
  checkIncoming(inNames)
  for (const n of outNames) if (!SAFE_NAME.test(n)) throw new Error(`bad name ${n}`)
  const list = (names: string[]): string => '@(' + names.map((n) => `'${n}'`).join(', ') + ')'
  const lines = [
    '# BA Scout update helper, written by BA Scout. Swaps the program files, never touches data.',
    "$ErrorActionPreference = 'Continue'",
    '$App = $env:BA_APP',
    '$From = $env:BA_FROM',
    '$To = $env:BA_TO',
    'if (-not $App -or -not $env:BA_PID) { exit 1 }',
    '$OldPid = [int]$env:BA_PID',
    "$U = Join-Path $App '_update'",
    "$L = Join-Path $U 'swap.log'",
    "$Exe = Join-Path $App 'BA Scout.exe'",
    `$Out = ${list(outNames)}`,
    `$In = ${list(inNames)}`,
    '',
    'function Log([string]$m) {',
    "  try { Add-Content -LiteralPath $L -Value ((Get-Date -Format 'yyyy-MM-dd HH:mm:ss') + ' ' + $m) } catch {}",
    '}',
    'function Alive([int]$id) { return [bool](Get-Process -Id $id -ErrorAction SilentlyContinue) }',
    '# Move one item, retried once a second (antivirus / OneDrive locks); true when it ended up at the target',
    'function MoveTry([string]$src, [string]$dst, [int]$tries) {',
    '  for ($t = 0; $t -lt $tries; $t++) {',
    '    if (-not (Test-Path -LiteralPath $src)) { return (Test-Path -LiteralPath $dst) }',
    '    if (-not (Test-Path -LiteralPath $dst)) {',
    '      try { Move-Item -LiteralPath $src -Destination $dst -Force -ErrorAction Stop } catch {}',
    '    }',
    '    if (-not (Test-Path -LiteralPath $src) -and (Test-Path -LiteralPath $dst)) { return $true }',
    '    Start-Sleep -Seconds 1',
    '  }',
    '  return $false',
    '}',
    'function Finish() {',
    "  Log 'helper done'",
    "  try { Set-Content -LiteralPath (Join-Path $U 'swap.done') -Value 'done' } catch {}",
    '  exit 0',
    '}',
    '# New items back out of the app folder into _update\\failed',
    'function TakeBack() {',
    '  foreach ($n in $In) {',
    '    $p = Join-Path $App $n',
    `    if ((Test-Path -LiteralPath $p) -and -not (MoveTry $p (Join-Path (Join-Path $U 'failed') $n) 30)) { Log "PROBLEM: could not take back $n" }`,
    '  }',
    '}',
    '# Old items from _update\\old back into the app folder',
    'function RestoreAll() {',
    '  foreach ($n in $Out) {',
    "    $p = Join-Path (Join-Path $U 'old') $n",
    `    if ((Test-Path -LiteralPath $p) -and -not (MoveTry $p (Join-Path $App $n) 60)) { Log "PROBLEM: could not put back $n (it is in _update\\old)" }`,
    '  }',
    '}',
    'function StartOld([string]$why) {',
    '  Log "starting the old version again ($why)"',
    '  try { Start-Process -FilePath $Exe -ArgumentList "--update-failed=$why", "--update-to=$To" -WorkingDirectory $App } catch { Log "PROBLEM: could not start the old version: $_" }',
    '}',
    '# The new version and its Electron helper processes',
    'function KillTree([int]$id) {',
    '  try { Get-CimInstance Win32_Process -Filter "ParentProcessId=$id" | ForEach-Object { KillTree ([int]$_.ProcessId) } } catch {}',
    '  Stop-Process -Id $id -Force -ErrorAction SilentlyContinue',
    '}',
    '',
    'Log "helper started: $From to $To, waiting for process $OldPid to close"',
    '$w = 0',
    'while (Alive $OldPid) {',
    '  $w++',
    "  if ($w -ge 60) { Log 'old version still running after 60 s: nothing changed'; Finish }",
    '  Start-Sleep -Seconds 1',
    '}',
    '# Electron helper processes close a moment after the main one',
    'Start-Sleep -Seconds 2',
    "foreach ($d in 'old', 'failed') { New-Item -ItemType Directory -Force -Path (Join-Path $U $d) | Out-Null }",
    '',
    "Log 'moving the old files to _update\\old'",
    'foreach ($n in $Out) {',
    '  $p = Join-Path $App $n',
    "  if ((Test-Path -LiteralPath $p) -and -not (MoveTry $p (Join-Path (Join-Path $U 'old') $n) 30)) {",
    '    Log "busy: $n"',
    "    Log 'some old files were busy: putting everything back'",
    "    RestoreAll; StartOld 'locked'; Finish",
    '  }',
    '}',
    "Log 'moving the new files in'",
    'foreach ($n in $In) {',
    "  $p = Join-Path (Join-Path $U 'new') $n",
    '  if ((Test-Path -LiteralPath $p) -and -not (MoveTry $p (Join-Path $App $n) 30)) {',
    '    Log "could not move in: $n"',
    "    Log 'some new files could not be moved in: putting everything back'",
    "    TakeBack; RestoreAll; StartOld 'move'; Finish",
    '  }',
    '}',
    '',
    "foreach ($f in 'ok', 'pid') { Remove-Item -LiteralPath (Join-Path $U $f) -Force -ErrorAction SilentlyContinue }",
    "Log 'starting the new version'",
    'try { Start-Process -FilePath $Exe -ArgumentList "--update-from=$From" -WorkingDirectory $App } catch { Log "could not start the new version: $_" }',
    '$NewPid = 0',
    '$w = 0',
    '$died = $false',
    "while (-not (Test-Path -LiteralPath (Join-Path $U 'ok'))) {",
    '  if ($w -ge 90) { break }',
    '  Start-Sleep -Seconds 1',
    '  $w++',
    "  $pf = Join-Path $U 'pid'",
    '  if (-not $NewPid -and (Test-Path -LiteralPath $pf)) { try { $NewPid = [int]((Get-Content -LiteralPath $pf -TotalCount 1).Trim()) } catch {} }',
    "  if ($NewPid -and -not (Alive $NewPid) -and -not (Test-Path -LiteralPath (Join-Path $U 'ok'))) { $died = $true; break }",
    '}',
    "if (Test-Path -LiteralPath (Join-Path $U 'ok')) { Log 'the new version started fine'; Finish }",
    "if ($died) { Log 'the new version closed before it started fine' } else {",
    "  Log 'the new version did not start fine within 90 s'",
    '  if ($NewPid) { KillTree $NewPid }',
    '}',
    'Start-Sleep -Seconds 2',
    "TakeBack; RestoreAll; StartOld 'start'; Finish",
    ''
  ]
  return lines.join('\r\n')
}
