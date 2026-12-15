// Replay scoreboard over the game (test): a bar at the top middle of the screen while you watch a replay.
// It finds where the replay is by reading the replay's clock (top left of the screen) once a second:
// a picture of the screen only, never the game's memory or network.
import { BrowserWindow, desktopCapturer, screen } from 'electron'
import { join } from 'node:path'
import type { ReplayView } from '@shared/replay/model'
import { log } from './logger'
import { findMarker, readClock, readGlyphs } from './replayClock'

/**
 * Where the bar goes. In a replay the game keeps the top left (clock and buttons, to about half the screen
 * height from the left edge) and the top right (icons, about a fifth of the height from the right edge);
 * the middle is free. Sizes follow the screen height, like the game's own.
 */
function barBounds(d: Electron.Display): Electron.Rectangle {
  const W = d.bounds.width
  const H = d.bounds.height
  // Free middle: from 0.52 H on the left to 0.52 H from the right (same both sides, so the bar stays centred)
  const width = Math.round(Math.max(H * 0.3, Math.min(H * 0.76, W - H * 1.04)))
  // Taller than the bar itself: the dark backdrop runs on below the bar, then fades out (page draws the bar at 90%)
  const height = Math.round(width * 0.16)
  return { x: Math.round(d.bounds.x + (W - width) / 2), y: d.bounds.y, width, height }
}

/** Kill feed: right edge, below the game's top-right buttons (about 0.12 of the height down) */
function feedBounds(d: Electron.Display): Electron.Rectangle {
  const W = d.bounds.width
  const H = d.bounds.height
  const width = Math.round(H * 0.5)
  const height = Math.round(H * 0.5)
  return { x: Math.round(d.bounds.x + W - width - H * 0.02), y: Math.round(d.bounds.y + H * 0.122), width, height }
}

export interface ReplayClock {
  /** Seconds on the replay clock */
  t: number
  /** true: read from the screen this second; false: counted on from the last reading */
  exact: boolean
  /** Speed seen between the last readings (1 = normal) */
  speed: number
}

export class ReplayBar {
  private win: BrowserWindow | null = null
  /** Kill feed window (right edge) */
  private feed: BrowserWindow | null = null
  private view: ReplayView | null = null
  private timer: NodeJS.Timeout | null = null
  private busy = false
  private last: { t: number; at: number } | null = null
  private speed = 1
  /** Last speed above 0 (to resume at after a pause) */
  private lastSpeed = 1
  /** Since when the clock has read the same (ms), 0 = moving */
  private stillSince = 0
  private ref: { t: number; at: number } | null = null
  /** Hidden with F7 */
  private userHidden = false
  /** Broken Arrow in front (null: unknown, so shown) */
  private inFront: boolean | null = null
  /** The game said the replay ended: close once its clock has been gone from the screen this long */
  private endAfterGone = 0
  private clockSeenAt = 0
  private firstRead = false

  constructor(private displayId: () => string | null) {}

  running(): string | null {
    return this.view && this.win && !this.win.isDestroyed() ? this.view.fid : null
  }

  /** F7 during a replay */
  toggleHidden(): void {
    this.userHidden = !this.userHidden
    log('INFO', 'replay', this.userHidden ? 'replay bar hidden (F7)' : 'replay bar shown (F7)')
    this.applyVisible()
  }

  /** Broken Arrow came to the front or went to the back */
  setGameInFront(v: boolean | null): void {
    this.inFront = v
    if (this.win && !this.win.isDestroyed()) log('INFO', 'replay', v === false ? 'replay bar hidden: game not in front' : 'replay bar back: game in front')
    this.applyVisible()
  }

  /** The game log says the replay ended: keep the bar until its clock is gone from the screen for 30 s */
  endWhenClockGone(): void {
    if (!this.win) return
    this.endAfterGone = 30_000
    if (!this.clockSeenAt) this.clockSeenAt = Date.now()
    log('INFO', 'replay', 'game log says the replay ended; closing the bar once its clock is gone from the screen')
  }

  private applyVisible(): void {
    const show = !this.userHidden && this.inFront !== false
    for (const win of [this.win, this.feed]) {
      if (!win || win.isDestroyed()) continue
      if (show && !win.isVisible()) {
        win.showInactive()
        win.setAlwaysOnTop(true, 'screen-saver')
      } else if (!show && win.isVisible()) win.hide()
    }
  }

  /** A click-through window over the game showing one overlay page */
  private makeWindow(b: Electron.Rectangle, query: string, title: string, label: string): BrowserWindow {
    const win = new BrowserWindow({
      ...b,
      show: false,
      frame: false,
      transparent: true,
      resizable: false,
      movable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      hasShadow: false,
      focusable: false,
      alwaysOnTop: true,
      backgroundColor: '#00000000',
      title,
      webPreferences: { preload: join(__dirname, '../preload/index.js'), sandbox: false, contextIsolation: true }
    })
    win.setAlwaysOnTop(true, 'screen-saver')
    win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })
    win.setIgnoreMouseEvents(true)
    win.webContents.on('did-finish-load', () => {
      if (this.view) win.webContents.send('replayBar:view', this.view)
    })
    if (process.env.ELECTRON_RENDERER_URL) void win.loadURL(process.env.ELECTRON_RENDERER_URL + '/overlay.html?' + query + '=1')
    else void win.loadFile(join(__dirname, '../renderer/overlay.html'), { query: { [query]: '1' } })
    win.once('ready-to-show', () => {
      log('INFO', 'replay', `${label} window ready`, { ...b, gameInFront: this.inFront })
      this.applyVisible()
    })
    win.webContents.on('render-process-gone', (_e, d) => log('WARN', 'replay', `${label} page crashed`, d))
    win.webContents.on('console-message', (_e, level, message) => {
      if (level >= 3) log('WARN', 'replay', `${label} page error`, message)
    })
    return win
  }

  start(view: ReplayView): void {
    this.view = view
    this.last = null
    this.ref = null
    this.speed = 1
    this.lastSpeed = 1
    this.stillSince = 0
    this.userHidden = false
    this.endAfterGone = 0
    this.clockSeenAt = 0
    this.firstRead = false
    const d = this.display()
    const bar = barBounds(d)
    const { width: w, height: h } = bar
    if (!this.win || this.win.isDestroyed()) {
      this.win = this.makeWindow(bar, 'replay', 'BA Scout Replay', 'replay bar')
      this.win.on('closed', () => this.stop())
    } else {
      this.win.setBounds(bar)
      this.win.webContents.send('replayBar:view', view)
    }
    const fb = feedBounds(d)
    if (!this.feed || this.feed.isDestroyed()) this.feed = this.makeWindow(fb, 'killfeed', 'BA Scout Kill Feed', 'kill feed')
    else {
      this.feed.setBounds(fb)
      this.feed.webContents.send('replayBar:view', view)
    }
    this.applyVisible()
    if (!this.timer) this.timer = setInterval(() => void this.tick(), 1000)
    log('INFO', 'replay', `replay bar on for ${view.fid}`, { w, h })
  }

  stop(): void {
    if (this.win && !this.win.isDestroyed()) log('INFO', 'replay', 'replay bar off')
    if (this.timer) clearInterval(this.timer)
    this.timer = null
    const win = this.win
    const feed = this.feed
    this.win = null
    this.feed = null
    this.view = null
    if (win && !win.isDestroyed()) win.destroy()
    if (feed && !feed.isDestroyed()) feed.destroy()
  }

  private display(): Electron.Display {
    const id = this.displayId()
    return screen.getAllDisplays().find((d) => String(d.id) === id) || screen.getPrimaryDisplay()
  }

  private async tick(): Promise<void> {
    const win = this.win
    const view = this.view
    if (!win || win.isDestroyed() || !view || this.busy) return
    this.busy = true
    try {
      const d = this.display()
      // Full size: the clock's digits are small
      const size = { width: Math.round(d.bounds.width * d.scaleFactor), height: Math.round(d.bounds.height * d.scaleFactor) }
      const sources = this.inFront === false ? [] : await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: size })
      const src = sources.find((s) => s.display_id === String(d.id)) || sources[0]
      const now = Date.now()
      // Where it should be now, from the last reading
      const guess = this.last ? Math.min(view.length, this.last.t + ((now - this.last.at) / 1000) * this.speed) : null
      let t: number | null = null
      let exact = false
      // Game in the back: its clock isn't on the screen, so don't look (counts on from the last reading)
      if (src && this.inFront !== false) {
        const img = src.thumbnail
        const bgra = img.toBitmap()
        const sz = img.getSize()
        const spot = findMarker(bgra, sz)
        if (spot) {
          const read = readClock(readGlyphs(bgra, sz, spot), guess ?? spot.share * view.length)
          if (read != null && read <= view.length + 5) {
            t = read
            exact = true
          } else t = spot.share * view.length
        }
      }
      if (t != null) {
        this.clockSeenAt = now
        if (!this.firstRead) {
          this.firstRead = true
          log('INFO', 'replay', `replay clock found on screen: ${Math.round(t)} s${exact ? '' : ' (from the progress bar)'}`)
        }
      }
      if (this.endAfterGone && this.inFront !== false && now - this.clockSeenAt > this.endAfterGone) {
        log('INFO', 'replay', 'replay clock gone from the screen: closing the replay bar')
        this.busy = false
        this.stop()
        return
      }
      let clock: ReplayClock
      if (t != null) {
        if (exact) {
          const prev = this.last
          // Paused: the clock reads the same for longer than one clock second takes at this speed -> stop counting
          // (about 2 s at 1x; slower speeds wait longer so x0.5 isn't mistaken for a pause)
          if (prev && t === prev.t) {
            if (!this.stillSince) this.stillSince = prev.at
            const pauseAfter = Math.max(1800, 1700 / Math.max(this.speed || this.lastSpeed, 0.25) + 500)
            if (now - this.stillSince >= pauseAfter && this.speed !== 0) {
              if (this.speed > 0) this.lastSpeed = this.speed
              this.speed = 0
              this.ref = { t, at: now }
            }
          } else {
            // Moving again after a pause: carry on at the speed it had before, until measured
            if (this.speed === 0 && prev && t > prev.t) this.speed = this.lastSpeed || 1
            this.stillSince = 0
          }
          // Speed over a few seconds (the clock shows whole seconds); a skip or a jump back starts a new measure
          const ref = this.ref
          const s = ref ? (t - ref.t) / Math.max(0.001, (now - ref.at) / 1000) : NaN
          const jumped = prev != null && Math.abs(t - (prev.t + ((now - prev.at) / 1000) * this.speed)) > 3 + 2 * this.speed
          if (!ref || jumped || s < -0.2 || s > 16) this.ref = { t, at: now }
          else if (now - ref.at >= 3000 && t !== ref.t) {
            this.speed = Math.round(s * 4) / 4
            if (this.speed > 0) this.lastSpeed = this.speed
            if (now - ref.at > 8000) this.ref = { t, at: now }
          }
          this.last = { t, at: now }
        }
        clock = { t: exact ? t : guess ?? t, exact, speed: this.speed }
      } else if (guess != null) {
        // Clock hidden: count on from the last reading
        clock = { t: guess, exact: false, speed: this.speed }
      } else {
        clock = { t: 0, exact: false, speed: 0 }
      }
      if (!win.isDestroyed()) win.webContents.send('replayBar:clock', clock)
      if (this.feed && !this.feed.isDestroyed()) this.feed.webContents.send('replayBar:clock', clock)
    } catch (e) {
      log('WARN', 'replay', 'screen read failed: ' + (e as Error).message)
    } finally {
      this.busy = false
    }
  }
}

