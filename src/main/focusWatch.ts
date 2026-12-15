// Which program is in front (Windows): one hidden PowerShell asks Windows twice a second
// (GetForegroundWindow + GetWindowThreadProcessId + GetWindowRect) and prints the program's name and its window's
// place on the desktop, only when they change. The place says which screen the game is on.
// Used to show the overlays only while Broken Arrow is in front. Reads nothing from the game.
import { spawn, type ChildProcess } from 'node:child_process'
import { log } from './logger'

const SCRIPT = `
$ErrorActionPreference = 'SilentlyContinue'
Add-Type @'
using System;
using System.Runtime.InteropServices;
public static class BaFg {
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern int GetWindowThreadProcessId(IntPtr hWnd, out int pid);
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int L; public int T; public int R; public int B; }
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT r);
}
'@
$last = ''
while ($true) {
  $name = ''
  $h = [BaFg]::GetForegroundWindow()
  if ($h -ne [IntPtr]::Zero) {
    $fpid = 0
    [void][BaFg]::GetWindowThreadProcessId($h, [ref]$fpid)
    if ($fpid -gt 0) { $p = Get-Process -Id $fpid; if ($p) { $name = $p.ProcessName } }
    $r = New-Object BaFg+RECT
    if ([BaFg]::GetWindowRect($h, [ref]$r)) { $name = $name + '|' + $r.L + ',' + $r.T + ',' + $r.R + ',' + $r.B }
  }
  if ($name -ne $last) { [Console]::Out.WriteLine($name); [Console]::Out.Flush(); $last = $name }
  Start-Sleep -Milliseconds 500
}
`

/** true: Broken Arrow is in front; false: something else is; null: unknown (not Windows, or the helper isn't running) */
export type InFront = boolean | null

/** The game window's place on the desktop (physical pixels, as Windows gives it) */
export interface GameRect {
  x: number
  y: number
  width: number
  height: number
}

export class FocusWatch {
  private child: ChildProcess | null = null
  private state: InFront = null
  private tries = 0
  private stopped = false
  private listeners = new Set<(v: InFront) => void>()
  private rect: GameRect | null = null
  private rectListeners = new Set<(r: GameRect) => void>()

  constructor() {
    if (process.platform === 'win32') this.start()
  }

  gameInFront(): InFront {
    return this.state
  }

  onChange(fn: (v: InFront) => void): () => void {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }

  /** Where the game's window was last seen in front (null: not seen yet) */
  gameRect(): GameRect | null {
    return this.rect
  }

  onGameRect(fn: (r: GameRect) => void): () => void {
    this.rectListeners.add(fn)
    return () => this.rectListeners.delete(fn)
  }

  private setRect(r: GameRect): void {
    const o = this.rect
    if (o && o.x === r.x && o.y === r.y && o.width === r.width && o.height === r.height) return
    this.rect = r
    for (const fn of this.rectListeners) fn(r)
  }

  private set(v: InFront): void {
    if (v === this.state) return
    this.state = v
    for (const fn of this.listeners) fn(v)
  }

  private start(): void {
    if (this.stopped) return
    const encoded = Buffer.from(SCRIPT, 'utf16le').toString('base64')
    let child: ChildProcess
    try {
      child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded], { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] })
    } catch (e) {
      log('WARN', 'focus', 'could not start the focus helper', String((e as Error)?.message || e))
      return
    }
    this.child = child
    let buf = ''
    child.stdout?.setEncoding('utf8')
    child.stdout?.on('data', (d: string) => {
      buf += d
      let i: number
      while ((i = buf.indexOf('\n')) >= 0) {
        const [name, place] = buf.slice(0, i).trim().split('|')
        buf = buf.slice(i + 1)
        this.tries = 0
        const game = /^brokenarrow/i.test(name)
        const m = game && place ? /^(-?\d+),(-?\d+),(-?\d+),(-?\d+)$/.exec(place) : null
        if (m) {
          const [l, t, r, b] = m.slice(1).map(Number)
          if (r > l && b > t) this.setRect({ x: l, y: t, width: r - l, height: b - t })
        }
        this.set(game)
      }
    })
    child.on('exit', (code) => {
      this.child = null
      // Unknown again: overlays behave as before (shown) until the helper is back
      this.set(null)
      if (this.stopped) return
      this.tries++
      if (this.tries > 5) {
        log('WARN', 'focus', 'focus helper keeps stopping; overlays no longer hide when the game is in the background', { code })
        return
      }
      setTimeout(() => this.start(), 2000 * this.tries)
    })
  }

  stop(): void {
    this.stopped = true
    if (this.child && !this.child.killed) this.child.kill()
    this.child = null
  }
}
