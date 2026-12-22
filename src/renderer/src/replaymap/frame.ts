// What the replay map shows at one moment: unit dots, wrecks, tracers, shells in flight, missiles and impact rings.
import raw from '@shared/game/combat.json'
import type { ReplayView } from '@shared/replay/model'
import type { ReplayScene, UnitTrack } from '@shared/replay/scene'
import type { MapData } from './mapData'
import type { Line, Mark, ModelDraw, Trail, ZoneDraw } from './renderer'
import { modelOf, type ModelKind } from './models'
import { unitIconOf } from '@shared/replay/unitIcons'

const AMMO = (raw as unknown as { ammo: Record<string, (string | number)[]> }).ammo
type Kind = 'bullet' | 'shell' | 'rocket' | 'indirect' | 'bomb'
const BOMB = /bomb|FAB|OFAB|KAB|Mk ?8\d|GBU|CBU|JDAM|RBK|BLU|ODAB|Mk ?20/i
/** Shot kind and blast radius from the game data (combat.json ammo: name, ..., [8] flight type, [10] blast radius) */
function ammoInfo(id: number): { kind: Kind; aoe: number } {
  const a = AMMO[String(id)]
  if (!a) return { kind: 'bullet', aoe: 0 }
  const name = String(a[0]), fly = Number(a[8]), aoe = Number(a[10]) || 0
  if (fly === 47) return { kind: 'bullet', aoe }
  if (fly === 1) return { kind: BOMB.test(name) ? 'bomb' : 'indirect', aoe }
  if (fly === 39 || fly === 45) return { kind: 'rocket', aoe }
  return { kind: 'shell', aoe }
}

const PLAYER_COL = [
  ['#4c8dff', '#38c6f4', '#7a6bff', '#2fd3a6', '#a9c8ff'],
  ['#ff5a5a', '#ff9b3d', '#ff5fb0', '#f2d24b', '#ffb3a8']
]
const rgb = (h: string): [number, number, number] => [parseInt(h.slice(1, 3), 16) / 255, parseInt(h.slice(3, 5), 16) / 255, parseInt(h.slice(5, 7), 16) / 255]
const TEAM_RGB = [rgb('#4c8dff'), rgb('#ff5a5a')]
const NEUTRAL: [number, number, number] = [0.85, 0.86, 0.88]

/** Position of a track at time t (linear between samples); null outside its life */
export function trackAt(tr: UnitTrack, t: number, out: number[]): boolean {
  const n = tr.t.length
  if (!n || t < tr.t[0]) return false
  if (tr.end != null && t > tr.end) return false
  let lo = 0, hi = n - 1
  if (t >= tr.t[hi]) lo = hi
  else
    while (hi - lo > 1) {
      const m = (lo + hi) >> 1
      if (tr.t[m] <= t) lo = m
      else hi = m
    }
  if (lo < n - 1) {
    const dt = tr.t[lo + 1] - tr.t[lo]
    // A jump of hundreds of metres in a moment (getting out of a vehicle): don't slide across the map
    const jump = Math.hypot(tr.x[lo + 1] - tr.x[lo], tr.z[lo + 1] - tr.z[lo])
    const u = dt > 0 && jump / dt < 400 ? (t - tr.t[lo]) / dt : 0
    out[0] = tr.x[lo] + (tr.x[lo + 1] - tr.x[lo]) * u
    out[1] = tr.y[lo] + (tr.y[lo + 1] - tr.y[lo]) * u
    out[2] = tr.z[lo] + (tr.z[lo + 1] - tr.z[lo]) * u
  } else {
    out[0] = tr.x[lo]; out[1] = tr.y[lo]; out[2] = tr.z[lo]
  }
  return true
}

export interface UnitAt {
  net: number
  x: number
  y: number
  z: number
  team: 0 | 1
  air: boolean
  inForest: boolean
}

export class FrameBuilder {
  private unit = new Map<number, { owner: string; team: 0 | 1; color: [number, number, number]; air: boolean; death: number | null; refunded: boolean; icon: string | null; model: ModelKind; length: number }>()
  /** Last direction each unit faced (kept while it stands still) */
  private facing = new Map<number, number>()
  /** Icon file → atlas cell, once the atlas is ready */
  iconCell: Map<string, number> | null = null
  private shots: { t: number; shooter: number; ammo: number; target: number | null; x?: number; y?: number; z?: number; kind: Kind; aoe: number }[]
  private missileOf = new Set<string>()
  playerColor = new Map<string, string>()
  /** Stretches when a unit rode inside a vehicle (it stood still, then jumped to where it got out) */
  private aboard = new Map<number, [number, number][]>()

  constructor(private view: ReplayView, private scene: ReplayScene, private map: MapData) {
    const team = new Map(view.players.map((p) => [p.id, p.team]))
    const n = [0, 0]
    for (const p of view.players) this.playerColor.set(p.id, PLAYER_COL[p.team][n[p.team]++ % 5])
    for (const u of view.units) {
      const tm = (team.get(u.owner) ?? 0) as 0 | 1
      this.unit.set(u.net, { owner: u.owner, team: tm, color: rgb(this.playerColor.get(u.owner) || '#cccccc'), air: u.group === 'heli' || u.group === 'jet' || u.group === 'bomber' || u.group === 'cas', death: u.death, refunded: u.refunded, icon: unitIconOf(u.unitId, u.options, u.cost), ...((m) => ({ model: m.kind, length: m.length }))(modelOf(u.unitId)) })
    }
    for (const [net, tr] of scene.tracks) {
      const out: [number, number][] = []
      for (let i = 1; i < tr.t.length - 1; i++) {
        const dt = tr.t[i + 1] - tr.t[i]
        const jump = Math.hypot(tr.x[i + 1] - tr.x[i], tr.z[i + 1] - tr.z[i])
        if (jump > 60 && jump / Math.max(dt, 0.01) > 300) out.push([tr.t[i - 1], tr.t[i + 1]])
      }
      if (out.length) this.aboard.set(net, out)
    }
    // A shot that launched a tracked missile is drawn as that missile, not as a tracer
    for (const m of scene.missiles) if (m.source != null) this.missileOf.add(m.source + ':' + m.ammo)
    this.shots = scene.shots
      .map((s) => ({ ...s, ...ammoInfo(s.ammo) }))
      .sort((a, b) => a.t - b.t)
  }

  /** Every icon this replay can show */
  iconFiles(): string[] {
    return [...this.unit.values()].map((u) => u.icon).filter((x): x is string => !!x)
  }

  /** Zone owners at time t */
  zones(t: number): ZoneDraw[] {
    const owner = new Map<number, 0 | 1 | null>()
    for (const z of this.scene.zones) {
      if (z.t > t) break
      owner.set(z.zone, z.side)
    }
    return this.map.meta.zones.map((z) => {
      const s = owner.get(z.uid)
      const c = s == null ? NEUTRAL : TEAM_RGB[s]
      return { x: z.x, z: z.z, hx: z.sx / 2, hz: z.sz / 2, yaw: z.yaw, r: c[0], g: c[1], b: c[2], round: z.type === 1 }
    })
  }

  units(t: number): UnitAt[] {
    const out: UnitAt[] = []
    const p = [0, 0, 0]
    for (const [net, tr] of this.scene.tracks) {
      const u = this.unit.get(net)
      if (!u) continue
      if (u.death != null && t >= u.death) continue
      const ab = this.aboard.get(net)
      if (ab && ab.some(([a, b]) => t > a && t < b)) continue
      if (!trackAt(tr, t, p)) continue
      // Ground units sit on our terrain (the game's height can be a little under our coarser ground mesh)
      const y = u.air ? p[1] : Math.max(p[1], this.map.heightAt(p[0], p[2]) + 0.4)
      out.push({ net, x: p[0], y, z: p[2], team: u.team, air: u.air, inForest: !u.air && this.map.inForest(p[0], p[2]) })
    }
    return out
  }

  /** Which way a unit faces at time t: its direction of travel, or the last one while it stands still */
  private heading(net: number, tr: UnitTrack, t: number, p: number[]): { yaw: number; pitch: number } {
    const q = [0, 0, 0]
    let yaw = this.facing.get(net)
    let pitch = 0
    if (trackAt(tr, Math.max(tr.t[0], t - 0.8), q)) {
      const dx = p[0] - q[0], dz = p[2] - q[2], dy = p[1] - q[1], d = Math.hypot(dx, dz)
      if (d > 0.4) {
        yaw = Math.atan2(dx, dz)
        pitch = Math.max(-0.5, Math.min(0.5, Math.atan2(dy, d)))
      }
    }
    if (yaw == null) {
      // Standing still since it appeared: look for the last time it moved
      for (let i = Math.min(tr.t.length - 1, Math.max(1, this.indexAt(tr, t))); i > 0; i--) {
        const dx = tr.x[i] - tr.x[i - 1], dz = tr.z[i] - tr.z[i - 1]
        if (Math.hypot(dx, dz) > 0.5) { yaw = Math.atan2(dx, dz); break }
      }
    }
    yaw ??= 0
    this.facing.set(net, yaw)
    return { yaw, pitch }
  }
  private indexAt(tr: UnitTrack, t: number): number {
    let lo = 0, hi = tr.t.length - 1
    while (hi - lo > 1) {
      const m = (lo + hi) >> 1
      if (tr.t[m] <= t) lo = m
      else hi = m
    }
    return lo
  }

  build(t: number, opts: { effects: boolean; iconSize?: number; models?: boolean }): { marks: Mark[]; lines: Line[]; units: UnitAt[]; models: ModelDraw[]; trails: Trail[] } {
    const marks: Mark[] = []
    const lines: Line[] = []
    const models: ModelDraw[] = []
    const trails: Trail[] = []
    const use3d = !!opts.models
    const shell = (kind: ModelKind, x: number, y: number, z: number, vx: number, vy: number, vz: number, sc = 0.45): void => {
      models.push({ kind, x, y, z, yaw: Math.atan2(vx, vz), pitch: Math.atan2(vy, Math.hypot(vx, vz)), r: 0.9, g: 0.9, b: 0.88, scale: sc })
    }
    const p = [0, 0, 0], q = [0, 0, 0]
    const units = this.units(t)
    // Wrecks: a cross where a unit died, fading over 20 s
    for (const [net, u] of this.unit) {
      if (u.death == null || t < u.death || t > u.death + 20) continue
      const tr = this.scene.tracks.get(net)
      if (!tr || !trackAt(tr, Math.min(u.death, (tr.end ?? u.death) - 0.01), p)) continue
      marks.push({ x: p[0], y: p[1], z: p[2], r: u.color[0], g: u.color[1], b: u.color[2], a: 0.85 * (1 - (t - u.death) / 20), size: 9, shape: 3 })
    }
    if (opts.effects) {
      // Shots fired in the last 40 s (shells and bombs can still be in the air)
      let lo = 0, hi = this.shots.length
      while (lo < hi) {
        const m = (lo + hi) >> 1
        if (this.shots[m].t < t - 40) lo = m + 1
        else hi = m
      }
      for (let i = lo; i < this.shots.length && this.shots[i].t <= t; i++) {
        const s = this.shots[i]
        const age = t - s.t
        const st = this.scene.tracks.get(s.shooter)
        if (!st || !trackAt(st, s.t, p)) continue
        let tx: number, ty: number, tz: number
        const tt = s.target != null ? this.scene.tracks.get(s.target) : undefined
        if (s.x != null && s.z != null) { tx = s.x; ty = s.y ?? this.map.heightAt(s.x, s.z); tz = s.z }
        else if (tt && trackAt(tt, s.t, q)) { tx = q[0]; ty = q[1]; tz = q[2] }
        else continue
        if (this.missileOf.has(s.shooter + ':' + s.ammo) && s.kind !== 'bullet') continue
        const d = Math.hypot(tx - p[0], tz - p[2])
        const u = this.unit.get(s.shooter)
        const c = u ? u.color : NEUTRAL
        if (s.kind === 'indirect' || s.kind === 'bomb') {
          // Arc (shells) or a fall (bombs); then the blast radius as a ring. Flight time is an estimate
          const flight = s.kind === 'bomb' ? Math.max(2, Math.sqrt((2 * Math.max(30, p[1] - ty)) / 9.8)) : Math.min(40, Math.max(3, d / 260))
          if (age < flight) {
            const f = age / flight
            const arc = s.kind === 'bomb' ? 0 : d * 0.22 * 4 * f * (1 - f)
            const x = p[0] + (tx - p[0]) * f, z = p[2] + (tz - p[2]) * f
            const y = p[1] + (ty - p[1]) * (s.kind === 'bomb' ? f * f : f) + arc
            if (use3d) {
              // Shell or bomb model nose-first along its path, with a fading trail behind it
              const at = (g: number): number[] => [p[0] + (tx - p[0]) * g, p[1] + (ty - p[1]) * (s.kind === 'bomb' ? g * g : g) + (s.kind === 'bomb' ? 0 : d * 0.22 * 4 * g * (1 - g)), p[2] + (tz - p[2]) * g]
              const nx = at(Math.min(1, f + 0.01))
              shell(s.kind === 'bomb' ? 'bomb' : 'shell', x, y, z, nx[0] - x, nx[1] - y, nx[2] - z, s.kind === 'bomb' ? 0.55 : 0.5)
              const pts: number[] = []
              for (let k = 0; k <= 8; k++) pts.push(...at(Math.max(0, f - k * 0.012)))
              trails.push({ pts, r: 1, g: 0.8, b: 0.45, a: 0.7, width: 2 })
            } else marks.push({ x, y, z, r: 1, g: 0.85, b: 0.4, a: 0.95, size: 5, shape: 5 })
          } else if (age < flight + 2.5) {
            const f = (age - flight) / 2.5
            marks.push({ x: tx, y: ty, z: tz, r: 1, g: 0.55, b: 0.2, a: 0.9 * (1 - f), size: 8 + f * 10, shape: 5 })
            if (s.aoe > 0) this.ring(lines, tx, ty, tz, s.aoe * (0.4 + 0.6 * f), 1, 0.6, 0.25, 0.9 * (1 - f))
          }
          continue
        }
        // Direct fire: a short streak that travels from the shooter to the target
        const speed = s.kind === 'bullet' ? 1100 : s.kind === 'rocket' ? 600 : 1500
        const flight = Math.max(0.12, d / speed)
        if (age > flight + 0.15) continue
        const f0 = Math.max(0, (age - 0.08) / flight), f1 = Math.min(1, age / flight)
        if (f0 < 1)
          lines.push({
            x0: p[0] + (tx - p[0]) * f0, y0: p[1] + 2 + (ty - p[1]) * f0, z0: p[2] + (tz - p[2]) * f0,
            x1: p[0] + (tx - p[0]) * f1, y1: p[1] + 2 + (ty - p[1]) * f1, z1: p[2] + (tz - p[2]) * f1,
            r: Math.min(1, c[0] + 0.4), g: Math.min(1, c[1] + 0.4), b: Math.min(1, c[2] + 0.3), a: s.kind === 'bullet' ? 0.6 : 0.95
          })
        if (f0 < 1 && use3d) {
          const hx = p[0] + (tx - p[0]) * f1, hy = p[1] + 2 + (ty - p[1]) * f1, hz = p[2] + (tz - p[2]) * f1
          const bx = p[0] + (tx - p[0]) * f0, by = p[1] + 2 + (ty - p[1]) * f0, bz = p[2] + (tz - p[2]) * f0
          trails.push({ pts: [hx, hy, hz, bx, by, bz], r: 1, g: 0.85, b: 0.5, a: s.kind === 'bullet' ? 0.75 : 1, width: s.kind === 'bullet' ? 1.2 : 2.2 })
          if (s.kind !== 'bullet') shell(s.kind === 'rocket' ? 'rocket' : 'shell', hx, hy, hz, tx - p[0], ty - p[1], tz - p[2])
        } else if (f0 < 1) {
          const hx = p[0] + (tx - p[0]) * f1, hy = p[1] + 2 + (ty - p[1]) * f1, hz = p[2] + (tz - p[2]) * f1
          marks.push({ x: hx, y: hy, z: hz, r: 1, g: 0.92, b: 0.6, a: s.kind === 'bullet' ? 0.7 : 1, size: s.kind === 'bullet' ? 5 : 8, shape: 5 })
        }
        if (age >= flight && age < flight + 0.6 && s.kind !== 'bullet')
          marks.push({ x: tx, y: ty, z: tz, r: 1, g: 0.8, b: 0.45, a: 1 - (age - flight) / 0.6, size: 7, shape: 5 })
      }
      // Missiles: a trail of the last 1.5 s and the head
      for (const m of this.scene.missiles) {
        const tr = m.track
        if (!tr.t.length || t < tr.t[0] || t > (tr.end ?? tr.t[tr.t.length - 1]) + 0.6) continue
        const own = m.source != null ? this.unit.get(m.source) : undefined
        const c = own ? own.color : NEUTRAL
        if (t > (tr.end ?? Infinity)) {
          trackAt(tr, tr.end! - 0.01, p)
          marks.push({ x: p[0], y: p[1], z: p[2], r: 1, g: 0.7, b: 0.35, a: 1 - (t - tr.end!) / 0.6, size: 9, shape: 5 })
          continue
        }
        if (!trackAt(tr, t, p)) continue
        if (use3d) {
          // Missile model along its real flight, with a smoke trail of the last 3 s
          trackAt(tr, Math.max(tr.t[0], t - 0.1), q)
          shell('missile', p[0], p[1], p[2], p[0] - q[0], p[1] - q[1], p[2] - q[2])
          const pts: number[] = [p[0], p[1], p[2]]
          for (let k = 1; k <= 15; k++) {
            if (!trackAt(tr, t - k * 0.2, q)) break
            pts.push(q[0], q[1], q[2])
          }
          trails.push({ pts, r: 0.85, g: 0.86, b: 0.88, a: 0.55, width: 2.5 })
          trails.push({ pts: pts.slice(0, 9), r: 1, g: 0.75, b: 0.4, a: 0.9, width: 1.5 })
          continue
        }
        let prev = [p[0], p[1], p[2]]
        for (let k = 1; k <= 5; k++) {
          if (!trackAt(tr, t - k * 0.3, q)) break
          lines.push({ x0: prev[0], y0: prev[1], z0: prev[2], x1: q[0], y1: q[1], z1: q[2], r: c[0], g: c[1], b: c[2], a: 0.8 - k * 0.14 })
          prev = [q[0], q[1], q[2]]
        }
        marks.push({ x: p[0], y: p[1], z: p[2], r: 1, g: 0.95, b: 0.8, a: 1, size: 5, shape: 4 })
      }
    }
    // Units last, on top: dot (ground) or triangle (air); a green ring when it's in a tree line
    for (const u of units) {
      const info = this.unit.get(u.net)!
      const c = info.color
      // Where it drove in the last 20 s, in the player's colour (fading out)
      {
        const tr = this.scene.tracks.get(u.net)!
        const pts: number[] = [u.x, u.y + 0.5, u.z]
        let moved = 0
        for (let k = 1; k <= 20; k++) {
          if (!trackAt(tr, t - k, q)) break
          const n = pts.length
          const step = Math.hypot(q[0] - pts[n - 3], q[2] - pts[n - 1])
          if (step > 150) break // got out of a vehicle: not a drive
          moved += step
          pts.push(q[0], q[1] + 0.5, q[2])
        }
        if (moved > 8 && !info.air) trails.push({ pts, r: c[0], g: c[1], b: c[2], a: 0.55, width: 2 })
      }
      if (use3d) {
        const tr = this.scene.tracks.get(u.net)!
        const h = this.heading(u.net, tr, t, [u.x, u.y, u.z])
        // Size on screen: infantry smaller than vehicles, aircraft a bit bigger
        const sc = info.model.startsWith('inf') ? 0.75 : info.air ? 1.15 : 1
        models.push({ kind: info.model, x: u.x, y: u.y, z: u.z, yaw: h.yaw, pitch: info.air ? h.pitch : 0, r: c[0], g: c[1], b: c[2], scale: sc })
        if (u.inForest) marks.push({ x: u.x, y: u.y, z: u.z, r: 0.35, g: 0.85, b: 0.4, a: 0.85, size: 26, shape: 2 })
        continue
      }
      const cell = info.icon != null ? this.iconCell?.get(info.icon) : undefined
      if (u.inForest) marks.push({ x: u.x, y: u.y, z: u.z, r: 0.35, g: 0.85, b: 0.4, a: 0.9, size: opts.iconSize ? opts.iconSize * 0.95 : 15, shape: 2 })
      if (cell != null && opts.iconSize) marks.push({ x: u.x, y: u.y, z: u.z, r: c[0], g: c[1], b: c[2], a: 1, size: opts.iconSize, shape: 6, icon: cell })
      else marks.push({ x: u.x, y: u.y, z: u.z, r: c[0], g: c[1], b: c[2], a: 1, size: u.air ? 12 : 9, shape: u.air ? 1 : 0 })
    }
    return { marks, lines, units, models, trails }
  }

  private ring(lines: Line[], x: number, y: number, z: number, r: number, cr: number, cg: number, cb: number, a: number): void {
    const n = 24
    for (let i = 0; i < n; i++) {
      const a0 = (i / n) * Math.PI * 2, a1 = ((i + 1) / n) * Math.PI * 2
      lines.push({ x0: x + Math.cos(a0) * r, y0: y + 1, z0: z + Math.sin(a0) * r, x1: x + Math.cos(a1) * r, y1: y + 1, z1: z + Math.sin(a1) * r, r: cr, g: cg, b: cb, a })
    }
  }
}
