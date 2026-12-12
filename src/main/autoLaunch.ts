// "Open with Broken Arrow": BA Scout starts hidden with Windows, sits in the tray, and opens its window when the game starts
import { app, Menu, Tray, nativeImage } from 'electron'
import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { log } from './logger'

/** Started by Windows at sign-in: stay hidden until the game runs */
export const BACKGROUND_ARG = '--background'
/** While the game is closed */
const POLL_MS = 15_000
/** While the game is running */
const GAME_UP_POLL_MS = 30_000

export class AutoLaunch {
  private tray: Tray | null = null
  private timer: NodeJS.Timeout | null = null
  private gameUp = false
  private enabled = false

  constructor(
    private o: {
      icon: string
      lang: () => 'en' | 'ja'
      /** Broken Arrow just started */
      onGameStart: () => void
      showMain: () => void
      quit: () => void
    }
  ) {}

  isOn(): boolean {
    return this.enabled
  }

  /** Turn it on or off: login item, tray icon and the game check */
  apply(on: boolean): void {
    this.enabled = on
    this.setLoginItem(on)
    if (on) {
      this.makeTray()
      this.watch()
    } else {
      this.tray?.destroy()
      this.tray = null
      if (this.timer) clearInterval(this.timer)
      this.timer = null
    }
  }

  /** Re-label the tray menu (language changed) */
  refresh(): void {
    if (this.tray) this.tray.setContextMenu(this.menu())
  }

  dispose(): void {
    if (this.timer) clearInterval(this.timer)
    this.tray?.destroy()
    this.tray = null
  }

  private setLoginItem(on: boolean): void {
    if (process.platform !== 'win32') return
    // Only the portable/packaged exe can be registered; from source it would register electron.exe
    if (!app.isPackaged) {
      if (on) log('INFO', 'autolaunch', 'start-with-Windows only works in the portable app; the game check still runs')
      return
    }
    try {
      // Re-registered on every launch, so moving the portable folder keeps it working
      app.setLoginItemSettings({ openAtLogin: on, path: process.execPath, args: [BACKGROUND_ARG] })
      log('INFO', 'autolaunch', on ? `starts with Windows: ${process.execPath}` : 'removed from Windows startup')
    } catch (e) {
      log('WARN', 'autolaunch', 'could not change the Windows startup entry', { error: String(e) })
    }
  }

  private text(): { open: string; quit: string; tip: string } {
    return this.o.lang() === 'ja'
      ? { open: 'BA Scout を開く', quit: '終了', tip: 'BA Scout: Broken Arrow の起動を待機中' }
      : { open: 'Open BA Scout', quit: 'Quit BA Scout', tip: 'BA Scout: waiting for Broken Arrow' }
  }

  private menu(): Menu {
    const t = this.text()
    this.tray?.setToolTip(t.tip)
    return Menu.buildFromTemplate([
      { label: t.open, click: () => this.o.showMain() },
      { type: 'separator' },
      { label: t.quit, click: () => this.o.quit() }
    ])
  }

  private makeTray(): void {
    if (this.tray) return
    try {
      const img = existsSync(this.o.icon) ? nativeImage.createFromPath(this.o.icon).resize({ width: 16, height: 16 }) : nativeImage.createEmpty()
      this.tray = new Tray(img)
      this.tray.setContextMenu(this.menu())
      this.tray.on('click', () => this.o.showMain())
    } catch (e) {
      log('WARN', 'autolaunch', 'could not create the tray icon', { error: String(e) })
    }
  }

  /** Is BrokenArrow*.exe running? */
  private watch(): void {
    if (this.timer || process.platform !== 'win32') return
    let last = 0
    const check = (): void => {
      if (this.gameUp && Date.now() - last < GAME_UP_POLL_MS) return
      last = Date.now()
      execFile('tasklist', ['/FI', 'IMAGENAME eq BrokenArrow*', '/FO', 'CSV', '/NH'], { windowsHide: true, timeout: 4000 }, (err, out) => {
        if (err) return
        const up = /"BrokenArrow[^"]*\.exe"/i.test(String(out))
        if (up && !this.gameUp) {
          log('INFO', 'autolaunch', 'Broken Arrow started')
          this.o.onGameStart()
        }
        this.gameUp = up
      })
    }
    // A game already running at start-up doesn't count as "just started"
    execFile('tasklist', ['/FI', 'IMAGENAME eq BrokenArrow*', '/FO', 'CSV', '/NH'], { windowsHide: true, timeout: 4000 }, (_e, out) => {
      this.gameUp = /"BrokenArrow[^"]*\.exe"/i.test(String(out || ''))
    })
    this.timer = setInterval(check, POLL_MS)
  }
}
