// The replay map: the battle from above, in a small window on the Replays page or full screen next to the scoreboard.
// Our own WebGL map (terrain, buildings, trees, zones, units, shots), drawn from the game's map files and the replay recording.
// Idea credit: BA-Briefing by JohnJinHM (a browser replay viewer for Broken Arrow).
import { useEffect, useMemo, useRef, useState } from 'react'
import type { ReplayView } from '@shared/replay/model'
import { replayStart } from '@shared/replay/model'
import type { ReplayScene } from '@shared/replay/scene'
import { loadMap, mapSlug, type MapData } from '../replaymap/mapData'
import { MapRenderer, type Camera } from '../replaymap/renderer'
import { FrameBuilder, type PileAt, type UnitAt } from '../replaymap/frame'
import { buildAtlas } from '../replaymap/icons'
import { t } from '../lib/i18n'
import { iconRatio, unitIconOf } from '@shared/replay/unitIcons'

interface KillSide { player: string; unit: string; color: string; icon: string | null; cost: number }

/** One side of a kill: player name, unit icon (or name) in the player's colour, the unit's points */
function KillUnit({ s, name }: { s: KillSide; name: 'left' | 'right' }): React.JSX.Element {
  const label = <b style={{ color: s.color }}>{s.player}</b>
  return (
    <>
      {name === 'left' && label}
      <span className="rmap-ku" title={s.unit}>
        {s.icon ? (
          <i style={{ width: 18 * Math.min(3, iconRatio(s.icon)), background: s.color, WebkitMaskImage: `url(unit-icons/${s.icon}.png)`, maskImage: `url(unit-icons/${s.icon}.png)` }} />
        ) : (
          <em style={{ color: s.color }}>{s.unit}</em>
        )}
        <small>{s.cost}</small>
      </span>
      {name === 'right' && label}
    </>
  )
}

const SPEEDS = [1, 2, 4, 8, 16]
const clock = (s: number): string => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`

export function ReplayMap({ fid, r, time, onTime, full, onFull }: { fid: string; r: ReplayView; time: number; onTime: (t: number) => void; full: boolean; onFull: (on: boolean) => void }): React.JSX.Element | null {
  const canvas = useRef<HTMLCanvasElement>(null)
  const labels = useRef<HTMLDivElement>(null)
  const [map, setMap] = useState<MapData | null>(null)
  const [scene, setScene] = useState<ReplayScene | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [mode, setMode] = useState<'2d' | '3d'>('3d')
  const modeRef = useRef(mode)
  modeRef.current = mode
  const [trees, setTrees] = useState(true)
  const [fx, setFx] = useState(true)
  const [playing, setPlaying] = useState(false)
  const [speed, setSpeed] = useState(4)
  const rend = useRef<MapRenderer | null>(null)
  const cam = useRef<Camera>({ tx: 4500, tz: 4500, dist: 6000, yaw: 0, pitch: 1.1 })
  // The map's own clock: playback moves it every frame; the page (graph, tables) hears about it 5 times a second
  const timeRef = useRef(time)
  const sentRef = useRef(time)
  useEffect(() => {
    if (Math.abs(time - sentRef.current) > 1e-6) { timeRef.current = time; sentRef.current = time }
  }, [time])
  const dirty = useRef(true)
  const shown = useRef<UnitAt[]>([])
  const shownPiles = useRef<PileAt[]>([])
  const [tip, setTip] = useState<{ x: number; y: number; text: string; sub: string } | null>(null)
  const names = useMemo(() => {
    const pl = new Map(r.players.map((p) => [p.id, p.name]))
    return new Map(r.units.map((u) => [u.net, { name: u.name, player: pl.get(u.owner) || '' }]))
  }, [r])

  // Map files and the recording
  useEffect(() => {
    let live = true
    setErr(null)
    void (async () => {
      const slug = await mapSlug(r.scene)
      if (!slug) return live && setErr(t('No map for this battlefield yet'))
      const [m, s] = await Promise.all([loadMap(slug), window.BA.replayScene(fid)])
      if (!live) return
      if ('error' in s) return setErr(s.error)
      setMap(m)
      setScene(s)
    })().catch((e) => live && setErr(String((e as Error).message || e)))
    return () => {
      live = false
    }
  }, [fid, r.scene])

  const frames = useMemo(() => (map && scene ? new FrameBuilder(r, scene, map) : null), [map, scene, r])

  // Kill feed (like the replay overlay's): killer [unit icon] ⌖ [unit icon] victim, each unit with its points;
  // the last 5 kills of the past 12 s, newest on top, in the players' colours
  const feed = useMemo(() => {
    if (!frames) return []
    const byNet = new Map(r.units.map((u) => [u.net, u]))
    const pname = new Map(r.players.map((p) => [p.id, p.name]))
    const side = (net: number | null): KillSide | null => {
      const u = net != null ? byNet.get(net) : undefined
      if (!u) return null
      return { player: pname.get(u.owner) || '?', unit: u.name, color: frames.playerColor.get(u.owner) || '#9aa3ad', icon: unitIconOf(u.unitId, u.options, u.cost), cost: u.cost }
    }
    return r.deaths
      .map((d, i) => ({ ...d, i }))
      .filter((d) => d.t <= time && time - d.t < 12)
      .slice(-5)
      .reverse()
      .map((d) => ({ i: d.i, killer: side(d.killer), victim: side(d.victim), fade: time - d.t > 9 ? Math.max(0, (12 - (time - d.t)) / 3) : 1 }))
      .filter((k) => k.victim)
  }, [frames, r, time])


  // Renderer on the canvas; frame the zones
  useEffect(() => {
    if (!map || !canvas.current) return
    let rd: MapRenderer
    try {
      rd = new MapRenderer(canvas.current)
      rd.setMap(map)
    } catch (e) {
      setErr((e as Error).message)
      return
    }
    rend.current = rd
    // For screenshots and tests: the camera can be set from outside (canvas.__camera)
    ;(canvas.current as unknown as { __camera: unknown }).__camera = { get: () => cam.current, set: (c: Partial<Camera>) => { Object.assign(cam.current as Camera, c); dirty.current = true } }
    const zs = map.meta.zones
    const xs = zs.map((z) => z.x), zz = zs.map((z) => z.z)
    const cx = zs.length ? (Math.min(...xs) + Math.max(...xs)) / 2 : map.meta.size[0] / 2
    const cz = zs.length ? (Math.min(...zz) + Math.max(...zz)) / 2 : map.meta.size[1] / 2
    const span = zs.length ? Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...zz) - Math.min(...zz)) + 1200 : map.meta.size[0]
    cam.current = { tx: cx, tz: cz, dist: span * 1.25, yaw: 0, pitch: 1.1 }
    dirty.current = true
    return () => {
      rd.dispose()
      rend.current = null
    }
  }, [map])

  // Unit icons: one texture for all the icons in this replay
  useEffect(() => {
    if (!frames || !map) return
    let live = true
    void buildAtlas(frames.iconFiles()).then((a) => {
      if (!live || !rend.current) return
      rend.current.setIcons(a.canvas, a.cols)
      frames.iconCell = a.cell
      dirty.current = true
    })
    return () => {
      live = false
    }
  }, [frames, map])

  useEffect(() => {
    const c = cam.current
    if (mode === '2d') { c.pitch = Math.PI / 2 - 0.001; c.yaw = 0 }
    else if (c.pitch > 1.4) c.pitch = 1.1
    dirty.current = true
  }, [mode])
  useEffect(() => {
    if (rend.current) rend.current.showTrees = trees
    dirty.current = true
  }, [trees, map])
  useEffect(() => {
    dirty.current = true
  }, [time, fx, full])

  // Draw loop: only when something changed
  useEffect(() => {
    let raf = 0
    const tick = (): void => {
      raf = requestAnimationFrame(tick)
      const rd = rend.current
      if (!rd || !frames || !map || !dirty.current) return
      dirty.current = false
      const tm = timeRef.current
      // Icons when zoomed in enough to tell them apart; dots for the overview
      const iconSize = cam.current.dist < 5000 ? Math.round(Math.max(26, Math.min(40, 120000 / cam.current.dist))) : 0
      const models = modeRef.current === '3d'
      const f = frames.build(tm, { effects: fx, iconSize, models })
      const zoneNow = frames.zones(tm)
      rd.setGarrison(f.held)
      rd.draw(cam.current, zoneNow, f.marks, f.lines, f.models, f.trails, 36, f.decals, (performance.now() / 1000) * Math.PI * 2 * 1.3)
      shown.current = f.units
      shownPiles.current = f.piles
      // Zone names
      const box = labels.current
      if (box) {
        const zs = map.meta.zones
        while (box.children.length < zs.length) box.appendChild(document.createElement('span'))
        zs.forEach((z, i) => {
          const el = box.children[i] as HTMLSpanElement
          const p = rd.toScreen(z.x, map.heightAt(z.x, z.z) + 5, z.z)
          if (!p) { el.style.display = 'none'; return }
          el.style.display = ''
          el.textContent = z.name
          const zc = zoneNow[i]
          el.style.color = zc ? `rgb(${Math.round(zc.r * 255)},${Math.round(zc.g * 255)},${Math.round(zc.b * 255)})` : ''
          el.style.transform = `translate(${Math.round(p[0])}px, ${Math.round(p[1])}px) translate(-50%, -50%)`
        })
      }
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [frames, map, fx])

  // Playback: moves the shared replay time (graph, scoreboard and tables follow)
  useEffect(() => {
    if (!playing) return
    // Play from the end (or before the start) starts over at the start
    if (timeRef.current >= r.length - 0.5 || timeRef.current < replayStart(r)) timeRef.current = replayStart(r)
    let last = performance.now(), told = 0
    let raf = 0
    const step = (now: number): void => {
      const dt = (now - last) / 1000
      last = now
      const next = Math.min(r.length, timeRef.current + dt * speed)
      timeRef.current = next
      dirty.current = true
      if (now - told > 200 || next >= r.length) { told = now; sentRef.current = next; onTime(next) }
      if (next >= r.length) setPlaying(false)
      else raf = requestAnimationFrame(step)
    }
    raf = requestAnimationFrame(step)
    return () => {
      cancelAnimationFrame(raf)
      // Paused: the page gets the exact time it stopped at
      if (sentRef.current !== timeRef.current) { sentRef.current = timeRef.current; onTime(timeRef.current) }
    }
  }, [playing, speed, r.length, onTime])

  // Esc leaves full screen; Space plays / pauses there
  useEffect(() => {
    if (!full) return
    const key = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') { e.stopPropagation(); onFull(false) }
      else if (e.key === ' ' && !(e.target instanceof HTMLInputElement)) { e.preventDefault(); setPlaying((p) => !p) }
    }
    window.addEventListener('keydown', key, true)
    return () => window.removeEventListener('keydown', key, true)
  }, [full, onFull])

  // Mouse: left drag pans, right drag (or Shift + left) turns and tilts in 3D, wheel zooms to the pointer
  const drag = useRef<{ x: number; y: number; turn: boolean } | null>(null)
  const down = (e: React.PointerEvent): void => {
    e.currentTarget.setPointerCapture(e.pointerId)
    drag.current = { x: e.clientX, y: e.clientY, turn: e.button === 2 || e.shiftKey }
  }
  const move = (e: React.PointerEvent): void => {
    const d = drag.current
    if (!d) {
      // Hover: name of the unit under the pointer
      const rd = rend.current
      const el = canvas.current
      if (!rd || !el) return
      const rect = el.getBoundingClientRect()
      const mx = e.clientX - rect.left, my = e.clientY - rect.top
      let best: UnitAt | null = null, bd = 16
      for (const u of shown.current) {
        const p = rd.toScreen(u.x, u.y, u.z)
        if (!p) continue
        const dd = Math.hypot(p[0] - mx, p[1] - my)
        if (dd < bd) { bd = dd; best = u }
      }
      const n = best ? names.get(best.net) : null
      if (!best) {
        // A supply pile under the pointer: how much is left
        let pile: PileAt | null = null, pd = 16
        for (const q of shownPiles.current) {
          const p = rd.toScreen(q.x, q.y, q.z)
          if (!p) continue
          const dd = Math.hypot(p[0] - mx, p[1] - my)
          if (dd < pd) { pd = dd; pile = q }
        }
        if (pile) {
          const who = r.players.find((pl) => String(pl.id) === String(pile!.player))?.name || ''
          setTip({ x: mx, y: my, text: t('Supplies') + ' · ' + pile.kg.toLocaleString() + ' kg', sub: who })
          return
        }
      }
      setTip(best && n ? { x: mx, y: my, text: n.name, sub: n.player + (best.inForest ? ' · ' + t('in a tree line') : '') } : null)
      return
    }
    const dx = e.clientX - d.x, dy = e.clientY - d.y
    d.x = e.clientX
    d.y = e.clientY
    const c = cam.current
    if (d.turn && mode === '3d') {
      c.yaw -= dx * 0.006
      c.pitch = Math.max(0.35, Math.min(1.45, c.pitch + dy * 0.005))
    } else {
      const el = canvas.current!
      const k = (c.dist * 0.83) / Math.max(200, el.clientHeight)
      const s = Math.sin(c.yaw), co = Math.cos(c.yaw)
      const ky = k / Math.max(0.35, Math.sin(c.pitch))
      c.tx -= dx * k * co + dy * ky * s
      c.tz -= -dx * k * s + dy * ky * co
    }
    dirty.current = true
  }
  const up = (): void => {
    drag.current = null
  }
  const wheel = (e: React.WheelEvent): void => {
    const c = cam.current
    const el = canvas.current!
    const rect = el.getBoundingClientRect()
    const before = rend.current?.pick(e.clientX - rect.left, e.clientY - rect.top, el.clientWidth, el.clientHeight, c)
    const f = Math.exp(e.deltaY * 0.0012)
    c.dist = Math.max(150, Math.min(20000, c.dist * f))
    const after = rend.current?.pick(e.clientX - rect.left, e.clientY - rect.top, el.clientWidth, el.clientHeight, c)
    if (before && after) {
      c.tx += before[0] - after[0]
      c.tz += before[1] - after[1]
    }
    dirty.current = true
  }

  if (err) return <div className={'rmap small err' + (full ? ' full' : '')}><span className="dim">{err}</span></div>
  return (
    <div className={'rmap' + (full ? ' full' : ' small')}>
      <canvas ref={canvas} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onPointerLeave={() => setTip(null)} onWheel={wheel} onContextMenu={(e) => e.preventDefault()} />
      <div className="rmap-labels" ref={labels} />
      {feed.length > 0 && (
        <div className="rmap-feed">
          {feed.map((k) => (
            <div key={k.i} className="rmap-kill" style={{ opacity: k.fade }}>
              {k.killer && <KillUnit s={k.killer} name="left" />}
              <svg className="rmap-kx" viewBox="0 0 24 24" aria-hidden>
                <circle cx="12" cy="12" r="7" fill="none" stroke="#e9eef2" strokeWidth="2" />
                <path d="M12 2v6M12 16v6M2 12h6M16 12h6" stroke="#e9eef2" strokeWidth="2" />
              </svg>
              <KillUnit s={k.victim!} name="right" />
            </div>
          ))}
        </div>
      )}
      {tip && (
        <div className="rmap-tip" style={{ left: tip.x + 14, top: tip.y + 10 }}>
          <b>{tip.text}</b>
          <span>{tip.sub}</span>
        </div>
      )}
      {!map && <div className="rmap-loading">{t('Loading the map…')}</div>}
      <div className="rmap-bar">
        <button className="rmap-btn" onClick={() => setPlaying((p) => !p)} title={playing ? t('Pause') : t('Play')}>{playing ? '❚❚' : '▶'}</button>
        <button className="rmap-btn" onClick={() => setSpeed(SPEEDS[(SPEEDS.indexOf(speed) + 1) % SPEEDS.length])} title={t('Speed')}>{speed}×</button>
        <span className="rmap-time">{clock(time)}</span>
        <span className="rmap-gap" />
        <button className={'rmap-btn' + (mode === '2d' ? ' on' : '')} onClick={() => setMode(mode === '2d' ? '3d' : '2d')} title={t('Top-down or 3D')}>{mode === '2d' ? '2D' : '3D'}</button>
        <button className={'rmap-btn' + (trees ? ' on' : '')} onClick={() => setTrees(!trees)} title={t('Trees')}>🌲</button>
        <button className={'rmap-btn' + (fx ? ' on' : '')} onClick={() => setFx(!fx)} title={t('Shots and impacts')}>✸</button>
        <button className="rmap-btn" onClick={() => onFull(!full)} title={full ? t('Exit full screen') + ' (Esc)' : t('Full screen')}>{full ? '✕' : '⤢'}</button>
      </div>
      {full && (
        <input
          className="rmap-scrub"
          type="range"
          min={replayStart(r)}
          max={r.length}
          step={0.1}
          value={time}
          onChange={(e) => onTime(Number(e.target.value))}
          aria-label={t('Replay time')}
        />
      )}
    </div>
  )
}
