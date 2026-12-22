// What the replay map shows at one moment: unit dots, wrecks, tracers, shells in flight, missiles and impact rings.
import raw from '@shared/game/combat.json'
import type { ReplayView } from '@shared/replay/model'
import type { ReplayScene, UnitTrack } from '@shared/replay/scene'
import type { MapData } from './mapData'
import type { Decal, Line, Mark, ModelDraw, Trail, ZoneDraw } from './renderer'
import { modelOf, type ModelKind, isFixedWing, isBigSam, isJet, isRotor, symbolOf } from './models'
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

const isSmoke = (id: number): boolean => /smoke/i.test(String(AMMO[String(id)]?.[0] ?? ''))
// Colours of rounds on their way (aim rings): shells orange, bombs red; blasts warm orange
const AIM_SHELL: [number, number, number] = [1, 0.64, 0.1]
const AIM_BOMB: [number, number, number] = [1, 0.24, 0.37]
/** Gun artillery and mortars: a quiet grey aim ring and a white ripple on impact */
const AIM_GUN: [number, number, number] = [0.62, 0.66, 0.72]
/** Smoke rounds: screen radius (m) from the game's ammo data (SmokeRadius, via BA-Briefing / BA-Units): 50 m, the
 *  small rocket screen 30 m. Mortar smoke (81 / 82 / 120 mm) lasts 30 s, bigger guns 40 s */
const smokeOf = (id: number): { r: number; s: number } => {
  const name = String(AMMO[String(id)]?.[0] ?? '')
  return { r: id === 73 ? 30 : 50, s: /^(81|82|120)mm/.test(name) ? 30 : 40 }
}
/** Vehicle smoke screen (ability ammo 268): radius (m) and how long it lasts (s), BA-Units game data via BA-Briefing */
const UNIT_SMOKE = { r: 35, s: 30 }
/** Shot lines (who is shooting at what) stay this long (s) */
const FIRE_S = 2
const BLAST: [number, number, number] = [1, 0.65, 0.3]
/** Supply dumps resupply units within this range (m): patch 1.1.1, 30 July 2026, raised it from 50 to 75 */
const SUPPLY_RANGE = 75
/** How long blasts and scorch marks last (s) */
const TRAIL_LINGER = 2.5 // s a missile's smoke trail stays after it hits
/** Burnt-out vehicles stay this long (s) */
const HUSK_S = 600
const BLAST_S = 1.2, SCORCH_S = 60, PULSE_S = 1.65, FLASH_S = 0.36
/** Indirect fire by launcher: arc height (share of the distance) and speed over the ground (m/s) */
const ARTY = { howitzer: { apex: 0.3, speed: 220 }, mortar: { apex: 0.5, speed: 180 }, rocket: { apex: 0.16, speed: 250 } }

const PLAYER_COL = [
  ['#4c8dff', '#38c6f4', '#7a6bff', '#2fd3a6', '#a9c8ff'],
  ['#ff5a5a', '#ff9b3d', '#ff5fb0', '#f2d24b', '#ffb3a8']
]
const rgb = (h: string): [number, number, number] => [parseInt(h.slice(1, 3), 16) / 255, parseInt(h.slice(3, 5), 16) / 255, parseInt(h.slice(5, 7), 16) / 255]
const TEAM_RGB = [rgb('#4c8dff'), rgb('#ff5a5a')]
const NEUTRAL: [number, number, number] = [0.85, 0.86, 0.88]

/** Position of a track at time t (linear between samples); null outside its life */
/**
 * Tidy a unit's track for smooth playback (method from BA-Briefing / BAX, MIT). The game sends a unit's position
 * about once a second, with repeats in between (the same message updating other values). Played as is, units go,
 * stop, go. So: repeats between two moves less than 3 s apart are dropped (the unit kept moving); after a real stop
 * it starts moving 1 s before its next new position; a jump too fast for the unit (getting out of a vehicle,
 * entering a building) waits in place and then jumps, instead of sliding across the map.
 */
/** Drawn height above the ground for a real one (m): anything flying is raised well clear of the ground (about 45 m
 *  more) and spread out a little (x1.5), so low and high fliers are easy to tell apart; near the ground unchanged */
export function altitudeOf(a: number): number {
  if (a <= 5) return a
  const s = Math.min(1, (a - 5) / 10)
  const k = s * s * (3 - 2 * s)
  return Math.min(a + (0.5 * a + 45) * k, 1100)
}
const lifted = new WeakSet<Float32Array>()
const liftedScenes = new WeakSet<object>()
function liftTrack(tr: UnitTrack, map: MapData): void {
  if (lifted.has(tr.y as Float32Array)) return
  for (let i = 0; i < tr.t.length; i++) {
    const g = map.heightAt(tr.x[i], tr.z[i])
    tr.y[i] = g + altitudeOf(tr.y[i] - g)
  }
  lifted.add(tr.y as Float32Array)
}

export function cleanTrack(tr: UnitTrack, maxSpeed: number): UnitTrack {
  const n = tr.t.length
  if (n < 3) return tr
  const T: number[] = [], X: number[] = [], Y: number[] = [], Z: number[] = []
  const put = (t: number, i: number): void => { T.push(t); X.push(tr.x[i]); Y.push(tr.y[i]); Z.push(tr.z[i]) }
  const same = (i: number, j: number): boolean => Math.hypot(tr.x[i] - tr.x[j], tr.y[i] - tr.y[j], tr.z[i] - tr.z[j]) <= 0.05
  put(tr.t[0], 0)
  let a = 0
  for (let b = 1; b < n; b++) {
    if (same(b, b - 1)) continue
    const ta = tr.t[a], tb = tr.t[b]
    if (tb - ta > 3) {
      const hold = Math.max(b - 1 > a ? tr.t[b - 1] : ta, tb - 1)
      if (hold > ta) put(hold, a)
    }
    const k = T.length - 1
    const d = Math.hypot(tr.x[b] - X[k], tr.y[b] - Y[k], tr.z[b] - Z[k])
    if (d > 40 && d / Math.max(tb - T[k], 1e-3) > maxSpeed && tb - 0.01 > T[k]) { T.push(tb - 0.01); X.push(X[k]); Y.push(Y[k]); Z.push(Z[k]) }
    put(tb, b)
    a = b
  }
  if (a < n - 1) put(tr.t[n - 1], n - 1)
  return { net: tr.net, t: Float32Array.from(T), x: Float32Array.from(X), y: Float32Array.from(Y), z: Float32Array.from(Z), end: tr.end }
}

/** Position at time t, on a smooth curve through the samples. vmax: faster than this (m/s) between two samples is a
 *  jump (getting out of a vehicle), not movement; missiles pass Infinity */
export function trackAt(tr: UnitTrack, t: number, out: number[], vmax = 400): boolean {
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
    const u = dt > 0 && jump / dt < vmax ? (t - tr.t[lo]) / dt : 0
    out[0] = tr.x[lo] + (tr.x[lo + 1] - tr.x[lo]) * u
    out[1] = tr.y[lo] + (tr.y[lo + 1] - tr.y[lo]) * u
    out[2] = tr.z[lo] + (tr.z[lo + 1] - tr.z[lo]) * u
    // Smooth curve through the samples (Hermite, with each point's speed from its neighbours), so turns are rounded
    // instead of sharp corners. A point where the unit stops or jumps keeps zero speed, so it doesn't overshoot
    if (u > 0 && u < 1 && jump > 0.5) {
      const tan = (i: number): [number, number, number] => {
        if (i <= 0 || i >= n - 1) return [0, 0, 0]
        const a = i - 1, b = i + 1
        const da = Math.hypot(tr.x[i] - tr.x[a], tr.z[i] - tr.z[a]), db = Math.hypot(tr.x[b] - tr.x[i], tr.z[b] - tr.z[i])
        const span = tr.t[b] - tr.t[a]
        if (da < 0.5 || db < 0.5 || span <= 0 || da / Math.max(tr.t[i] - tr.t[a], 1e-3) > vmax || db / Math.max(tr.t[b] - tr.t[i], 1e-3) > vmax) return [0, 0, 0]
        return [((tr.x[b] - tr.x[a]) / span) * dt, ((tr.z[b] - tr.z[a]) / span) * dt, ((tr.y[b] - tr.y[a]) / span) * dt]
      }
      const m0 = tan(lo), m1 = tan(lo + 1)
      const u2 = u * u, u3 = u2 * u
      const h00 = 2 * u3 - 3 * u2 + 1, h10 = u3 - 2 * u2 + u, h01 = -2 * u3 + 3 * u2, h11 = u3 - u2
      out[0] = h00 * tr.x[lo] + h10 * m0[0] + h01 * tr.x[lo + 1] + h11 * m1[0]
      out[2] = h00 * tr.z[lo] + h10 * m0[1] + h01 * tr.z[lo + 1] + h11 * m1[1]
      if (vmax === Infinity) out[1] = h00 * tr.y[lo] + h10 * m0[2] + h01 * tr.y[lo + 1] + h11 * m1[2]
    }
  } else {
    out[0] = tr.x[lo]; out[1] = tr.y[lo]; out[2] = tr.z[lo]
  }
  return true
}

/** A supply pile on the map now */
export interface PileAt {
  net: number
  x: number
  y: number
  z: number
  kg: number
  player: number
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

/** Something that makes a sound on the replay map */
export interface SoundEvent {
  kind: 'small' | 'gun' | 'arty' | 'launch' | 'boom' | 'hit' | 'kill' | 'smoke'
  x: number
  z: number
  /** 0..1: how big (bigger = longer, deeper) */
  size: number
}

export class FrameBuilder {
  private unit = new Map<number, { owner: string; team: 0 | 1; color: [number, number, number]; air: boolean; death: number | null; refunded: boolean; icon: string | null; model: ModelKind; length: number }>()
  /** Last direction each unit faced (kept while it stands still) */
  private facing = new Map<number, number>()
  /** Each unit's shots (indices into shots, in time order), for aiming turrets */
  private shotsBy = new Map<number, number[]>()
  /** Vehicle hits (health drops): time, unit, share of full health lost */
  private hits: { t: number; net: number; k: number }[] = []
  /** Helicopter pitch and bank, eased over time */
  private heliAtt = new Map<number, [number, number]>()
  /** Shown turret turn and when, so turrets traverse at a natural rate */
  private turretAt = new Map<number, [number, number]>()
  /** Artillery fire missions: where one gun's rounds were aimed, and the shape of the order */
  private missions: { gun: number; from: number; to: number; x: number; z: number; yaw: number; radius: number; k: number; type: 7 | 8 | 9 }[] = []
  /** Shown facing and when, so units turn at a natural rate instead of snapping */
  private turned = new Map<number, [number, number, number]>()
  /** Icon file → atlas cell, once the atlas is ready */
  iconCell: Map<string, number> | null = null
  /** hit: when this round killed a unit (the death's time), so impact and death happen together, at the victim */
  private shots: { t: number; shooter: number; ammo: number; target: number | null; x?: number; y?: number; z?: number; kind: Kind; aoe: number; hit?: number; victim?: number }[]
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
    this.findCarried(scene)
    for (const [net, tr] of scene.tracks) {
      const u = this.unit.get(net)
      if (u) scene.tracks.set(net, cleanTrack(tr, isFixedWing(u.model) ? 700 : u.air ? 150 : 35))
    }
    // Height above the ground drawn exaggerated, so low-flying helicopters and high jets and bombers look very
    // different (units and missiles alike, so missiles still meet their targets)
    if (!liftedScenes.has(scene)) {
      liftedScenes.add(scene)
      for (const tr of scene.tracks.values()) liftTrack(tr, map)
      for (const m of scene.missiles) liftTrack(m.track, map)
    }
    for (const [net, tr] of scene.tracks) {
      const out: [number, number][] = []
      for (let i = 1; i < tr.t.length - 1; i++) {
        const dt = tr.t[i + 1] - tr.t[i]
        const jump = Math.hypot(tr.x[i + 1] - tr.x[i], tr.z[i + 1] - tr.z[i])
        if (jump > 60 && jump / Math.max(dt, 0.01) > 300) out.push([tr.t[i - 1], tr.t[i + 1]])
      }
      if (out.length) this.aboard.set(net, [...(this.aboard.get(net) ?? []), ...out])
    }
    this.findMissions()
    // A shot that launched a tracked missile is drawn as that missile, not as a tracer
    for (const m of scene.missiles) if (m.source != null) this.missileOf.add(m.source + ':' + m.ammo)
    this.shots = scene.shots
      .map((s) => ({ ...s, ...ammoInfo(s.ammo) }))
      .sort((a, b) => a.t - b.t)
    this.shots.forEach((s, i) => {
      const l = this.shotsBy.get(s.shooter)
      if (l) l.push(i)
      else this.shotsBy.set(s.shooter, [i])
    })
    // Each kill: the killer's round that did it (the last one at the victim before the death; for artillery and bombs,
    // the last one fired in time to land). Its impact is drawn at the moment of the death, where the victim was
    for (const d of view.deaths) {
      if (d.killer == null) continue
      const l = this.shotsBy.get(d.killer)
      if (!l) continue
      let pick = -1
      for (let k = l.length - 1; k >= 0; k--) {
        const s = this.shots[l[k]]
        if (s.t > d.t + 0.05) continue
        const arc = s.kind === 'indirect' || s.kind === 'bomb'
        if (d.t - s.t > (arc ? 70 : 4)) break
        if (s.hit != null || isSmoke(s.ammo)) continue
        if (s.target === d.victim || (arc && s.target == null)) { pick = l[k]; break }
        if (pick < 0 && arc) pick = l[k]
      }
      if (pick >= 0) { this.shots[pick].hit = d.t; this.shots[pick].victim = d.victim }
    }
    // Hits: every drop in a vehicle's health (from the replay), for a flash where it was hit
    for (const [net, h] of scene.health ?? []) {
      const u = this.unit.get(net)
      if (!u || u.model.startsWith('inf') || h.length < 2) continue
      const full = h[0][1] || 1
      for (let i = 1; i < h.length; i++) {
        const drop = (h[i - 1][1] - h[i][1]) / full
        if (drop > 0.02) this.hits.push({ t: h[i][0], net, k: Math.min(1, drop) })
      }
    }
    this.hits.sort((a, b) => a.t - b.t)
    // A unit killed by a missile dies when the missile gets there (the death is logged a moment before the hit)
    for (const m of scene.missiles) {
      const u = m.target != null ? this.unit.get(m.target) : undefined
      if (!u || u.death == null) continue
      const e = m.track.end ?? m.track.t[m.track.t.length - 1]
      if (e > u.death && e - u.death < 1.5) u.death = e
    }
  }
  /** Where a round lands: at the kill it made (time and place), else our estimate */
  private landing(s: FrameBuilder['shots'][number], est: number, q: number[]): number {
    if (s.hit == null) return est
    const tr = s.victim != null ? this.scene.tracks.get(s.victim) : undefined
    if (tr && trackAt(tr, Math.min(s.hit, (tr.end ?? s.hit) - 0.01), q)) return Math.max(0.15, s.hit - s.t)
    return est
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
  private heading(net: number, tr: UnitTrack, t: number, p: number[]): { yaw: number; pitch: number; roll: number } {
    const q = [0, 0, 0]
    // Planes always point along their flight path (no lag): the curve's direction now, banking with the turn rate
    const info = this.unit.get(net)
    if (info && isFixedWing(info.model)) {
      const dir = (at: number): [number, number, number] | null => {
        const a = [0, 0, 0], b = [0, 0, 0]
        if (!trackAt(tr, Math.max(tr.t[0], at - 0.25), a) || !trackAt(tr, Math.min(tr.t[tr.t.length - 1], at + 0.25), b)) return null
        const dx = b[0] - a[0], dz = b[2] - a[2], d = Math.hypot(dx, dz)
        return d > 1 ? [Math.atan2(dx, dz), Math.atan2(b[1] - a[1], d), d / 0.5] : null
      }
      const now = dir(t)
      if (now) {
        const p0 = dir(t - 0.5), p1 = dir(t + 0.5)
        let rate = 0
        if (p0 && p1) { const d = p1[0] - p0[0]; rate = Math.atan2(Math.sin(d), Math.cos(d)) }
        this.facing.set(net, now[0])
        this.turned.set(net, [now[0], 0, t])
        return { yaw: now[0], pitch: Math.max(-0.4, Math.min(0.4, now[1])), roll: Math.max(-0.7, Math.min(0.7, -0.004 * now[2] * rate)) }
      }
    }
    // Helicopters fly like helicopters: nose along the flight when moving, a slow turn on the spot when hovering; the
    // nose dips to speed up and when cruising, lifts to slow down; they bank into turns (more at speed)
    if (info && isRotor(info.model)) {
      const vel = (at: number): [number, number] | null => {
        const a = [0, 0, 0], b = [0, 0, 0]
        if (!trackAt(tr, Math.max(tr.t[0], at - 0.5), a) || !trackAt(tr, Math.min(tr.t[tr.t.length - 1], at + 0.5), b)) return null
        return [b[0] - a[0], b[2] - a[2]]
      }
      const v0 = vel(t - 0.6), v1 = vel(t), v2 = vel(t + 0.6)
      const sp = v1 ? Math.hypot(v1[0], v1[1]) : 0
      const prev = this.turned.get(net), att = this.heliAtt.get(net)
      let yaw = prev ? prev[0] : this.facing.get(net) ?? 0
      let yv = prev ? prev[1] : 0
      const target = v1 && sp > 12 ? Math.atan2(v1[0], v1[1]) : yaw
      let pitch = 0, roll = 0
      if (v0 && v2 && v1) {
        const s0 = Math.hypot(v0[0], v0[1]), s2 = Math.hypot(v2[0], v2[1])
        const acc = (s2 - s0) / 1.2
        let dy = Math.atan2(v2[0], v2[1]) - Math.atan2(v0[0], v0[1])
        dy = Math.atan2(Math.sin(dy), Math.cos(dy))
        const rate = s0 > 8 && s2 > 8 ? dy / 1.2 : 0
        pitch = Math.max(-0.32, Math.min(0.25, -0.0028 * sp - 0.035 * acc))
        roll = Math.max(-0.5, Math.min(0.5, -Math.atan((sp * rate) / 9.81)))
      }
      if (prev && t > prev[2] && t - prev[2] < 3) {
        for (let left = t - prev[2]; left > 1e-4; left -= 0.02) {
          const h = Math.min(0.02, left)
          let d = target - yaw
          d = Math.atan2(Math.sin(d), Math.cos(d))
          yv += (2.2 * 2.2 * d - 2 * 2.2 * yv) * h
          yv = Math.max(-0.9, Math.min(0.9, yv))
          yaw += yv * h
        }
        // Attitude eases in (about half a second)
        if (att) {
          const a = 1 - Math.exp(-(t - prev[2]) / 0.45)
          pitch = att[0] + (pitch - att[0]) * a
          roll = att[1] + (roll - att[1]) * a
        }
      } else if (!(prev && t === prev[2])) { yaw = target; yv = 0 }
      else if (att) { pitch = att[0]; roll = att[1] }
      this.turned.set(net, [yaw, yv, t])
      this.heliAtt.set(net, [pitch, roll])
      this.facing.set(net, yaw)
      return { yaw, pitch, roll }
    }
    let yaw = this.facing.get(net)
    let pitch = 0
    // Facing: the way it is going right now (the path's direction around this moment, so the hull doesn't lag behind
    // and slide sideways); standing still, the way it last moved (looking back 1, 2, 4 … 16 s)
    let moving = false
    {
      const a = [0, 0, 0], b = [0, 0, 0]
      if (trackAt(tr, Math.max(tr.t[0], t - 0.4), a) && trackAt(tr, Math.min(tr.t[tr.t.length - 1], t + 0.4), b)) {
        const dx = b[0] - a[0], dz = b[2] - a[2], d = Math.hypot(dx, dz)
        if (d > 0.6) { yaw = Math.atan2(dx, dz); pitch = Math.max(-0.5, Math.min(0.5, Math.atan2(b[1] - a[1], d))); moving = true }
      }
    }
    if (!moving) for (let back = 1; back <= 16; back *= 2) {
      if (!trackAt(tr, Math.max(tr.t[0], t - back), q)) break
      const dx = p[0] - q[0], dz = p[2] - q[2], dy = p[1] - q[1], d = Math.hypot(dx, dz)
      if (d > 2) {
        yaw = Math.atan2(dx, dz)
        pitch = Math.max(-0.5, Math.min(0.5, Math.atan2(dy, d)))
        break
      }
      if (t - back <= tr.t[0]) break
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
    // Weight: the hull swings towards that like a heavy body on a spring (it speeds up into a turn, eases out of it,
    // never faster than ~100°/s, aircraft ~70°/s); jumps in time (scrubbing) snap
    const air = !!this.unit.get(net)?.air
    const prev = this.turned.get(net)
    let vel = 0
    if (prev && t > prev[2] && t - prev[2] < 3) {
      let y = prev[0]
      vel = prev[1]
      const w = air ? 2.2 : 6, max = air ? 1.2 : 2.6
      for (let left = t - prev[2]; left > 1e-4; left -= 0.02) {
        const h = Math.min(0.02, left)
        let d = yaw - y
        d = Math.atan2(Math.sin(d), Math.cos(d))
        vel += (w * w * d - 2 * w * vel) * h
        vel = Math.max(-max, Math.min(max, vel))
        y += vel * h
      }
      yaw = y
    } else if (prev && t === prev[2]) {
      yaw = prev[0]
      vel = prev[1]
    }
    this.turned.set(net, [yaw, vel, t])
    // Body lean: nose up when speeding up, down when braking; ground vehicles roll out of a turn, aircraft bank into it
    let roll = 0
    const a0 = [0, 0, 0], a1 = [0, 0, 0]
    if (trackAt(tr, t - 0.5, a0) && trackAt(tr, t - 1, a1)) {
      const v = Math.hypot(p[0] - a0[0], p[2] - a0[2]) / 0.5, v0 = Math.hypot(a0[0] - a1[0], a0[2] - a1[2]) / 0.5
      const accel = (v - v0) / 0.5
      if (air) roll = Math.max(-0.6, Math.min(0.6, -0.025 * v * vel))
      else {
        roll = Math.max(-0.09, Math.min(0.09, 0.012 * v * vel))
        pitch = Math.max(-0.08, Math.min(0.08, 0.025 * accel))
      }
    }
    return { yaw, pitch, roll }
  }
  /**
   * Infantry riding in a vehicle (method from BA-Briefing / BAX, MIT). The game stops sending a soldier's position
   * while it's aboard: it stays where it got in (or where it was bought) and reappears next to the vehicle when it
   * gets out. So a still stretch that ends with a jump to beside one of the same player's vehicles is time aboard
   * (from when that vehicle came by to pick it up), and so is a still stretch ending in death together with a vehicle.
   */
  private findCarried(scene: ReplayScene): void {
    const carriers = new Map<string, { net: number; tr: UnitTrack; born: number; gone: number }[]>()
    for (const [net, tr] of scene.tracks) {
      const u = this.unit.get(net)
      if (!u || u.model.startsWith('inf') || isFixedWing(u.model) || !tr.t.length) continue
      const l = carriers.get(u.owner) ?? []
      l.push({ net, tr, born: tr.t[0], gone: u.death ?? tr.end ?? Infinity })
      carriers.set(u.owner, l)
    }
    const q = [0, 0, 0]
    const at = (tr: UnitTrack, t: number): number[] => (trackAt(tr, Math.min(Math.max(t, tr.t[0]), tr.t[tr.t.length - 1]), q), [q[0], q[1], q[2]])
    const flat = (a: number[], b: number[]): number => Math.hypot(a[0] - b[0], a[2] - b[2])
    const pickup = (c: { tr: UnitTrack }, here: number[], t0: number, t1: number): number | null => {
      let near: number | null = null
      for (let t = t0; t <= t1; t += 1) {
        const d = flat(at(c.tr, t), here)
        if (near === null && d < 25) near = t
        else if (near !== null && d > 80) return near
      }
      return null
    }
    for (const [net, tr] of scene.tracks) {
      const u = this.unit.get(net)
      const list = u ? carriers.get(u.owner) : undefined
      if (!u || !list || !u.model.startsWith('inf') || tr.t.length < 2) continue
      const pos = (i: number): number[] => [tr.x[i], tr.y[i], tr.z[i]]
      const out: [number, number][] = []
      let first = 0
      for (let i = 1; i <= tr.t.length; i++) {
        if (i < tr.t.length && Math.hypot(tr.x[i] - tr.x[first], tr.y[i] - tr.y[first], tr.z[i] - tr.z[first]) <= 0.5) continue
        const last = i - 1, here = pos(first), t0 = tr.t[first]
        if (i < tr.t.length && Math.hypot(tr.x[i] - tr.x[last], tr.y[i] - tr.y[last], tr.z[i] - tr.z[last]) > 40) {
          // Got out: which of the player's vehicles is next to where it reappeared?
          const t1 = tr.t[i], there = pos(i)
          let best: { gap: number; c: (typeof list)[number] } | null = null
          for (const c of list) {
            if (c.born > t1 || c.gone < t1 - 5) continue
            const gap = flat(at(c.tr, t1), there)
            if (!best || gap < best.gap) best = { gap, c }
          }
          if (best && best.gap <= 40) out.push([pickup(best.c, here, t0, t1) ?? t0, t1])
        } else if (i === tr.t.length && u.death != null) {
          // Died aboard: a vehicle of the same player died within 3 s after picking it up
          for (const c of list) {
            if (c.gone === Infinity || Math.abs(c.gone - u.death) > 3 || c.born > u.death) continue
            const near = pickup(c, here, t0, u.death)
            if (near !== null) { out.push([near, u.death]); break }
          }
        }
        first = i
      }
      if (out.length) this.aboard.set(net, out)
    }
  }
  /**
   * Artillery fire missions, read from the rounds themselves (the replay has the shots, not the order given): one
   * gun's rounds less than 15 s apart that land within 200 m of each other. Their spread gives the shape: in a line
   * (line fire), spread out (area fire) or all on one spot (point / precision fire).
   */
  private findMissions(): void {
    const byGun = new Map<number, { t: number; x: number; z: number; aoe: number }[]>()
    for (const s of this.scene.shots) {
      const info = ammoInfo(s.ammo)
      if (info.kind !== 'indirect' || s.x == null || s.z == null) continue
      const l = byGun.get(s.shooter) ?? []
      l.push({ t: s.t, x: s.x, z: s.z, aoe: info.aoe })
      byGun.set(s.shooter, l)
    }
    for (const [gun, list] of byGun) {
      list.sort((a, b) => a.t - b.t)
      const close = (g: typeof list, s: (typeof list)[number]): boolean => {
        const cx = g.reduce((a, v) => a + v.x, 0) / g.length, cz = g.reduce((a, v) => a + v.z, 0) / g.length
        return Math.hypot(s.x - cx, s.z - cz) < 200
      }
      let g: typeof list = []
      const flush = (): void => {
        if (!g.length) return
        const n = g.length
        const cx = g.reduce((a, v) => a + v.x, 0) / n, cz = g.reduce((a, v) => a + v.z, 0) / n
        let sxx = 0, szz = 0, sxz = 0
        for (const v of g) { sxx += (v.x - cx) ** 2; szz += (v.z - cz) ** 2; sxz += (v.x - cx) * (v.z - cz) }
        sxx /= n; szz /= n; sxz /= n
        const tr = sxx + szz, det = sxx * szz - sxz * sxz, l1 = tr / 2 + Math.sqrt(Math.max(0, tr * tr / 4 - det)), l2 = Math.max(0, tr - l1)
        // Main axis as a facing (0 = +z): its direction in (x, z) is (sxz, l1 - sxx)
        const ax = Math.abs(sxz) > 1e-6 ? Math.atan2(sxz, l1 - sxx) : sxx >= szz ? Math.PI / 2 : 0
        const aoe = Math.max(10, g[0].aoe)
        const major = 2 * Math.sqrt(l1) + aoe, minor = 2 * Math.sqrt(l2) + aoe
        const type: 7 | 8 | 9 = major < aoe * 1.6 + 15 ? 9 : major > minor * 2.2 ? 7 : 8
        this.missions.push({ gun, from: g[0].t, to: g[n - 1].t, x: cx, z: cz, yaw: ax, radius: type === 9 ? Math.max(aoe, 15) : major, k: type === 9 ? 1 : minor / major, type })
        g = []
      }
      for (const s of list) {
        if (g.length && (s.t - g[g.length - 1].t > 15 || !close(g, s))) flush()
        g.push(s)
      }
      flush()
    }
  }
  /**
   * Turret turn relative to the hull: towards what the unit last fired at (within 8 s), else back to the front.
   * Turns at about 45°/s of game time; jumps in time snap.
   */
  private turret(net: number, t: number, x: number, z: number, hullYaw: number): number {
    let want = 0
    const list = this.shotsBy.get(net)
    if (list) {
      let lo = 0, hi = list.length
      while (lo < hi) { const m = (lo + hi) >> 1; if (this.shots[list[m]].t <= t) lo = m + 1; else hi = m }
      const s = lo > 0 ? this.shots[list[lo - 1]] : undefined
      if (s && t - s.t < 8) {
        const q = [0, 0, 0]
        let ax: number | undefined, az: number | undefined
        if (s.x != null && s.z != null) { ax = s.x; az = s.z }
        else if (s.target != null) { const tr = this.scene.tracks.get(s.target); if (tr && trackAt(tr, Math.min(t, (tr.end ?? t)), q)) { ax = q[0]; az = q[2] } }
        if (ax != null && az != null && Math.hypot(ax - x, az - z) > 5) {
          const d = Math.atan2(ax - x, az - z) - hullYaw
          want = Math.atan2(Math.sin(d), Math.cos(d))
        }
      }
    }
    const prev = this.turretAt.get(net)
    let at = want
    if (prev && Math.abs(t - prev[1]) < 3) {
      const rate = 0.8 * Math.abs(t - prev[1])
      let d = want - prev[0]
      d = Math.atan2(Math.sin(d), Math.cos(d))
      at = prev[0] + Math.max(-rate, Math.min(rate, d))
    }
    this.turretAt.set(net, [at, t])
    return at
  }
  /** Sounds between two times (shots, launches, impacts, hits, kills, smoke), lists sorted by time, built once */
  private sounds: { t: number; e: SoundEvent }[] | null = null
  events(t0: number, t1: number): SoundEvent[] {
    if (!this.sounds) {
      const l: { t: number; e: SoundEvent }[] = []
      const p = [0, 0, 0]
      for (const s of this.shots) {
        if (isSmoke(s.ammo) || s.kind === 'bomb') continue
        const tr = this.scene.tracks.get(s.shooter)
        if (!tr || !trackAt(tr, s.t, p)) continue
        const kind = s.kind === 'bullet' ? 'small' : s.kind === 'indirect' ? 'arty' : 'gun'
        l.push({ t: s.t, e: { kind, x: p[0], z: p[2], size: Math.min(1, s.aoe / 15) } })
      }
      for (const m of this.scene.missiles) {
        if (!m.track.t.length) continue
        l.push({ t: m.track.t[0], e: { kind: 'launch', x: m.track.x[0], z: m.track.z[0], size: 0.5 } })
        const e = m.track.end ?? m.track.t[m.track.t.length - 1], n = m.track.t.length - 1
        l.push({ t: e, e: { kind: 'boom', x: m.track.x[n], z: m.track.z[n], size: 0.4 } })
      }
      for (const m of this.scorchMarks()) l.push({ t: m.t, e: { kind: 'boom', x: m.x, z: m.z, size: Math.min(1, m.r / 12) } })
      for (const h of this.hits) {
        const tr = this.scene.tracks.get(h.net)
        if (tr && trackAt(tr, h.t, p)) l.push({ t: h.t, e: { kind: 'hit', x: p[0], z: p[2], size: h.k } })
      }
      for (const [net, u] of this.unit) {
        if (u.death == null || u.model.startsWith('inf')) continue
        const tr = this.scene.tracks.get(net)
        if (tr && trackAt(tr, Math.min(u.death, (tr.end ?? u.death) - 0.01), p)) l.push({ t: u.death, e: { kind: 'kill', x: p[0], z: p[2], size: 1 } })
      }
      for (const [t, net] of this.scene.unitSmoke ?? []) {
        const tr = this.scene.tracks.get(net)
        if (tr && trackAt(tr, t, p)) l.push({ t, e: { kind: 'smoke', x: p[0], z: p[2], size: 0.5 } })
      }
      l.sort((a, b) => a.t - b.t)
      this.sounds = l
    }
    const l = this.sounds
    let lo = 0, hi = l.length
    while (lo < hi) { const m = (lo + hi) >> 1; if (l[m].t <= t0) lo = m + 1; else hi = m }
    const out: SoundEvent[] = []
    for (let k = lo; k < l.length && l[k].t <= t1; k++) out.push(l[k].e)
    return out
  }

  /** Aircraft on the map now, for the rotor / jet sound: where, and whether it's a helicopter */
  aircraftAt(t: number): { x: number; z: number; heli: boolean }[] {
    const out: { x: number; z: number; heli: boolean }[] = []
    const p = [0, 0, 0]
    for (const [net, u] of this.unit) {
      if (!u.air || (u.death != null && t > u.death)) continue
      const tr = this.scene.tracks.get(net)
      if (!tr || t < tr.t[0] || t > (tr.end ?? tr.t[tr.t.length - 1]) || !trackAt(tr, t, p)) continue
      out.push({ x: p[0], z: p[2], heli: isRotor(u.model) })
    }
    return out
  }

  /** Where every shell and bomb landed (same flight as drawn), by landing time; worked out once */
  private scorch: { t: number; x: number; y: number; z: number; r: number; seed: number }[] | null = null
  private scorchMarks(): { t: number; x: number; y: number; z: number; r: number; seed: number }[] {
    if (this.scorch) return this.scorch
    const out: { t: number; x: number; y: number; z: number; r: number; seed: number }[] = []
    const p = [0, 0, 0], q = [0, 0, 0]
    this.shots.forEach((s, i) => {
      if ((s.kind !== 'indirect' && s.kind !== 'bomb') || isSmoke(s.ammo)) return
      const st = this.scene.tracks.get(s.shooter)
      if (!st || !trackAt(st, s.t, p)) return
      let tx: number, ty: number, tz: number
      const tt = s.target != null ? this.scene.tracks.get(s.target) : undefined
      if (s.x != null && s.z != null) { tx = s.x; ty = s.y ?? this.map.heightAt(s.x, s.z); tz = s.z }
      else if (tt && trackAt(tt, s.t, q)) { tx = q[0]; ty = q[1]; tz = q[2] }
      else return
      const u = this.unit.get(s.shooter)
      const bomb = s.kind === 'bomb'
      const style = ARTY[this.artyStyle(s.shooter)]
      const fy = p[1] + (u?.air ? 0 : 2.5)
      const timeTo = (): number => {
        const dd = Math.hypot(tx - p[0], tz - p[2])
        return bomb ? Math.min(60, Math.max(3, Math.sqrt((2 * Math.max(0, fy - ty)) / 9.81), dd / 220)) : Math.min(60, Math.max(4, dd / style.speed))
      }
      let flight = timeTo()
      if (tt && s.x == null && trackAt(tt, s.t + flight, q)) { tx = q[0]; ty = q[1]; tz = q[2]; flight = timeTo() }
      if (s.hit != null) { const f = this.landing(s, flight, q); if (f !== flight) { flight = f; tx = q[0]; ty = q[1]; tz = q[2] } }
      out.push({ t: s.t + flight, x: tx, y: ty, z: tz, r: Math.max(s.aoe * 0.55, 2.5), seed: (i * 0.6180339) % 1 })
    })
    out.sort((a, b) => a.t - b.t)
    return (this.scorch = out)
  }
  /** Index of the building box containing this point (1 m margin), or -1 */
  private buildingAt(x: number, z: number): number {
    const b = this.map.boxes
    if (!b) return -1
    if (!this.bgrid) {
      this.bgrid = new Map()
      for (let i = 0; i < b.length / 6; i++) {
        const [cx, cz, w, d] = b.subarray(i * 6, i * 6 + 4)
        const r = Math.hypot(w, d) / 2
        for (let gx = Math.floor((cx - r) / 50); gx <= Math.floor((cx + r) / 50); gx++)
          for (let gz = Math.floor((cz - r) / 50); gz <= Math.floor((cz + r) / 50); gz++) {
            const k = gx * 100000 + gz
            const l = this.bgrid.get(k)
            if (l) l.push(i)
            else this.bgrid.set(k, [i])
          }
      }
    }
    for (const i of this.bgrid.get(Math.floor(x / 50) * 100000 + Math.floor(z / 50)) ?? []) {
      const [cx, cz, w, d, yaw] = b.subarray(i * 6, i * 6 + 5)
      const c = Math.cos(yaw), sn = Math.sin(yaw), dx = x - cx, dz = z - cz
      if (Math.abs(dx * c - dz * sn) <= w / 2 + 1 && Math.abs(dx * sn + dz * c) <= d / 2 + 1) return i
    }
    return -1
  }
  private bgrid: Map<number, number[]> | null = null
  /**
   * What kind of missile, from who fired it at what: ground at ground = anti-tank (small, faint trail); ground at air =
   * SAM (long-range launchers big and bright, others small); air at air = air-to-air; air at ground = air-to-ground
   * (from jets bigger than from helicopters)
   */
  private missileClass(source: number | null | undefined, target: number | null | undefined): { kind: ModelKind; scale: number; col: number[]; trail: number; width: number; smoke: number; glow: number } {
    const from = source != null ? this.unit.get(source) : undefined, to = target != null ? this.unit.get(target) : undefined
    if (from?.air && to?.air) return { kind: 'mAam', scale: 0.8, col: [0.95, 0.4, 1], trail: 2.5, width: 1.6, smoke: 0.3, glow: 0.8 }
    if (to?.air) {
      if (from && isBigSam(from.model)) return { kind: 'mSamBig', scale: 1.05, col: [0.45, 0.65, 1], trail: 3, width: 2.6, smoke: 0.38, glow: 0.95 }
      return { kind: 'mSam', scale: 0.75, col: [0.3, 0.9, 1], trail: 2, width: 1.4, smoke: 0.28, glow: 0.8 }
    }
    if (from?.air) return { kind: 'mAsm', scale: isJet(from.model) ? 0.9 : 0.75, col: [1, 0.32, 0.25], trail: 2, width: 1.6, smoke: 0.3, glow: 0.8 }
    return { kind: 'mAtgm', scale: 0.65, col: [1, 0.62, 0.15], trail: 1.2, width: 0.9, smoke: 0.2, glow: 0.7 }
  }
  /** Health share left (0..1; 1 when unknown): the game's hit points against the unit's first (full) value */
  healthAt(net: number, t: number): number {
    const h = this.scene.health?.get(net)
    if (!h || !h.length) return 1
    let lo = 0, hi = h.length
    while (lo < hi) { const m = (lo + hi) >> 1; if (h[m][0] <= t) lo = m + 1; else hi = m }
    const full = h[0][1]
    return lo === 0 || full <= 0 ? 1 : Math.max(0, Math.min(1, h[lo - 1][1] / full))
  }
  /** A player's colour (supply piles carry the player id as a number) */
  private playerRgb(player: number): [number, number, number] {
    const h = this.playerColor.get(String(player))
    return h ? rgb(h) : NEUTRAL
  }
  /** How a launcher fires: mortars lob high, rocket launchers fly flatter, everything else like a howitzer */
  private artyStyle(net: number): keyof typeof ARTY {
    const k = this.unit.get(net)?.model
    return k === 'mortar' ? 'mortar' : k === 'mlrs' ? 'rocket' : 'howitzer'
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

  build(t: number, opts: { effects: boolean; iconSize?: number; symbolSize?: number; models?: boolean }): { marks: Mark[]; lines: Line[]; units: UnitAt[]; models: ModelDraw[]; trails: Trail[]; decals: Decal[]; piles: PileAt[]; held: Map<number, number[][]> } {
    const decals: Decal[] = []
    const fought = new Set<string>()
    const q2 = [0, 0, 0]
    const decal = (x: number, y: number, z: number, radius: number, minPx: number, type: Decal['type'], pr: number, c: number[]): void => {
      decals.push({ x, y, z, radius, minPx, type, p: pr, r: c[0], g: c[1], b: c[2] })
    }
    const marks: Mark[] = []
    const lines: Line[] = []
    const models: ModelDraw[] = []
    const trails: Trail[] = []
    const use3d = !!opts.models
    const shell = (kind: ModelKind, x: number, y: number, z: number, vx: number, vy: number, vz: number, sc = 0.45, col: number[] = [0.9, 0.9, 0.88]): void => {
      models.push({ kind, x, y, z, yaw: Math.atan2(vx, vz), pitch: Math.atan2(vy, Math.hypot(vx, vz)), r: col[0], g: col[1], b: col[2], scale: sc })
    }
    const p = [0, 0, 0], q = [0, 0, 0]
    const units = this.units(t)
    // Wrecks: a burnt-out vehicle stays 10 minutes (smoking for the first 20 s); infantry and aircraft
    // leave a cross that fades over 20 s
    for (const [net, u] of this.unit) {
      if (u.death == null || t < u.death) continue
      const husk = use3d && !u.air && !u.model.startsWith('inf')
      // Aircraft just vanish (a blast where they were hit, no marker left in the sky)
      // In 2D every unit just vanishes too (the short kill pulse only)
      if ((u.air || !use3d) && t > u.death + PULSE_S) continue
      if (!husk && t > u.death + 20) continue
      if (husk && t > u.death + HUSK_S) continue
      const tr = this.scene.tracks.get(net)
      if (!tr || !trackAt(tr, Math.min(u.death, (tr.end ?? u.death) - 0.01), p)) continue
      // Died inside a building: the marker sits on its roof
      if (!u.air && this.map.boxes) {
        const b = this.buildingAt(p[0], p[2])
        if (b >= 0) p[1] = this.map.heightAt(p[0], p[2]) + this.map.boxes[b * 6 + 5] + 0.5
      }
      if (use3d && !u.air && !u.model.startsWith('inf')) {
        // Burnt-out wreck where it died, smoking for 20 s
        const y = Math.max(p[1], this.map.heightAt(p[0], p[2]) + 0.4), age = t - u.death
        models.push({ kind: u.model, x: p[0], y, z: p[2], yaw: this.turned.get(net)?.[0] ?? this.facing.get(net) ?? 0, pitch: 0, roll: 0.04, r: 0.16, g: 0.15, b: 0.14, wreck: true })
        if (opts.effects && age < 20)
          for (let k = 0; k < 3; k++) {
            const ph = (t * 0.4 + k / 3 + (net % 89) / 89) % 1
            marks.push({ x: p[0] + Math.sin(ph * 6 + k) * 2, y: y + 3 + ph * 24, z: p[2] + Math.cos(ph * 5 + k) * 2, r: 0.4, g: 0.4, b: 0.42, a: 0.6 * (1 - ph) * (1 - age / 20), size: 24 + ph * 44, shape: 7 })
          }
      } else if (!u.air && use3d) marks.push({ x: p[0], y: p[1], z: p[2], r: u.color[0], g: u.color[1], b: u.color[2], a: 0.85 * (1 - (t - u.death) / 20), size: 9, shape: 3 })
      const pa = (t - u.death) / PULSE_S
      if (opts.effects && pa < 1) decal(p[0], p[1], p[2], 0, 8 + 52 * (1 - (1 - pa) ** 1.45), 3, pa, BLAST)
    }
    // Vehicle hits: a quick white flash and a short burst of fire on the vehicle, bigger for a harder hit (no ring:
    // rings are for area weapons)
    if (opts.effects) {
      const HIT_S = 0.7
      let lo = 0, hi = this.hits.length
      while (lo < hi) { const m = (lo + hi) >> 1; if (this.hits[m].t < t - HIT_S) lo = m + 1; else hi = m }
      for (let k = lo; k < this.hits.length && this.hits[k].t <= t; k++) {
        const h = this.hits[k], u = this.unit.get(h.net), tr = this.scene.tracks.get(h.net)
        if (!u || !tr || !trackAt(tr, t, p)) continue
        if (u.death != null && t > u.death + 0.05 && h.t < u.death - 0.05) continue
        const age = (t - h.t) / HIT_S
        const y = u.air ? p[1] : Math.max(p[1], this.map.heightAt(p[0], p[2]) + 0.4) + 2
        if (age < 0.35) marks.push({ x: p[0], y, z: p[2], r: 1, g: 0.9, b: 0.65, a: 1 - age / 0.35, size: 14 + 22 * h.k, shape: 5 })
        marks.push({ x: p[0], y: y + 1, z: p[2], r: 1, g: 0.55, b: 0.2, a: 0.85 * (1 - age), size: 9 + 12 * h.k * (1 - age * 0.5), shape: 5 })
      }
    }
    if (opts.effects) {
      // Scorch marks of every shell and bomb that has landed so far: they stay for the rest of the game, fading to
      // a faint mark over the first minute
      const sc = this.scorchMarks()
      for (let k = 0; k < sc.length && sc[k].t <= t; k++) {
        const m = sc[k]
        if (t - m.t < SCORCH_S * 0.45) continue // still drawn below, with its blast
        decal(m.x, m.y, m.z, m.r, 3, 2, 0.45, [m.seed, 0, 0])
      }
      // Shots fired lately (shells and bombs can still be in the air)
      let lo = 0, hi = this.shots.length
      while (lo < hi) {
        const m = (lo + hi) >> 1
        if (this.shots[m].t < t - 60 - SCORCH_S) lo = m + 1
        else hi = m
      }
      for (let i = lo; i < this.shots.length && this.shots[i].t <= t; i++) {
        const s = this.shots[i]
        const age = t - s.t
        if (age > (s.hit != null ? Math.max(3, s.hit - s.t + 2) : 3) && s.kind !== 'indirect' && s.kind !== 'bomb') continue
        const st = this.scene.tracks.get(s.shooter)
        if (!st || !trackAt(st, s.t, p)) continue
        // Fired from the shooter as drawn (ground units sit on the terrain)
        if (!this.unit.get(s.shooter)?.air) p[1] = Math.max(p[1], this.map.heightAt(p[0], p[2]) + 0.4)
        let tx: number, ty: number, tz: number
        const tt = s.target != null ? this.scene.tracks.get(s.target) : undefined
        if (s.x != null && s.z != null) { tx = s.x; ty = s.y ?? this.map.heightAt(s.x, s.z); tz = s.z }
        else if (tt && trackAt(tt, s.t, q)) { tx = q[0]; ty = q[1]; tz = q[2] }
        else continue
        const d = Math.hypot(tx - p[0], tz - p[2])
        const u = this.unit.get(s.shooter)
        const c = u ? u.color : NEUTRAL
        // Shot line: a faint line from shooter to target in the shooter's colour for 2 s, so fights read at a glance
        // (one per shooter and target; missiles and direct fire, not artillery or bombs)
        if (opts.effects && age < FIRE_S && s.kind !== 'indirect' && s.kind !== 'bomb') {
          const key = s.shooter + ':' + (s.target ?? Math.round(tx / 20) + ',' + Math.round(tz / 20))
          if (!fought.has(key)) {
            fought.add(key)
            const sp = this.scene.tracks.get(s.shooter)
            const from = sp && trackAt(sp, t, q2) ? q2 : p
            trails.push({ pts: [tx, ty + 2, tz, from[0], from[1] + 2, from[2]], r: c[0], g: c[1], b: c[2], a: 0.4 * (1 - age / FIRE_S), width: s.kind === 'bullet' ? 1.2 : 1.8 })
          }
        }
        if (this.missileOf.has(s.shooter + ':' + s.ammo) && s.kind !== 'bullet') continue
        if (s.kind === 'indirect' || s.kind === 'bomb') {
          // Shell arc or bomb fall. While it's on its way, a dashed aim ring at the blast radius where it will land;
          // then the blast, and a scorch mark left on the ground. Flight time is our estimate (the replay has the shot only)
          const bomb = s.kind === 'bomb'
          const style = ARTY[this.artyStyle(s.shooter)]
          const fy = p[1] + (u?.air ? 0 : 2.5)
          const timeTo = (): number => {
            const dd = Math.hypot(tx - p[0], tz - p[2])
            return bomb ? Math.min(60, Math.max(3, Math.sqrt((2 * Math.max(0, fy - ty)) / 9.81), dd / 220)) : Math.min(60, Math.max(4, dd / style.speed))
          }
          let flight = timeTo()
          // A round fired at a unit lands where that unit is when it arrives; one that killed lands on the kill
          if (tt && s.x == null && trackAt(tt, s.t + flight, q)) { tx = q[0]; ty = q[1]; tz = q[2]; flight = timeTo() }
          if (s.hit != null) { const f = this.landing(s, flight, q); if (f !== flight) { flight = f; tx = q[0]; ty = q[1]; tz = q[2] } }
          if (age > flight + SCORCH_S * 0.45 && (isSmoke(s.ammo) ? age > flight + 45 : true)) continue
          const dd = Math.hypot(tx - p[0], tz - p[2])
          const apex = bomb ? 0 : dd * style.apex
          const at = (g: number): number[] => {
            g = Math.min(1, Math.max(0, g))
            return [p[0] + (tx - p[0]) * g, fy + (ty - fy) * (bomb ? g * g : g) + apex * 4 * g * (1 - g), p[2] + (tz - p[2]) * g]
          }
          const smoke = isSmoke(s.ammo)
          if (age < FLASH_S && !bomb) marks.push({ x: p[0], y: fy, z: p[2], r: 1, g: 0.85, b: 0.55, a: (1 - age / FLASH_S) ** 0.65, size: 16, shape: 5 })
          if (age < flight) {
            const f = age / flight
            const gun = !bomb && this.artyStyle(s.shooter) !== 'rocket'
            decal(tx, ty, tz, Math.max(s.aoe, 4), 9, 0, f, bomb ? AIM_BOMB : gun ? AIM_GUN : AIM_SHELL)
            const h = at(f)
            if (use3d) {
              // The round itself, nose along its path, with a glowing trail of its last 1.4 s
              const nx = at(f + 0.03 / flight), bk = at(f - 0.03 / flight)
              const rocket = this.artyStyle(s.shooter) === 'rocket'
              shell(bomb ? 'bomb' : rocket ? 'rocket' : 'shell', h[0], h[1], h[2], nx[0] - bk[0], nx[1] - bk[1], nx[2] - bk[2], bomb ? 0.55 : 0.5)
              const pts: number[] = []
              const span = Math.min(1.4, flight, age)
              for (let k = 0; k <= 10; k++) pts.push(...at((age - (span * k) / 10) / flight))
              // Shells get a glowing trail of their last 1.4 s; bombs just fall, no trail
              const col = rocket ? AIM_SHELL : [0.62, 0.64, 0.68]
              if (!bomb) trails.push({ pts, r: Math.min(1, col[0] + 0.2), g: Math.min(1, col[1] * 1.1 + 0.1), b: Math.min(1, col[2] + 0.3), a: 0.75, width: rocket ? 3 : 2 })
            } else marks.push({ x: h[0], y: h[1], z: h[2], r: 1, g: 0.85, b: 0.4, a: 0.95, size: 5, shape: 5 })
          } else if (smoke) {
            // Smoke screen where it landed, in three layers so it has some height
            const sm = smokeOf(s.ammo), ia = age - flight
            if (ia < sm.s)
              for (const [k, h] of [[0, 1], [0.5, 9], [1, 18]])
                decals.push({ x: tx, y: ty + h, z: tz, radius: sm.r * (1 - k * 0.18), minPx: 0, type: 10, p: ia / sm.s, r: (i * 0.618 + k) % 1, g: k, b: 0 })
          } else {
            const ia = age - flight
            if (ia < BLAST_S) {
              if (!bomb && this.artyStyle(s.shooter) !== 'rocket') decal(tx, ty, tz, Math.max(s.aoe * 0.85, 4), 9, 5, ia / BLAST_S, [1, 1, 1])
              else decal(tx, ty, tz, Math.max(s.aoe, 2), 6, 1, ia / BLAST_S, BLAST)
            }
            if (ia < 0.25) marks.push({ x: tx, y: ty + 2, z: tz, r: 1, g: 0.8, b: 0.5, a: 1 - ia / 0.25, size: 22, shape: 5 })
            if (ia < SCORCH_S * 0.45) decal(tx, ty, tz, Math.max(s.aoe * 0.55, 2.5), 3, 2, ia / SCORCH_S, [((i * 0.6180339) % 1), 0, 0])
          }
          continue
        }
        // Direct fire: a short streak that travels from the shooter to the target
        const speed = s.kind === 'bullet' ? 1100 : s.kind === 'rocket' ? 600 : 1500
        let flight = Math.max(0.12, d / speed)
        // The round that killed arrives at the moment of the death, at the victim
        if (s.hit != null) { const f = this.landing(s, flight, q); if (f !== flight) { flight = f; tx = q[0]; ty = q[1]; tz = q[2] } }
        if (age > flight + BLAST_S) continue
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
          if (s.kind === 'bullet') trails.push({ pts: [hx, hy, hz, bx, by, bz], r: 1, g: 0.85, b: 0.5, a: 0.75, width: 1.2 })
          else {
            // Unguided rounds (tank shells, rockets): a bright head and a thin smoke trail back towards the gun
            const sx2 = p[0] + (tx - p[0]) * Math.max(0, f1 - 0.35), sy2 = p[1] + 2 + (ty - p[1]) * Math.max(0, f1 - 0.35), sz2 = p[2] + (tz - p[2]) * Math.max(0, f1 - 0.35)
            trails.push({ pts: [hx, hy, hz, sx2, sy2, sz2], r: 0.82, g: 0.83, b: 0.85, a: 0.35, width: 1.1 })
            trails.push({ pts: [hx, hy, hz, bx, by, bz], r: 1, g: 0.85, b: 0.55, a: 0.9, width: 1.4 })
            shell(s.kind === 'rocket' ? 'rocket' : 'shell', hx, hy, hz, tx - p[0], ty - p[1], tz - p[2], s.kind === 'rocket' ? 0.4 : 0.35)
          }
        } else if (f0 < 1) {
          const hx = p[0] + (tx - p[0]) * f1, hy = p[1] + 2 + (ty - p[1]) * f1, hz = p[2] + (tz - p[2]) * f1
          marks.push({ x: hx, y: hy, z: hz, r: 1, g: 0.92, b: 0.6, a: s.kind === 'bullet' ? 0.7 : 1, size: s.kind === 'bullet' ? 5 : 8, shape: 5 })
        }
        if (age >= flight && age < flight + BLAST_S && s.kind !== 'bullet' && !isSmoke(s.ammo)) decal(tx, ty, tz, Math.max(s.aoe, 2), 6, 1, (age - flight) / BLAST_S, BLAST)
      }
      // Missiles: a trail of the last 1.5 s and the head
      for (const m of this.scene.missiles) {
        const tr = m.track
        if (!tr.t.length || t < tr.t[0] || t > (tr.end ?? tr.t[tr.t.length - 1]) + Math.max(BLAST_S, TRAIL_LINGER)) continue
        const own = m.source != null ? this.unit.get(m.source) : undefined
        const c = own ? own.color : NEUTRAL
        const ended = t > (tr.end ?? Infinity)
        if (ended) {
          trackAt(tr, tr.end! - 0.01, p, Infinity)
          if (t - tr.end! < BLAST_S) decal(p[0], p[1], p[2], Math.max(Number(AMMO[String(m.ammo)]?.[10]) || 0, 2), 6, 1, (t - tr.end!) / BLAST_S, BLAST)
          if (!use3d || t - tr.end! > TRAIL_LINGER) continue
        } else if (!trackAt(tr, t, p, Infinity)) continue
        if (use3d) {
          // Missile model of its class along its real flight, with a glowing smoke trail of the last 3 s. After it
          // hits, the smoke trail stays a moment and fades out
          const cl = this.missileClass(m.source, m.target)
          const tNow = ended ? tr.end! - 0.01 : t
          const fade = ended ? 1 - (t - tr.end!) / TRAIL_LINGER : 1
          if (!ended) {
            trackAt(tr, Math.max(tr.t[0], t - 0.05), q, Infinity)
            shell(cl.kind, p[0], p[1], p[2], p[0] - q[0], p[1] - q[1], p[2] - q[2], cl.scale, cl.col)
          }
          const pts: number[] = [p[0], p[1], p[2]]
          // A thin smoke trail behind the missile (its length by class, at most 400 m), so the missile itself stands out
          let len = 0
          for (let k = 1; k <= Math.round(cl.trail / 0.05); k++) {
            if (!trackAt(tr, tNow - k * 0.05, q, Infinity)) break
            const n = pts.length
            len += Math.hypot(q[0] - pts[n - 3], q[1] - pts[n - 2], q[2] - pts[n - 1])
            if (len > 400) break
            pts.push(q[0], q[1], q[2])
          }
          trails.push({ pts, r: 0.72 + cl.col[0] * 0.2, g: 0.72 + cl.col[1] * 0.2, b: 0.74 + cl.col[2] * 0.2, a: cl.smoke * fade, width: cl.width })
          if (!ended) {
            // Bright motor flame in the class colour, and a glowing dot so the missile reads from far away
            trails.push({ pts: pts.slice(0, 15), r: Math.min(1, cl.col[0] + 0.3), g: Math.min(1, cl.col[1] + 0.3), b: Math.min(1, cl.col[2] + 0.3), a: cl.glow, width: cl.width * 1.2 })
            marks.push({ x: p[0], y: p[1], z: p[2], r: cl.col[0], g: cl.col[1], b: cl.col[2], a: 0.9, size: 7 + cl.scale * 5, shape: 5 })
          }
          continue
        }
        let prev = [p[0], p[1], p[2]]
        for (let k = 1; k <= 5; k++) {
          if (!trackAt(tr, t - k * 0.3, q, Infinity)) break
          lines.push({ x0: prev[0], y0: prev[1], z0: prev[2], x1: q[0], y1: q[1], z1: q[2], r: c[0], g: c[1], b: c[2], a: 0.8 - k * 0.14 })
          prev = [q[0], q[1], q[2]]
        }
        marks.push({ x: p[0], y: p[1], z: p[2], r: 1, g: 0.95, b: 0.8, a: 1, size: 5, shape: 4 })
      }
    }
    // Units last, on top: dot (ground) or triangle (air); a green ring when it's in a tree line
    // Infantry inside a building: the building takes the holder's colour (split between players), the soldiers
    // themselves aren't drawn
    const held = new Map<number, number[][]>()
    const inside = new Set<number>()
    for (const u of units) {
      const info = this.unit.get(u.net)!
      if (u.air || !info.model.startsWith('inf')) continue
      const b = this.buildingAt(u.x, u.z)
      if (b < 0) continue
      inside.add(u.net)
      const l = held.get(b) ?? []
      if (!l.some((c) => c === info.color)) l.push(info.color)
      held.set(b, l)
    }
    // Occupied buildings: a glowing outline in the shape of the building (roof edge, corners, foot), split
    // between the players inside like the walls
    if (this.map.boxes) {
      const B = this.map.boxes
      for (const [bi, cols] of held) {
        const [cx, cz, w, d, yaw, hgt] = B.subarray(bi * 6, bi * 6 + 6)
        const cs = Math.cos(yaw), sn = Math.sin(yaw)
        const g = this.map.heightAt(cx, cz)
        const corner = (i: number): [number, number] => {
          const lx = (i === 0 || i === 3 ? -1 : 1) * w / 2, lz = (i < 2 ? -1 : 1) * d / 2
          return [cx + lx * cs + lz * sn, cz - lx * sn + lz * cs]
        }
        const per = 2 * (w + d)
        const at = (u: number): [number, number] => {
          let s = ((u % 1) + 1) % 1 * per
          for (let i = 0; i < 4; i++) {
            const e = i % 2 === 0 ? w : d
            if (s <= e || i === 3) { const a = corner(i), b = corner((i + 1) % 4), f = Math.min(1, s / e); return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f] }
            s -= e
          }
          return corner(0)
        }
        const fr = [0, w / per, (w + d) / per, (2 * w + d) / per, 1]
        cols.forEach((c, j) => {
          const u0 = j / cols.length, u1 = (j + 1) / cols.length
          for (const y of [g + hgt + 0.3, g + 0.4]) {
            const pts: number[] = []
            const us = [u0, ...fr.filter((f) => f > u0 && f < u1), u1]
            for (const u of us) { const [x, z] = at(u); pts.push(x, y, z) }
            trails.push({ pts, r: Math.min(1, c[0] + 0.12), g: Math.min(1, c[1] + 0.12), b: Math.min(1, c[2] + 0.12), a: y > g + 1 ? 0.95 : 0.5, width: y > g + 1 ? 2.2 : 1.6, flat: true })
          }
        })
        for (let i = 0; i < 4; i++) {
          const [x, z] = corner(i), c = cols[Math.min(cols.length - 1, Math.floor((fr[i] + 1e-6) * cols.length))]
          trails.push({ pts: [x, g + hgt + 0.3, z, x, g + 0.4, z], r: c[0], g: c[1], b: c[2], a: 0.6, width: 1.4, flat: true })
        }
      }
    }
    for (const u of units) {
      if (inside.has(u.net)) continue
      const info = this.unit.get(u.net)!
      const c = info.color
      // Where it drove in the last 20 s, in the player's colour (fading out)
      {
        const tr = this.scene.tracks.get(u.net)!
        const pts: number[] = [u.x, u.y + 0.5, u.z]
        let moved = 0
        // Trails of the last few seconds, at most ~1.2 km long (fast jets would draw across half the map)
        const jet = isJet(info.model)
        const back = info.air ? (jet ? 5 : 6) : 12
        const maxLen = info.air ? 1200 : 400
        // Points on a fixed time grid (not "now minus k"), so the trail doesn't wriggle as time moves; fine steps keep
        // curves round
        const dt = info.air ? 0.2 : 0.5
        const g0 = Math.floor(t / dt) * dt
        for (let k = 0; k < back / dt; k++) {
          if (!trackAt(tr, g0 - k * dt, q)) break
          const n = pts.length
          const step = Math.hypot(q[0] - pts[n - 3], q[2] - pts[n - 1])
          if (step > (info.air ? 700 * dt : 150)) break // got out of a vehicle: not a drive
          if (moved + step > maxLen) break
          moved += step
          pts.push(q[0], q[1] + 0.5, q[2])
        }
        if (moved > 8) {
          if (info.air) {
            // Aircraft: a soft glow with a bright core
            trails.push({ pts, r: c[0], g: c[1], b: c[2], a: 0.22, width: 6 })
            trails.push({ pts, r: Math.min(1, c[0] + 0.35), g: Math.min(1, c[1] + 0.35), b: Math.min(1, c[2] + 0.35), a: 0.7, width: 1.6 })
          } else trails.push({ pts, r: c[0], g: c[1], b: c[2], a: 0.55, width: 2 })
        }
      }
      if (use3d) {
        const tr = this.scene.tracks.get(u.net)!
        const h = this.heading(u.net, tr, t, [u.x, u.y, u.z])
        // Size on screen: infantry smaller than vehicles, aircraft a bit bigger
        const sc = info.model.startsWith('inf') ? 0.75 : info.air ? 1.15 : 1
        const tur = info.air || info.model.startsWith('inf') ? 0 : this.turret(u.net, t, u.x, u.z, h.yaw)
        // Damage: a squad shows only the soldiers it has left; a vehicle darkens and smokes (grey when hurt,
        // black with flames when badly hurt)
        const hp = this.healthAt(u.net, t)
        let kind = info.model
        if (kind.startsWith('inf') && hp < 1) kind = `inf${Math.max(1, Math.ceil((Number(kind.slice(3)) || 3) * hp - 1e-6))}` as ModelKind
        const dim = kind.startsWith('inf') ? 1 : 0.55 + 0.45 * hp
        if (info.air) {
          // Height line down to the ground and a shadow under it, so how high it flies reads at a glance
          const g = this.map.heightAt(u.x, u.z)
          if (u.y - g > 6) {
            lines.push({ x0: u.x, y0: u.y, z0: u.z, x1: u.x, y1: g, z1: u.z, r: c[0], g: c[1], b: c[2], a: 0.28 })
            marks.push({ x: u.x, y: g + 0.5, z: u.z, r: 0.02, g: 0.03, b: 0.05, a: 0.55, size: 9, shape: 7 })
          }
        }
        models.push({ kind, x: u.x, y: u.y, z: u.z, yaw: h.yaw, pitch: h.pitch, roll: h.roll, r: c[0] * dim, g: c[1] * dim, b: c[2] * dim, scale: sc, turret: tur })
        if (!kind.startsWith('inf') && hp < 0.66 && opts.effects) {
          const bad = hp < 0.33
          for (let k = 0; k < 3; k++) {
            // Puffs rise and fade on a 2 s loop, each unit at its own phase
            const ph = (t * 0.5 + k / 3 + (u.net % 97) / 97) % 1
            const g = bad ? 0.42 : 0.72
            marks.push({ x: u.x + Math.sin(ph * 6 + k) * 1.5, y: u.y + 3 + ph * 18, z: u.z + Math.cos(ph * 5 + k) * 1.5, r: g, g: g, b: g + 0.02, a: (bad ? 0.7 : 0.5) * (1 - ph), size: 22 + ph * 40, shape: 7 })
          }
          if (bad) marks.push({ x: u.x, y: u.y + 2.5, z: u.z, r: 1, g: 0.5 + 0.2 * Math.sin(t * 13 + u.net), b: 0.15, a: 0.95, size: 13, shape: 5 })
        }
        continue
      }
      // 2D: zoomed in, the unit's own game icon; further out, its map symbol by role (like War Thunder's markers)
      const cell = info.icon != null ? this.iconCell?.get(info.icon) : undefined
      const sym = this.iconCell?.get('sym:' + symbolOf(info.model))
      if (cell != null && opts.iconSize) marks.push({ x: u.x, y: u.y, z: u.z, r: c[0], g: c[1], b: c[2], a: 1, size: opts.iconSize, shape: 6, icon: cell })
      else if (sym != null && opts.symbolSize) marks.push({ x: u.x, y: u.y, z: u.z, r: c[0], g: c[1], b: c[2], a: 1, size: opts.symbolSize * (u.air ? 1.15 : 1), shape: 6, icon: sym })
      else marks.push({ x: u.x, y: u.y, z: u.z, r: c[0], g: c[1], b: c[2], a: 1, size: u.air ? 12 : 9, shape: u.air ? 1 : 0 })
    }
    // Supply piles: a pyramid of supply boxes (like the game's icon), bigger at 2,500 / 5,000 / 10,000 kg, with a ring at their resupply range; a blast when destroyed
    const piles: PileAt[] = []
    for (const s of this.scene.supplies ?? []) {
      if (t < s.born) continue
      if (s.end != null && t >= s.end) {
        const age = t - s.end
        if (s.destroyed && opts.effects && age < 1.4) {
          decal(s.x, s.y, s.z, 25, 40, 1, age / 1.4, [1, 0.45, 0.15])
          if (age < 0.3) marks.push({ x: s.x, y: s.y + 2, z: s.z, r: 1, g: 0.8, b: 0.5, a: 1 - age / 0.3, size: 30, shape: 5 })
        }
        if (s.destroyed && opts.effects) decal(s.x, s.y, s.z, 8, 4, 2, Math.min(0.45, age / SCORCH_S), [(s.net * 0.37) % 1, 0, 0])
        continue
      }
      let kg = s.stock[0]?.[1] ?? 0
      for (const [st, v] of s.stock) { if (st > t) break; kg = v }
      if (kg <= 0) continue
      const c = this.playerRgb(s.player)
      const y = Math.max(s.y, this.map.heightAt(s.x, s.z) + 0.2)
      piles.push({ net: s.net, x: s.x, y, z: s.z, kg, player: s.player })
      if (use3d) models.push({ kind: `sup${kg >= 10000 ? 4 : kg >= 5000 ? 3 : kg >= 2500 ? 2 : 1}` as ModelKind, x: s.x, y, z: s.z, yaw: (s.net % 628) / 100, pitch: 0, r: c[0], g: c[1], b: c[2], scale: 0.6 })
      else marks.push({ x: s.x, y, z: s.z, r: c[0], g: c[1], b: c[2], a: 1, size: 10, shape: 4 })
      // Range ring; while units draw from the pile a bright arc sweeps round it
      const used = s.used.some(([a, b]) => t >= a && t < b)
      decal(s.x, y, s.z, SUPPLY_RANGE, 0, 4, used ? ((t * 0.5) % 1) + 0.001 : 0, [c[0] * 0.8 + 0.15, c[1] * 0.8 + 0.15, c[2] * 0.8 + 0.15])
    }
    // Vehicle smoke screens (the smoke ability): a 35 m cloud just in front of the vehicle for 30 s (BA-Units game data,
    // via BA-Briefing; to confirm in our game files)
    if (opts.effects && this.scene.unitSmoke)
      for (const [t0, net] of this.scene.unitSmoke) {
        if (t < t0 || t > t0 + UNIT_SMOKE.s) continue
        const u = this.unit.get(net), tr = this.scene.tracks.get(net)
        if (!u || u.air || u.model.startsWith('inf') || !tr || !trackAt(tr, t0, p)) continue
        let yaw = NaN
        for (const back of [1, 2, 4, 8]) if (trackAt(tr, t0 - back, q) && Math.hypot(p[0] - q[0], p[2] - q[2]) > 2) { yaw = Math.atan2(p[0] - q[0], p[2] - q[2]); break }
        const x = p[0] + (Number.isFinite(yaw) ? Math.sin(yaw) * 7 : 0), z = p[2] + (Number.isFinite(yaw) ? Math.cos(yaw) * 7 : 0)
        const y = this.map.heightAt(x, z)
        for (const [k, h] of [[0, 1], [0.5, 6], [1, 12]])
          decals.push({ x, y: y + h, z, radius: UNIT_SMOKE.r * (1 - k * 0.18), minPx: 0, type: 10, p: (t - t0) / UNIT_SMOKE.s, r: ((net % 97) * 0.618 + k) % 1, g: k, b: 0 })
      }
    // Artillery fire missions on the ground, from the first round fired until about the last one lands
    if (opts.effects)
      for (const m of this.missions) {
        if (t < m.from || t > m.to + 25) continue
        const c = this.unit.get(m.gun)?.color ?? NEUTRAL
        decals.push({ x: m.x, y: this.map.heightAt(m.x, m.z), z: m.z, radius: m.radius, minPx: 10, type: m.type, p: m.k, yaw: m.yaw, r: c[0] * 0.35 + 0.55, g: c[1] * 0.35 + 0.55, b: c[2] * 0.35 + 0.58 })
      }
    // Spawn points are drawn as map pins by ReplayMap (like the game's)
    return { marks, lines, units, models, trails, decals, piles, held }
  }

  private ring(lines: Line[], x: number, y: number, z: number, r: number, cr: number, cg: number, cb: number, a: number): void {
    const n = 24
    for (let i = 0; i < n; i++) {
      const a0 = (i / n) * Math.PI * 2, a1 = ((i + 1) / n) * Math.PI * 2
      lines.push({ x0: x + Math.cos(a0) * r, y0: y + 1, z0: z + Math.sin(a0) * r, x1: x + Math.cos(a1) * r, y1: y + 1, z1: z + Math.sin(a1) * r, r: cr, g: cg, b: cb, a })
    }
  }
}
