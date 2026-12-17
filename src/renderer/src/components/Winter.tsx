// Winter / Christmas look for the main window (December to early January, can be turned off in Settings).
// Falling snow in the left menu (a canvas that never takes clicks), a string of lights, a hat on the logo.
import { useEffect, useRef } from 'react'
import { t } from '../lib/i18n'
import { useStore } from '../store'

/** Mid-December to early January, when the setting is on */
export function winterOn(setting: boolean | undefined, now = new Date()): boolean {
  if (setting === false) return false
  const m = now.getMonth()
  const d = now.getDate()
  return m === 11 || (m === 0 && d <= 10)
}

/**
 * Light falling snow over the whole window: soft flakes at three depths (far: small and slow, near: big, blurry
 * and quick), a slow wind that comes and goes. Pauses while the window is hidden; a few still flakes for reduced motion.
 */
export function Snow(): React.JSX.Element {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const cv = ref.current
    if (!cv) return
    const ctx = cv.getContext('2d')
    if (!ctx) return
    const still = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    // One soft flake drawn once, then stamped at every size (cheap and round, no hard edge)
    const sprite = document.createElement('canvas')
    sprite.width = sprite.height = 32
    const sc = sprite.getContext('2d')!
    const grad = sc.createRadialGradient(16, 16, 0, 16, 16, 16)
    grad.addColorStop(0, 'rgba(255,255,255,1)')
    grad.addColorStop(0.35, 'rgba(240,246,255,0.85)')
    grad.addColorStop(1, 'rgba(225,236,255,0)')
    sc.fillStyle = grad
    sc.fillRect(0, 0, 32, 32)

    let w = 0
    let h = 0
    const dpr = Math.min(2, window.devicePixelRatio || 1)
    const size = (): void => {
      w = cv.clientWidth
      h = cv.clientHeight
      cv.width = w * dpr
      cv.height = h * dpr
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    }
    size()
    // Follow the menu's own size (it can change after the first frame), not just the window's
    const ro = new ResizeObserver(size)
    ro.observe(cv)
    // As many flakes as fit the area (the left menu is narrow): about the same density anywhere
    const k = Math.max(0.25, Math.min(1, (w * h) / 1_200_000))
    // depth 0 far, 1 middle, 2 near
    const layers = [
      { n: Math.round((still ? 14 : 70) * k), r: [1.2, 2.4], v: [0.15, 0.35], a: [0.25, 0.45], drift: 0.35 },
      { n: Math.round((still ? 10 : 40) * k), r: [2.4, 4], v: [0.35, 0.7], a: [0.35, 0.6], drift: 0.7 },
      { n: Math.round((still ? 4 : 12) * k), r: [4, 7], v: [0.8, 1.4], a: [0.12, 0.25], drift: 1.2 }
    ]
    const rnd = (r: number[]): number => r[0] + Math.random() * (r[1] - r[0])
    const flakes = layers.flatMap((L) =>
      Array.from({ length: L.n }, () => ({ x: Math.random() * Math.max(w, 200), y: Math.random() * Math.max(h, 600), r: rnd(L.r), v: rnd(L.v), a: rnd(L.a), drift: L.drift, sway: Math.random() * 6.3, swaySpeed: 0.006 + Math.random() * 0.014 }))
    )
    let wind = 0
    let windAim = 0
    let raf = 0
    let last = performance.now()
    const draw = (now: number): void => {
      const dt = Math.min(50, now - last) / 16.7
      last = now
      // The wind changes its mind every few seconds and eases towards it
      if (Math.random() < 0.004 * dt) windAim = (Math.random() - 0.4) * 1.1
      wind += (windAim - wind) * 0.01 * dt
      ctx.clearRect(0, 0, w, h)
      for (const f of flakes) {
        if (!still) {
          f.sway += f.swaySpeed * dt
          f.y += f.v * dt
          f.x += (Math.sin(f.sway) * 0.4 + wind) * f.drift * dt
          if (f.y > h + 10) {
            f.y = -10
            f.x = Math.random() * w
          }
          if (f.x > w + 10) f.x = -10
          else if (f.x < -10) f.x = w + 10
        }
        ctx.globalAlpha = f.a
        ctx.drawImage(sprite, f.x - f.r, f.y - f.r, f.r * 2, f.r * 2)
      }
      ctx.globalAlpha = 1
      if (!still && !document.hidden) raf = requestAnimationFrame(draw)
    }
    const onVis = (): void => {
      cancelAnimationFrame(raf)
      if (!document.hidden) {
        last = performance.now()
        raf = requestAnimationFrame(draw)
      }
    }
    document.addEventListener('visibilitychange', onVis)
    raf = requestAnimationFrame(draw)
    return () => {
      cancelAnimationFrame(raf)
      ro.disconnect()
      document.removeEventListener('visibilitychange', onVis)
    }
  }, [])
  return <canvas ref={ref} className="snow" aria-hidden />
}

/** A string of twinkling lights for the top of the sidebar */
export function Lights(): React.JSX.Element {
  const colors = ['#ff4b4b', '#ffd24a', '#4fd17a', '#4aa8ff', '#ff7ad9']
  return (
    <div className="xmas-lights" aria-hidden>
      <svg viewBox="0 0 208 18" preserveAspectRatio="none" className="xmas-wire">
        <path d="M0 4 Q 13 12 26 4 T 52 4 T 78 4 T 104 4 T 130 4 T 156 4 T 182 4 T 208 4" fill="none" stroke="#2f3a30" strokeWidth="1.4" />
      </svg>
      {Array.from({ length: 8 }, (_, i) => (
        <i key={i} style={{ left: `${(i + 0.5) * 12.5}%`, ['--c' as string]: colors[i % colors.length], animationDelay: `${(i * 0.37) % 1.6}s` }} />
      ))}
    </div>
  )
}

/** A Santa hat to sit on the logo */
export function Hat(): React.JSX.Element {
  return (
    <svg className="xmas-hat" viewBox="0 0 40 30" aria-hidden>
      <path d="M6 22 C 9 10, 18 3, 30 6 C 34 7, 36 11, 35 15 C 31 12, 27 12, 26 15 C 25 18, 24 20, 24 22 Z" fill="#d7262e" />
      <path d="M8 13 C 14 7, 22 5, 30 6" fill="none" stroke="#ff5a5f" strokeWidth="1.2" opacity=".6" />
      <rect x="3" y="20" width="24" height="6" rx="3" fill="#f4f7fb" />
      <circle cx="35.5" cy="16" r="3.6" fill="#f4f7fb" />
    </svg>
  )
}

/** Greeting under the app name */
export function Greeting(): React.JSX.Element {
  return <small className="xmas-greet">{t('Happy holidays')} ❄</small>
}

/** Bottom of the menu, in season only: turn the holiday look on or off */
export function HolidaySwitch(): React.JSX.Element | null {
  const config = useStore((s) => s.config)
  if (!config || !winterOn(true)) return null
  const on = config.winterTheme !== false
  return (
    <label className="xmas-toggle" title={t('Snow, lights and a Santa hat, in December and early January.')}>
      <span>{t('Holiday theme')}</span>
      <input
        type="checkbox"
        checked={on}
        onChange={(e) => void window.BA.setConfig({ winterTheme: e.target.checked }).then((c) => useStore.getState().setConfig(c))}
      />
      <span className="xmas-switch" aria-hidden />
    </label>
  )
}
