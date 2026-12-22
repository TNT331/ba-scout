// The replay map: the battle from above, in a small window on the Replays page or full screen next to the scoreboard.
// Our own WebGL map (terrain, buildings, trees, zones, units, shots), drawn from the game's map files and the replay recording.
// Idea credit: BA-Briefing by JohnJinHM (a browser replay viewer for Broken Arrow).
import { startTransition, useEffect, useMemo, useRef, useState } from 'react'
import type { ReplayView } from '@shared/replay/model'
import { replayStart } from '@shared/replay/model'
import { ReplaySound } from '../replaymap/sound'
import type { ReplayScene } from '@shared/replay/scene'
import { loadMap, mapSlug, type MapData } from '../replaymap/mapData'
import { MapRenderer, type Camera } from '../replaymap/renderer'
import { FrameBuilder, type PileAt, type UnitAt } from '../replaymap/frame'
import { buildAtlas } from '../replaymap/icons'
import { t } from '../lib/i18n'
import { iconRatio, unitIconOf } from '@shared/replay/unitIcons'

const PIN_COL = ['#2f8fff', '#ff3b3b']
/** Glyphs on the spawn pins, in a 24 x 24 box: a hangar (ground units), a helicopter seen from the front, a jet from above */
const PIN_GLYPH: Record<'ground' | 'heli' | 'air', string> = {
  ground: '<path d="M4 18V12.5A8 8 0 0 1 20 12.5V18Z"/><path d="M9 18v-5h6v5" fill="#0b1520"/><path d="M6.2 10.5h11.6M5 13.5h3M16 13.5h3" stroke="#0b1520" stroke-width="1.1" fill="none"/>',
  heli: '<path d="M3 6.5h18" stroke-width="1.6" stroke="currentColor"/><path d="M11.2 6.5h1.6v2.2h-1.6z"/><path d="M7.5 13a4.5 3.8 0 0 1 9 0v1.6h-9z"/><path d="M5 12h3M16 12h3" stroke="currentColor" stroke-width="1.4"/><path d="M8.5 15.6v2.2M15.5 15.6v2.2M6.5 18.2h11" stroke="currentColor" stroke-width="1.3" fill="none"/>',
  air: '<path d="M12 3.5l1.4 4.2v3.4l6.6 4.2v1.8l-6.6-2.2v3.6l2.2 1.8v1.3L12 20.4l-3.6 1.2v-1.3l2.2-1.8v-3.6L4 17.1v-1.8l6.6-4.2V7.7z"/>'
}
function spawnPin(team: 0 | 1, kind: 'ground' | 'heli' | 'air'): string {
  const c = PIN_COL[team]
  return `<i style="color:${c};filter:drop-shadow(0 0 4px ${c}99)"><svg viewBox="0 0 34 46" width="32" height="43"><path d="M17 45 L8.5 28.5 A15 15 0 1 1 25.5 28.5 Z" fill="${c}"/><circle cx="17" cy="16" r="12" fill="#0b1520"/><g transform="translate(5 4)" fill="${c}">${PIN_GLYPH[kind]}</g></svg></i>`
}

interface KillSide { player: string; unit: string; color: string; icon: string | null; cost: number }

/** One side of a kill: player name, unit icon (or name) in the player's colour, the unit's points */
function KillUnit({ s, name }: { s: KillSide; name: 'left' | 'right' }): React.JSX.Element {
  const label = <b style={{ color: s.color }}>{s.player}</b>
  return (
    <>
      {name === 'left' && label}
      <span className="rmap-ku" title={s.unit}>
        {s.icon ? (
          <i style={{ width: 22 * Math.min(3, iconRatio(s.icon)), background: s.color, WebkitMaskImage: `url(unit-icons/${s.icon}.png)`, maskImage: `url(unit-icons/${s.icon}.png)` }} />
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

export type MapView = 'small' | 'half' | 'full'

export function ReplayMap({ fid, r, time, onTime, view, onView, panel, onPanel, playing, setPlaying, speed, setSpeed }: { fid: string; r: ReplayView; time: number; onTime: (t: number) => void; view: MapView; onView: (v: MapView) => void; panel: boolean; onPanel: (on: boolean) => void; playing: boolean; setPlaying: (f: boolean | ((p: boolean) => boolean)) => void; speed: number; setSpeed: (s: number) => void }): React.JSX.Element | null {
  const full = view !== 'small'
  const onFull = (on: boolean): void => onView(on ? 'full' : 'small')
  const canvas = useRef<HTMLCanvasElement>(null)
  const labels = useRef<HTMLDivElement>(null)
  const pins = useRef<HTMLDivElement>(null)
  // Keys held for moving the camera, and the camera's current speed (m/s, x and z)
  const keys = useRef(new Set<string>())
  const camVel = useRef<[number, number]>([0, 0])
  const hover = useRef(false)
  // Battle sounds (quiet; the mute button's choice is remembered)
  const sound = useRef<ReplaySound | null>(null)
  const [muted, setMuted] = useState<boolean>(() => {
    try {
      return localStorage.getItem('ba.replayMuted') === '1'
    } catch {
      return false
    }
  })
  useEffect(() => {
    try {
      localStorage.setItem('ba.replayMuted', muted ? '1' : '0')
    } catch {
      /* not remembered */
    }
    sound.current?.setMuted(muted)
  }, [muted])
  useEffect(() => () => sound.current?.dispose(), [])
  // Where a wheel zoom is heading: target distance, and the screen point that stays put
  const zoomTo = useRef<{ dist: number; mx: number; my: number } | null>(null)
  const [map, setMap] = useState<MapData | null>(null)
  const [scene, setScene] = useState<ReplayScene | null>(null)
  const [err, setErr] = useState<string | null>(null)
  // Top-down 2D in the small window, 3D in half and full screen (the button still switches within a view)
  const [mode, setMode] = useState<'2d' | '3d'>(view === 'small' ? '2d' : '3d')
  useEffect(() => setMode(view === 'small' ? '2d' : '3d'), [view])
  const modeRef = useRef(mode)
  modeRef.current = mode
  const [trees, setTrees] = useState(true)
  const [fx, setFx] = useState(true)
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
  }, [time, fx, view, panel])

  // Draw loop: only when something changed
  useEffect(() => {
    let raf = 0, lastTick = performance.now()
    const tick = (now: number): void => {
      raf = requestAnimationFrame(tick)
      // WASD / arrow keys move the camera, with a little weight: it eases into and out of the movement
      const dtk = Math.min(0.1, Math.max(0, (now - lastTick) / 1000))
      lastTick = now
      const c = cam.current, k = keys.current, v = camVel.current
      const fwd = (k.has('w') || k.has('arrowup') ? 1 : 0) - (k.has('s') || k.has('arrowdown') ? 1 : 0)
      const side = (k.has('d') || k.has('arrowright') ? 1 : 0) - (k.has('a') || k.has('arrowleft') ? 1 : 0)
      if (c && (fwd || side || Math.hypot(v[0], v[1]) > 0.5)) {
        const sp = (c.dist * 0.9 * (k.has('shift') ? 2.2 : 1)) / (Math.hypot(fwd, side) || 1)
        const sn = Math.sin(c.yaw), co = Math.cos(c.yaw)
        const tx = (-sn * fwd + co * side) * sp, tz = (-co * fwd - sn * side) * sp
        const a = 1 - Math.exp(-dtk * 9)
        v[0] += (tx - v[0]) * a
        v[1] += (tz - v[1]) * a
        c.tx += v[0] * dtk
        c.tz += v[1] * dtk
        if (!fwd && !side && Math.hypot(v[0], v[1]) <= 0.5) v[0] = v[1] = 0
        dirty.current = true
      }
      // Smooth zoom: ease the distance to the wheel's target, keeping the ground under the pointer in place
      const zt = zoomTo.current, el = canvas.current
      if (zt && c && rend.current && el) {
        const before = rend.current.pick(zt.mx, zt.my, el.clientWidth, el.clientHeight, c)
        const a = 1 - Math.exp(-dtk * 14)
        c.dist += (zt.dist - c.dist) * a
        if (Math.abs(zt.dist - c.dist) < zt.dist * 0.002) { c.dist = zt.dist; zoomTo.current = null }
        const after = rend.current.pick(zt.mx, zt.my, el.clientWidth, el.clientHeight, c)
        if (before && after) {
          c.tx += before[0] - after[0]
          c.tz += before[1] - after[1]
        }
        dirty.current = true
      }
      const rd = rend.current
      if (!rd || !frames || !map || !dirty.current) return
      dirty.current = false
      const tm = timeRef.current
      // Icons when zoomed in enough to tell them apart; dots for the overview
      // 2D: the units' own icons when zoomed right in, role symbols further out
      const iconSize = cam.current.dist < 1600 ? Math.round(Math.max(28, Math.min(42, 60000 / cam.current.dist))) : 0
      const symbolSize = 30
      const models = modeRef.current === '3d'
      const f = frames.build(tm, { effects: fx, iconSize, symbolSize, models })
      const zoneNow = frames.zones(tm)
      rd.setGarrison(f.held)
      rd.draw(cam.current, zoneNow, f.marks, f.lines, f.models, f.trails, 36, f.decals, (performance.now() / 1000) * Math.PI * 2 * 1.3)
      shown.current = f.units
      shownPiles.current = f.piles
      // Spawn points: the game's map pins (hangar = ground, helicopter, jet) in the side's colour, tip on the spot
      const pinBox = pins.current
      if (pinBox) {
        const sps = map.meta.spawns ?? []
        if (pinBox.children.length !== sps.length) pinBox.innerHTML = sps.map((sp) => spawnPin(sp.team, sp.kind)).join('')
        sps.forEach((sp, i) => {
          const el = pinBox.children[i] as HTMLElement
          const p = rd.toScreen(sp.x, map.heightAt(sp.x, sp.z), sp.z)
          if (!p) { el.style.display = 'none'; return }
          el.style.display = ''
          el.style.transform = `translate(${Math.round(p[0])}px, ${Math.round(p[1])}px) translate(-50%, -100%)`
        })
      }
      // Zone names
      const box = labels.current
      if (box) {
        const zs = map.meta.zones
        while (box.children.length < zs.length) box.appendChild(document.createElement('span'))
        zs.forEach((z, i) => {
          const el = box.children[i] as HTMLSpanElement
          const p = rd.toScreen(z.x, map.heightAt(z.x, z.z) + 25, z.z)
          if (!p) { el.style.display = 'none'; return }
          el.style.display = ''
          // Just the zone's letter, facing the viewer and raised a little above the zone, in its owner's colour
          const letter = z.name.trim().charAt(0).toUpperCase()
          if (el.textContent !== letter) { el.textContent = letter; el.title = z.name }
          const zc = zoneNow[i]
          el.style.color = zc ? `rgb(${Math.round(zc.r * 255)},${Math.round(zc.g * 255)},${Math.round(zc.b * 255)})` : ''
          el.style.translate = `${Math.round(p[0])}px ${Math.round(p[1])}px`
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
      const prev = timeRef.current
      const next = Math.min(r.length, prev + dt * speed)
      timeRef.current = next
      // Sounds of what happened in this step, if it's on screen (nearer the middle and more zoomed in = louder)
      const rd = rend.current, el = canvas.current, c = cam.current
      if (!muted && frames && map && rd && el && c && dt < 1) {
        if (!sound.current) sound.current = new ReplaySound()
        const w = el.clientWidth, h = el.clientHeight
        const zoom = Math.max(0.15, Math.min(1, 2000 / c.dist))
        const loud = (x: number, z: number): number => {
          const sp = rd.toScreen(x, map.heightAt(x, z), z)
          if (!sp || sp[0] < -40 || sp[1] < -40 || sp[0] > w + 40 || sp[1] > h + 40) return 0
          const d = Math.hypot(sp[0] - w / 2, sp[1] - h / 2) / Math.max(w, h)
          return zoom * Math.max(0, 1 - d * 1.3)
        }
        sound.current.play(frames.events(prev, next), (e) => loud(e.x, e.z), speed)
        let heli = 0, jet = 0
        for (const a of frames.aircraftAt(next)) {
          const v = loud(a.x, a.z)
          if (a.heli) heli = Math.max(heli, v)
          else jet = Math.max(jet, v)
        }
        sound.current.ambient(heli, jet)
      }
      dirty.current = true
      if (now - told > 450 || next >= r.length) { told = now; sentRef.current = next; startTransition(() => onTime(next)) }
      if (next >= r.length) setPlaying(false)
      else raf = requestAnimationFrame(step)
    }
    raf = requestAnimationFrame(step)
    return () => {
      cancelAnimationFrame(raf)
      sound.current?.ambient(0, 0)
      // Paused: the page gets the exact time it stopped at
      if (sentRef.current !== timeRef.current) { sentRef.current = timeRef.current; onTime(timeRef.current) }
    }
  }, [playing, speed, r.length, onTime, muted, frames, map])

  // WASD / arrows move the camera while the pointer is over the map (or in full screen); Shift moves faster
  useEffect(() => {
    const MOVE = new Set(['w', 'a', 's', 'd', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright'])
    const typing = (e: KeyboardEvent): boolean => e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLSelectElement
    const down = (e: KeyboardEvent): void => {
      const k = e.key.toLowerCase()
      if (k === 'shift') { keys.current.add(k); return }
      if (!MOVE.has(k) || typing(e) || e.ctrlKey || e.metaKey || e.altKey || !(full || hover.current)) return
      e.preventDefault()
      keys.current.add(k)
      dirty.current = true
    }
    const up = (e: KeyboardEvent): void => void keys.current.delete(e.key.toLowerCase())
    const clear = (): void => keys.current.clear()
    window.addEventListener('keydown', down)
    window.addEventListener('keyup', up)
    window.addEventListener('blur', clear)
    return () => {
      window.removeEventListener('keydown', down)
      window.removeEventListener('keyup', up)
      window.removeEventListener('blur', clear)
    }
  }, [full])

  // Esc leaves full screen; Space plays / pauses there
  useEffect(() => {
    if (!full) return
    const key = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') { e.stopPropagation(); onFull(false) }
      else if (e.key === ' ' && !(e.target instanceof HTMLInputElement)) { e.preventDefault(); setPlaying((p) => !p) }
    }
    window.addEventListener('keydown', key, true)
    return () => window.removeEventListener('keydown', key, true)
  }, [full, onView])


  // Mouse: left drag pans, middle drag (or Shift + left) turns and tilts in 3D, wheel zooms to the pointer
  const drag = useRef<{ x: number; y: number; turn: boolean } | null>(null)
  const down = (e: React.PointerEvent): void => {
    e.currentTarget.setPointerCapture(e.pointerId)
    if (e.button === 1) e.preventDefault() // no auto-scroll on middle click
    drag.current = { x: e.clientX, y: e.clientY, turn: e.button === 1 || e.shiftKey }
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
  // Wheel: zoom smoothly towards the pointer (the draw loop eases the camera to the new distance)
  const wheel = (e: React.WheelEvent): void => {
    const c = cam.current
    const el = canvas.current!
    const rect = el.getBoundingClientRect()
    const z = zoomTo.current ?? { dist: c.dist, mx: 0, my: 0 }
    z.dist = Math.max(150, Math.min(20000, z.dist * Math.exp(e.deltaY * 0.0012)))
    z.mx = e.clientX - rect.left
    z.my = e.clientY - rect.top
    zoomTo.current = z
    dirty.current = true
  }

  if (err) return <div className="rmap small err"><span className="dim">{err}</span></div>
  return (
    <div className={'rmap ' + view + (view === 'full' && panel ? ' with-stats' : '')}>
      <canvas ref={canvas} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onPointerEnter={() => (hover.current = true)} onPointerLeave={() => { hover.current = false; setTip(null) }} onWheel={wheel} onContextMenu={(e) => e.preventDefault()} onAuxClick={(e) => e.preventDefault()} onMouseDown={(e) => { if (e.button === 1) e.preventDefault() }} />
      <div className="rmap-pins" ref={pins} />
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
        <span className="rmap-gap" />
        <button className={'rmap-btn' + (mode === '2d' ? ' on' : '')} onClick={() => setMode(mode === '2d' ? '3d' : '2d')} title={t('Top-down or 3D')}>{mode === '2d' ? '2D' : '3D'}</button>
        <button className={'rmap-btn' + (trees ? ' on' : '')} onClick={() => setTrees(!trees)} title={t('Trees')}>🌲</button>
        <button className={'rmap-btn' + (fx ? ' on' : '')} onClick={() => setFx(!fx)} title={t('Shots and impacts')}>✸</button>
        <button className={'rmap-btn' + (muted ? '' : ' on')} onClick={() => setMuted(!muted)} title={muted ? t('Sound on') : t('Mute')}>
          <svg viewBox="0 0 16 16" aria-hidden>
            <path d="M2 6h3l4-3v10l-4-3H2z" fill="currentColor" />
            {muted ? <path d="M11 6l4 4M15 6l-4 4" stroke="currentColor" strokeWidth="1.4" /> : <path d="M11 5.5q2 2.5 0 5M12.8 4q3.2 4 0 8" fill="none" stroke="currentColor" strokeWidth="1.3" />}
          </svg>
        </button>
        <span className="rmap-views" role="group">
          <button className={'rmap-btn' + (view === 'small' ? ' on' : '')} onClick={() => onView('small')} title={t('Small window') + (full ? ' (Esc)' : '')}>
            <svg viewBox="0 0 16 16" aria-hidden><rect x="1.5" y="2.5" width="13" height="11" rx="1.5" fill="none" stroke="currentColor" /><rect x="8.5" y="8.5" width="5" height="4" fill="currentColor" /></svg>
          </button>
          <button className={'rmap-btn' + (view === 'half' ? ' on' : '')} onClick={() => onView('half')} title={t('Half: map and stats side by side')}>
            <svg viewBox="0 0 16 16" aria-hidden><rect x="1.5" y="2.5" width="13" height="11" rx="1.5" fill="none" stroke="currentColor" /><rect x="2" y="3" width="6" height="10" fill="currentColor" /></svg>
          </button>
          <button className={'rmap-btn' + (view === 'full' ? ' on' : '')} onClick={() => onView('full')} title={t('Full screen')}>
            <svg viewBox="0 0 16 16" aria-hidden><rect x="1.5" y="2.5" width="13" height="11" rx="1.5" fill="currentColor" /></svg>
          </button>
        </span>
        {view === 'full' && (
          <button className={'rmap-btn' + (panel ? ' on' : '')} onClick={() => onPanel(!panel)} title={panel ? t('Hide the stats') : t('Show the stats')}>
            <svg viewBox="0 0 16 16" aria-hidden><rect x="1.5" y="2.5" width="13" height="11" rx="1.5" fill="none" stroke="currentColor" /><path d={panel ? 'M10 3v10M6.5 6l2 2-2 2' : 'M10 3v10M8.5 6l-2 2 2 2'} fill="none" stroke="currentColor" strokeWidth="1.3" /></svg>
          </button>
        )}
      </div>
      {/* Playback controls at the bottom (in the small window they're on the scoreboard instead) */}
      {view !== 'small' && <ReplayPlayer r={r} time={time} onTime={onTime} playing={playing} setPlaying={setPlaying} speed={speed} setSpeed={setSpeed} />}
    </div>
  )
}

/** Playback controls: time slider, back / play / forward 10 s, clock and speeds, in one dark bar with an amber accent */
export function ReplayPlayer({ r, time, onTime, playing, setPlaying, speed, setSpeed }: { r: ReplayView; time: number; onTime: (t: number) => void; playing: boolean; setPlaying: (f: (p: boolean) => boolean) => void; speed: number; setSpeed: (s: number) => void }): React.JSX.Element {
  const s0 = replayStart(r)
  const skip = (d: number): void => onTime(Math.max(s0, Math.min(r.length, time + d)))
  return (
      <div className="rmap-player">
        <input
          className="rmap-scrub"
          type="range"
          min={s0}
          max={r.length}
          step={0.1}
          value={time}
          style={{ ['--p' as string]: `${(100 * (time - s0)) / Math.max(1, r.length - s0)}%` }}
          onChange={(e) => onTime(Number(e.target.value))}
          aria-label={t('Replay time')}
        />
        <div className="rmap-ctl">
          <button onClick={() => skip(-10)} title={t('Back 10 s')}>
            <svg viewBox="0 0 16 16" aria-hidden><path d="M8 3.5 2.5 8 8 12.5zM14 3.5 8.5 8 14 12.5z" fill="currentColor" /></svg>
          </button>
          <button className="play" onClick={() => setPlaying((p) => !p)} title={(playing ? t('Pause') : t('Play')) + ' (Space)'}>
            <svg viewBox="0 0 16 16" aria-hidden>{playing ? <path d="M4 3h3v10H4zM9 3h3v10H9z" fill="currentColor" /> : <path d="M4.5 2.5 13 8l-8.5 5.5z" fill="currentColor" />}</svg>
          </button>
          <button onClick={() => skip(10)} title={t('Forward 10 s')}>
            <svg viewBox="0 0 16 16" aria-hidden><path d="M8 3.5 13.5 8 8 12.5zM2 3.5 7.5 8 2 12.5z" fill="currentColor" /></svg>
          </button>
          <span className="rmap-clock">{clock(time)}<i> / {clock(r.length)}</i></span>
          <span className="rmap-speeds" role="group" aria-label={t('Speed')}>
            {SPEEDS.map((s) => (
              <button key={s} className={s === speed ? 'on' : ''} onClick={() => setSpeed(s)}>{s}×</button>
            ))}
          </span>
        </div>
      </div>
  )
}
