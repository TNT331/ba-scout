// In-game overlay window
import { BrowserWindow, screen } from 'electron'
import { join } from 'node:path'
import type { OverlayState, Settings } from '@shared/ipc'
import type { Config } from './services/config'
import { log } from './logger'

const MARGIN = 10

/** A fresh random lobby for every simulate / preview press */
const newSeed = (): number => Math.floor(Math.random() * 2 ** 31)

/** An auto-shown overlay that pops after its hide time still stays up this long */
const MIN_AUTO_VISIBLE_MS = 30_000

export class OverlayController {
  private previewSeed = 1
  private win: BrowserWindow | null = null
  private visible = false
  private interactive = false
  private preview = false
  /** Broken Arrow in front (null: unknown, so the overlay behaves as before) */
  private inFront: boolean | null = null
  private size = { width: 900, height: 300 }
  /** Ignore 'moved' events until then (they come from our own moves) */
  private quietUntil = 0
  private hideTimer: NodeJS.Timeout | null = null
  private programmaticMove = false
  /** Size while an edge is being dragged (null = use the saved setting) */
  private liveScale: number | null = null
  /** True while the game shows a replay: the scouting overlay stays off (preview still works) */
  blocked: () => boolean = () => false

  constructor(
    private config: Config,
    private onState: (s: OverlayState) => void
  ) {}

  state(): OverlayState {
    return {
      enabled: !!this.config.get('overlayEnabled'),
      visible: this.visible,
      interactive: this.interactive,
      preview: this.preview,
      previewSeed: this.previewSeed
    }
  }

  webContents(): Electron.WebContents | null {
    return this.win && !this.win.isDestroyed() ? this.win.webContents : null
  }

  private ensure(): BrowserWindow {
    if (this.win && !this.win.isDestroyed()) return this.win
    const win = new BrowserWindow({
      width: this.size.width,
      height: this.size.height,
      show: false,
      frame: false,
      transparent: true,
      resizable: false,
      movable: true,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      hasShadow: false,
      focusable: false,
      alwaysOnTop: true,
      backgroundColor: '#00000000',
      title: 'BA Scout Overlay',
      webPreferences: {
        preload: join(__dirname, '../preload/index.js'),
        sandbox: false,
        contextIsolation: true
      }
    })
    // Overlay page crashed: log it and reload it
    win.webContents.on('render-process-gone', (_e, d) => {
      log('ERROR', 'ui', `overlay renderer gone: ${d.reason} (exit ${d.exitCode})`)
      if (d.reason !== 'clean-exit' && !win.isDestroyed()) setTimeout(() => !win.isDestroyed() && win.reload(), 500)
    })
    win.setAlwaysOnTop(true, 'screen-saver')
    win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })
    // Clicks pass through to the game
    win.setIgnoreMouseEvents(true)
    win.webContents.on('did-finish-load', () => this.applyLook())
    // Only a drag by the user (interactive mode) saves the position
    win.on('moved', () => {
      if (this.programmaticMove || !this.interactive || Date.now() < this.quietUntil) return
      const [x, y] = win.getPosition()
      this.config.set({ overlayPos: { x, y } })
    })
    if (process.env.ELECTRON_RENDERER_URL) {
      void win.loadURL(process.env.ELECTRON_RENDERER_URL + '/overlay.html')
    } else {
      void win.loadFile(join(__dirname, '../renderer/overlay.html'))
    }
    this.win = win
    return win
  }

  /** Scale + opacity from settings */
  applyLook(): void {
    const wc = this.webContents()
    if (!wc) return
    const s = this.config.all()
    wc.setZoomFactor(clamp(this.liveScale ?? (Number(s.overlayScale) || 1), 0.6, 1.8))
    // The opacity setting now only fades the background (the page reads it), so text stays crisp
    this.win?.setOpacity(1)
    this.resize(this.size.width, this.size.height)
  }

  /** The overlay page reports its content size (CSS px); the window follows */
  resize(cssW: number, cssH: number): void {
    this.size = { width: Math.max(200, cssW), height: Math.max(40, cssH) }
    const win = this.win
    if (!win || win.isDestroyed()) return
    const z = clamp(this.liveScale ?? (Number(this.config.get('overlayScale')) || 1), 0.6, 1.8)
    const w = Math.ceil(this.size.width * z)
    const h = Math.ceil(this.size.height * z)
    const p = this.place(w, h)
    // Already exactly there (same size, same spot): skip, each setBounds redraws a window over the game (F12)
    const b = win.getBounds()
    if (b.x === p.x && b.y === p.y && b.width === w && b.height === h) return
    // Size and position in one call: two calls could round a pixel off on scaled displays
    this.programmaticMove = true
    this.quietUntil = Date.now() + 250 // 'moved' can arrive after this returns
    win.setBounds({ x: p.x, y: p.y, width: w, height: h })
    this.programmaticMove = false
  }

  /** The screen Broken Arrow is on, when known (set from the focus helper) */
  gameDisplayId: string | null = null

  private display(): Electron.Display {
    const id = String(this.config.get('overlayDisplayId') || '') || this.gameDisplayId || ''
    return screen.getAllDisplays().find((d) => String(d.id) === id) || screen.getPrimaryDisplay()
  }

  /** The game moved screens: follow it unless a screen is chosen in Settings */
  gameScreenChanged(): void {
    if (!this.config.get('overlayDisplayId')) this.resize(this.size.width, this.size.height)
  }

  /** Where the overlay goes: the saved drag position, or the chosen corner */
  private place(w: number, h: number): { x: number; y: number } {
    const s: Settings = this.config.all()
    const b = this.display().bounds
    let x: number
    let y: number
    if (s.overlayPos) {
      // Keep a dragged overlay on screen even if resolution changed
      const area = screen.getDisplayNearestPoint({ x: s.overlayPos.x, y: s.overlayPos.y }).bounds
      x = clamp(s.overlayPos.x, area.x, area.x + area.width - Math.min(w, area.width))
      y = clamp(s.overlayPos.y, area.y, area.y + area.height - Math.min(h, area.height))
    } else {
      const c = s.overlayCorner
      x = c.endsWith('left') ? b.x + MARGIN : c.endsWith('right') ? b.x + b.width - w - MARGIN : b.x + Math.round((b.width - w) / 2)
      y = c.startsWith('bottom') ? b.y + b.height - h - MARGIN * 6 : b.y + MARGIN
    }
    return { x: Math.round(x), y: Math.round(y) }
  }

  /**
   * The overlay only shows while Broken Arrow is in front. It stays "on" (F7, auto-hide timer unchanged) but its window
   * is put away while another program is in front. Preview and move mode (F8) always show.
   */
  setGameInFront(v: boolean | null): void {
    this.inFront = v
    this.applyFront()
  }

  private applyFront(): void {
    const win = this.win
    if (!win || win.isDestroyed() || !this.visible) return
    const away = (this.inFront === false || this.blocked()) && !this.preview && !this.interactive
    if (away && win.isVisible()) win.hide()
    else if (!away && !win.isVisible()) {
      win.showInactive()
      win.setAlwaysOnTop(true, 'screen-saver')
    }
  }

  /** `autoHide`: hide `overlayAutoHideSec` after `since` (match loading; now if unknown), but stay up at least 30 s */
  show(opts: { autoHide?: boolean; since?: number | null } = {}): void {
    if (!this.config.get('overlayEnabled') && !this.preview) return
    if (this.blocked() && !this.preview) return
    const win = this.ensure()
    this.resize(this.size.width, this.size.height)
    this.visible = true
    if (this.inFront === false && !this.preview && !this.interactive) {
      // Shown, but the game is in the back: the window waits until it's in front
      if (win.isVisible()) win.hide()
    } else {
      win.showInactive() // never steal focus from the game
      win.setAlwaysOnTop(true, 'screen-saver')
    }
    this.clearHide()
    const sec = Number(this.config.get('overlayAutoHideSec')) || 0
    if (opts.autoHide && sec > 0) {
      const due = (opts.since ?? Date.now()) + sec * 1000
      this.hideTimer = setTimeout(() => this.hide(), Math.max(due - Date.now(), MIN_AUTO_VISIBLE_MS))
    }
    this.emit()
  }

  hide(): void {
    this.clearHide()
    if (this.interactive) this.setInteractive(false, false)
    this.preview = false
    if (this.win && !this.win.isDestroyed()) this.win.hide()
    this.visible = false
    this.emit()
  }

  toggle(force?: boolean): OverlayState {
    const want = force ?? !this.visible
    if (want) this.show()
    else this.hide()
    return this.state()
  }

  /** Clickable / draggable vs click-through */
  setInteractive(on?: boolean, emit = true): OverlayState {
    const want = on ?? !this.interactive
    if (want && this.blocked() && !this.preview) return this.state()
    if (want && !this.visible) this.show()
    const win = this.win
    this.interactive = want && !!win
    if (win && !win.isDestroyed()) {
      if (!this.interactive) {
        // Locking: if they dragged it (more than a nudge away from where it belongs), keep that spot
        const [x, y] = win.getPosition()
        const [w, h] = win.getSize()
        const p = this.place(w, h)
        if (Math.abs(x - p.x) > 12 || Math.abs(y - p.y) > 12) this.config.set({ overlayPos: { x, y } })
      }
      this.quietUntil = Date.now() + 200
      win.setIgnoreMouseEvents(!this.interactive)
      win.setFocusable(this.interactive)
      if (this.interactive) win.focus()
      // Put it back exactly where it belongs, now and once Windows has applied the style change
      this.resize(this.size.width, this.size.height)
      setTimeout(() => this.resize(this.size.width, this.size.height), 80)
    }
    if (this.interactive) this.clearHide()
    this.applyFront()
    if (emit) this.emit()
    return this.state()
  }

  /** Dragging an edge in interactive mode: resize now, the page saves the final size */
  scaleLive(scale: number): void {
    this.liveScale = clamp(scale, 0.6, 1.8)
    const wc = this.webContents()
    if (wc) wc.setZoomFactor(this.liveScale)
    this.resize(this.size.width, this.size.height)
  }

  /** Show a simulated full lobby the way a real match would look (click-through, not draggable) */
  simulate(): OverlayState {
    this.preview = true
    this.previewSeed = newSeed()
    if (this.interactive) this.setInteractive(false, false)
    this.show()
    return this.state()
  }

  /** Show with sample players so it can be positioned outside a match */
  startPreview(): OverlayState {
    this.preview = true
    this.previewSeed = newSeed()
    this.show()
    this.setInteractive(true)
    return this.state()
  }

  resetPosition(): void {
    this.config.set({ overlayPos: null })
    this.resize(this.size.width, this.size.height)
  }

  /** Settings changed: re-apply look/position, hide if disabled */
  refresh(): void {
    this.liveScale = null
    if (!this.config.get('overlayEnabled') && !this.preview) this.hide()
    this.applyLook()
  }

  private clearHide(): void {
    if (this.hideTimer) clearTimeout(this.hideTimer)
    this.hideTimer = null
  }

  private emit(): void {
    this.onState(this.state())
  }

  destroy(): void {
    this.clearHide()
    if (this.win && !this.win.isDestroyed()) this.win.destroy()
    this.win = null
  }
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v))
}
