// Replay scoreboard over the game (test): a bar at the top middle of the screen while you watch a replay.
// It finds where the replay is by reading the replay's clock (top left of the screen) once a second:
// a picture of the screen only, never the game's memory or network.
import { BrowserWindow, desktopCapturer, globalShortcut, screen } from 'electron'
import { join } from 'node:path'
import type { ReplayView } from '@shared/replay/model'
import { log } from './logger'
import { findMarker, readClock, readGlyphs, readSpeed, type SpeedRead } from './replayClock'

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
  // Just taller than the bar (drawn at 86%): the backdrop fades out above the game's capture-zone row
  const height = Math.round(width * 0.13)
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

/** Left panels (keys 1-5): below the game's clock and speed buttons, above its player card */
function panelBounds(d: Electron.Display): Electron.Rectangle {
  const W = d.bounds.width
  const H = d.bounds.height
  // Page sizes follow the window height (0.36 H), so keep that exact; the width is a cap
  // Wide, so long Lost / Kills lists run sideways instead of past the bottom (the window is click-through)
  return { x: Math.round(d.bounds.x + H * 0.012), y: Math.round(d.bounds.y + H * 0.105), width: Math.round(Math.min(H * 0.9, W * 0.45)), height: Math.round(H * 0.36) }
}

/** Number keys for the left panels: 1 hides, 2 Overview, 3 Units, 4 Lost, 5 Kills */
const PANEL_KEYS = ['1', '2', '3', '4', '5'] as const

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
  /** Left panels window */
  private side: BrowserWindow | null = null
  /** Left panel shown (0: hidden; Overview, 2, is the default) */
  private panel = 2
  /** Number keys taken while the replay is up with the game in front */
  private keysOn = false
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
  /**
   * Smoothed replay time: counts on at the measured speed and is only pulled back into the second the clock shows
   * ([t, t+1)) when it leaves it. Sending the bare whole-second reading made the time jump back and forth.
   */
  private est: { t: number; at: number } | null = null
  /** Hidden with F7 */
  private userHidden = false
  /** Broken Arrow in front (null: unknown, so shown) */
  private inFront: boolean | null = null
  /** The game said the replay ended: close once its clock has been gone from the screen this long */
  private endAfterGone = 0
  private clockSeenAt = 0
  private firstRead = false
  /** A far-off reading waiting for the next one to confirm it */
  private pendingJump: { t: number; at: number } | null = null
  /** Readings in a row where the digit shapes and the count-on picked different times */
  private disagree = 0
  /** Last time a reading far from the count-on was logged (keeps the log short) */
  private loggedJump = 0
  /** Fade-in timers per window */
  private fades = new Map<BrowserWindow, NodeJS.Timeout>()

  /** displayOf: the screen to use (the game's screen when known) */
  constructor(
    private displayOf: () => Electron.Display,
    /** Settings: replay overlay off → it starts hidden (the overlay hotkey still shows it) */
    private startShown: () => boolean = () => true
  ) {}

  /** The game moved to another screen (or its size changed): move the windows with it */
  relayout(): void {
    if (!this.view || !this.win || this.win.isDestroyed()) return
    const d = this.display()
    const sets: [BrowserWindow | null, Electron.Rectangle][] = [
      [this.win, barBounds(d)],
      [this.feed, feedBounds(d)],
      [this.side, panelBounds(d)]
    ]
    for (const [w, b] of sets) if (w && !w.isDestroyed()) w.setBounds(b)
    log('INFO', 'replay', `replay windows moved to screen ${d.id}`, d.bounds)
  }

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
    for (const win of [this.win, this.feed, this.side]) {
      if (!win || win.isDestroyed()) continue
      const want = show && (win !== this.side || this.panel !== 0)
      if (want && !win.isVisible()) this.fadeIn(win)
      else if (!want && win.isVisible()) {
        const f = this.fades.get(win)
        if (f) clearInterval(f)
        this.fades.delete(win)
        win.hide()
      }
    }
    // The number keys are taken only while the replay is up, shown, and the game is in front
    this.setKeys(!!this.win && !this.win.isDestroyed() && show && this.inFront === true)
  }

  /** Show a window fading in over about 0.25 s (instead of popping in with a flicker) */
  private fadeIn(win: BrowserWindow): void {
    const old = this.fades.get(win)
    if (old) clearInterval(old)
    win.setOpacity(0)
    win.showInactive()
    win.setAlwaysOnTop(true, 'screen-saver')
    const t0 = Date.now()
    const id = setInterval(() => {
      if (win.isDestroyed()) return clearInterval(id)
      const k = Math.min(1, (Date.now() - t0) / 250)
      win.setOpacity(k)
      if (k >= 1) {
        clearInterval(id)
        this.fades.delete(win)
      }
    }, 16)
    this.fades.set(win, id)
  }

  /** Number key pressed: 1 hides the left panel, 2-5 show one */
  private pressPanel(key: string): void {
    const p = key === '1' ? 0 : Number(key)
    if (p === this.panel) return
    this.panel = p
    log('INFO', 'replay', p ? `left panel ${p} shown (key ${key})` : 'left panel hidden (key 1)')
    if (this.side && !this.side.isDestroyed()) this.side.webContents.send('replayBar:panel', p)
    this.applyVisible()
  }

  private setKeys(on: boolean): void {
    if (on === this.keysOn) return
    this.keysOn = on
    const taken: string[] = []
    const failed: string[] = []
    for (const key of PANEL_KEYS) {
      if (!on) {
        if (globalShortcut.isRegistered(key)) globalShortcut.unregister(key)
        continue
      }
      // Another app (or a BA Scout hotkey set to this key) may have it: skip that key, keep the rest
      let ok = false
      try {
        ok = !globalShortcut.isRegistered(key) && globalShortcut.register(key, () => this.pressPanel(key))
      } catch {
        ok = false
      }
      ;(ok ? taken : failed).push(key)
    }
    if (on) log('INFO', 'replay', `panel keys on: ${taken.join(' ') || 'none'}${failed.length ? ` (not available: ${failed.join(' ')})` : ''}`)
    else log('INFO', 'replay', 'panel keys off')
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
    this.est = null
    this.pendingJump = null
    this.userHidden = !this.startShown()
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
    const pb = panelBounds(d)
    if (!this.side || this.side.isDestroyed()) {
      this.panel = 2
      this.side = this.makeWindow(pb, 'panels', 'BA Scout Replay Panels', 'left panels')
      this.side.webContents.on('did-finish-load', () => this.side?.webContents.send('replayBar:panel', this.panel))
    } else {
      this.side.setBounds(pb)
      this.side.webContents.send('replayBar:view', view)
    }
    this.applyVisible()
    if (!this.timer) this.timer = setInterval(() => void this.tick(), 1000)
    log('INFO', 'replay', `replay bar on for ${view.fid}`, { w, h })
  }

  stop(): void {
    if (this.win && !this.win.isDestroyed()) log('INFO', 'replay', 'replay bar off')
    if (this.timer) clearInterval(this.timer)
    this.timer = null
    this.setKeys(false)
    const wins = [this.win, this.feed, this.side]
    this.win = null
    this.feed = null
    this.side = null
    this.panel = 2
    this.view = null
    for (const w of wins) if (w && !w.isDestroyed()) w.destroy()
  }

  private display(): Electron.Display {
    return this.displayOf()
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
      // The picture is taken about when we ask for it: readings belong to this moment, not to when it arrives
      const now = Date.now()
      const sources = this.inFront === false ? [] : await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: size })
      const src = sources.find((s) => s.display_id === String(d.id)) || sources[0]
      const estAt = (when: number): number | null => (this.est ? Math.min(view.length, this.est.t + ((when - this.est.at) / 1000) * this.speed) : null)
      // Where it should be now, from the smoothed time
      const guess = estAt(now)
      let t: number | null = null
      let exact = false
      /** The speed button's badge and play / pause icon, when readable */
      let badge: SpeedRead | null = null
      /** The clock showed a later second than the last reading */
      let movedNow = false
      // Game in the back: its clock isn't on the screen, so don't look (counts on from the last reading)
      if (src && this.inFront !== false) {
        const img = src.thumbnail
        const bgra = img.toBitmap()
        const sz = img.getSize()
        const spot = findMarker(bgra, sz)
        if (spot) {
          // Unclear digits: the best-matching shapes win, unless the count-on picks another close match that carries
          // on smoothly from the last reading. If the shapes keep disagreeing with the count-on (3 readings in a row),
          // the count-on is wrong (after a pause or alt-tab): trust the shapes and start again from them.
          // (The progress bar's marker was tried as a hint and made it worse: its right end isn't found reliably.)
          const byBar = spot.share * view.length
          badge = readSpeed(bgra, sz, spot)
          const glyphs = readGlyphs(bgra, sz, spot)
          const bestShape = readClock(glyphs, null)
          const nearGuess = guess != null ? readClock(glyphs, guess) : bestShape
          let read = bestShape
          if (nearGuess != null && bestShape != null && nearGuess !== bestShape) {
            this.disagree++
            if (this.disagree < 3 && guess != null && Math.abs(nearGuess - guess) <= 3 + 2 * this.speed) read = nearGuess
            else if (Date.now() - this.loggedJump > 5000) {
              this.loggedJump = Date.now()
              log('INFO', 'replay', `clock shapes say ${bestShape} s, count-on ${Math.round(guess ?? -1)} s: going by the shapes`)
            }
          } else this.disagree = 0
          if (read != null && guess != null && Math.abs(read - guess) > 3 && Date.now() - this.loggedJump > 5000) {
            this.loggedJump = Date.now()
            log('INFO', 'replay', `clock read ${read} s, expected ${Math.round(guess)} s (speed ${this.speed}, bar ${Math.round(byBar)} s)`)
          }
          if (read != null && read <= view.length + 5) {
            t = read
            exact = true
          } else t = spot.share * view.length
        }
      }
      // A reading far from the smoothed time is believed only when the next reading carries on from it (a real skip);
      // a single odd reading (a misread digit over a busy background) is dropped, so the time doesn't jump around
      if (exact && t != null && guess != null && Math.abs(t - guess) > 3 + 2 * this.speed) {
        const p = this.pendingJump
        const carries = p != null && Math.abs(t - (p.t + ((now - p.at) / 1000) * Math.max(this.speed, this.lastSpeed))) <= 2 + this.lastSpeed
        if (!carries) {
          this.pendingJump = { t, at: now }
          if (Date.now() - this.loggedJump > 5000) {
            this.loggedJump = Date.now()
            log('INFO', 'replay', `clock read ${t} s but expected ${Math.round(guess)} s: waiting for the next reading to confirm`)
          }
          t = guess
          exact = false
        } else this.pendingJump = null
      } else if (exact) this.pendingJump = null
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
          movedNow = !!prev && t > prev.t
          if (prev && t === prev.t) {
            if (!this.stillSince) this.stillSince = prev.at
            const pauseAfter = Math.max(1800, 1700 / Math.max(this.speed || this.lastSpeed, 0.25) + 500)
            if (!badge && now - this.stillSince >= pauseAfter && this.speed !== 0) {
              if (this.speed > 0) this.lastSpeed = this.speed
              this.speed = 0
              this.ref = { t, at: now }
            }
          } else {
            // Moving again after a pause: carry on at the speed it had before, until measured
            if (this.speed === 0 && prev && t > prev.t) this.speed = this.lastSpeed || 1
            this.stillSince = 0
          }
          // Smoothed time: keep counting on while it agrees with the second shown; pull it back in only when it leaves
          // that second; a skip or jump starts it again from the reading
          const e = estAt(now)
          const far = e == null || Math.abs(e - t) > 3 + 2 * this.speed
          if (far) this.est = { t: t + 0.5, at: now }
          else if (e < t) this.est = { t: t + 0.05, at: now }
          else if (e >= t + 1) this.est = { t: t + 0.95, at: now }
          else this.est = { t: e, at: now }
          // Speed over 6+ seconds (the clock shows whole seconds, so short measures round to the wrong step);
          // a skip or a jump back starts a new measure
          const ref = this.ref
          const s = ref ? (t - ref.t) / Math.max(0.001, (now - ref.at) / 1000) : NaN
          const jumped = prev != null && Math.abs(t - (prev.t + ((now - prev.at) / 1000) * this.speed)) > 3 + 2 * this.speed
          if (!ref || jumped || s < -0.2 || s > 16) this.ref = { t, at: now }
          else if (!badge && now - ref.at >= 6000 && t !== ref.t) {
            const was = this.speed
            this.speed = Math.round(s * 4) / 4
            if (this.speed > 0) this.lastSpeed = this.speed
            if (this.speed !== was && was !== 0) log('INFO', 'replay', `replay speed ${was} -> ${this.speed}`)
            if (now - ref.at > 12000) this.ref = { t, at: now }
          }
          this.last = { t, at: now }
        }
        // The game's own speed button says how fast it plays and whether it's paused: go by it when readable
        if (badge) {
          // Paused: the icon says so and the clock didn't move, or the clock has stood still longer than a clock second
          // takes at this speed (the icon alone was not reliable enough in testing)
          const stillMs = this.stillSince ? now - this.stillSince : 0
          const stillLong = stillMs >= Math.max(1800, 1700 / badge.speed + 500)
          const paused = exact && (stillLong || (!badge.playing && !movedNow))
          if (exact && paused !== !badge.playing && Date.now() - this.loggedJump > 5000) {
            this.loggedJump = Date.now()
            log('INFO', 'replay', `play icon says ${badge.playing ? 'playing' : 'paused'}, clock ${movedNow ? 'moved' : `still ${Math.round(stillMs / 100) / 10} s`}: going by the clock`)
          }
          const want = (exact ? !paused : badge.playing) ? badge.speed : 0
          if (want !== this.speed) {
            log('INFO', 'replay', `speed button: ${badge.playing ? 'x' + badge.speed : 'paused'} (was ${this.speed})`)
            if (this.est) this.est = { t: Math.min(view.length, this.est.t + ((now - this.est.at) / 1000) * this.speed), at: now }
            this.speed = want
            this.lastSpeed = badge.speed
            this.ref = null
          }
        }
        if (!exact && !this.est) this.est = { t, at: now }
        clock = { t: estAt(Date.now()) ?? t, exact, speed: this.speed }
      } else if (guess != null) {
        // Clock hidden: count on from the smoothed time
        clock = { t: estAt(Date.now()) ?? guess, exact: false, speed: this.speed }
      } else {
        clock = { t: 0, exact: false, speed: 0 }
      }
      if (!win.isDestroyed()) win.webContents.send('replayBar:clock', clock)
      for (const w of [this.feed, this.side]) if (w && !w.isDestroyed()) w.webContents.send('replayBar:clock', clock)
    } catch (e) {
      log('WARN', 'replay', 'screen read failed: ' + (e as Error).message)
    } finally {
      this.busy = false
    }
  }
}

