// Which program is in front (Windows): the overlay only shows while Broken Arrow is.
// One hidden PowerShell asks Windows twice a second (GetForegroundWindow) and prints the
// program's name only when it changes. Reads nothing from the game itself.
import { spawn, type ChildProcess } from 'node:child_process'
import { log } from './logger'

const SCRIPT = `
$ErrorActionPreference = 'SilentlyContinue'
Add-Type @'
using System;
using System.Runtime.InteropServices;
public static class BaFg {
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern int GetWindowThreadProcessId(IntPtr h, out int pid);
}
'@
$last = ''
while ($true) {
  $p = 0
  [void][BaFg]::GetWindowThreadProcessId([BaFg]::GetForegroundWindow(), [ref]$p)
  $n = ''
  if ($p -ne 0) { $n = (Get-Process -Id $p).ProcessName }
  if ($n -ne $last) { [Console]::Out.WriteLine('FG ' + $n); [Console]::Out.Flush(); $last = $n }
  Start-Sleep -Milliseconds 500
}
`

/** Broken Arrow's process (the same name the auto-launch check looks for) */
const GAME = /^BrokenArrow/i

export class ForegroundWatch {
  private child: ChildProcess | null = null
  private stopped = false
  private restarts = 0
  /** Until Windows answers (or if it never can), act as if the game is in front: never hide by mistake */
  private front = true
  private name = ''

  constructor(private onChange: (gameInFront: boolean, name: string) => void) {}

  start(): void {
    if (process.platform !== 'win32' || this.child) return
    this.stopped = false
    try {
      const ps = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', '-'], {
        windowsHide: true,
        stdio: ['pipe', 'pipe', 'ignore']
      })
      this.child = ps
      ps.stdin?.end(SCRIPT)
      let buf = ''
      ps.stdout?.setEncoding('utf8')
      ps.stdout?.on('data', (chunk: string) => {
        buf += chunk
        let i: number
        while ((i = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, i).trim()
          buf = buf.slice(i + 1)
          if (!line.startsWith('FG')) continue
          this.name = line.slice(2).trim()
          // An empty answer is Windows between two windows: keep the last state
          if (!this.name) continue
          const front = GAME.test(this.name)
          if (front !== this.front) {
            this.front = front
            this.onChange(front, this.name)
          }
        }
      })
      ps.on('exit', (code) => {
        this.child = null
        if (this.stopped) return
        // Fail open: show as before if the helper is gone
        if (!this.front) {
          this.front = true
          this.onChange(true, '')
        }
        if (this.restarts++ < 3) {
          log('WARN', 'overlay', `focus check stopped (code ${code}); starting it again`)
          setTimeout(() => this.start(), 5000)
        } else log('WARN', 'overlay', 'focus check keeps stopping; the overlay no longer hides when the game is not in front')
      })
      ps.on('error', (e) => log('WARN', 'overlay', 'focus check could not start: ' + e.message))
    } catch (e) {
      log('WARN', 'overlay', 'focus check could not start: ' + (e as Error).message)
    }
  }

  stop(): void {
    this.stopped = true
    this.child?.kill()
    this.child = null
  }

  gameInFront(): boolean {
    return this.front
  }
}
