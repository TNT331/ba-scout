// Low-poly 3D models for the replay map, built from boxes, cylinders and cones (our own, no model files).
// Model space: +Z is the front, +Y up, X right. Sizes are in metres for a typical vehicle; the renderer
// scales each instance to the unit's real length (game data) and keeps it readable when zoomed out.
// Each vertex has a paint: 0 = player colour, 1 = bright (white), 2 = dark.
import raw from '@shared/game/combat.json'

export type ModelKind =
  | 'infantry' | 'tank' | 'ifv' | 'apc' | 'atgm' | 'recon' | 'drone' | 'truck' | 'sam' | 'shorad' | 'mlrs' | 'mortar' | 'arty'
  | 'heli' | 'attackHeli' | 'jet' | 'bomber' | 'cargoPlane'
  | 'shell' | 'missile' | 'rocket' | 'bomb'

export interface Mesh {
  pos: Float32Array
  nrm: Float32Array
  paint: Float32Array
  /** Longest side, metres (model space), to scale it to the unit's length */
  length: number
  air: boolean
}

class Builder {
  pos: number[] = []
  nrm: number[] = []
  paint: number[] = []
  private tri(a: number[], b: number[], c: number[], p: number): void {
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2]
    const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2]
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx
    const l = Math.hypot(nx, ny, nz) || 1
    nx /= l; ny /= l; nz /= l
    for (const v of [a, b, c]) {
      this.pos.push(v[0], v[1], v[2])
      this.nrm.push(nx, ny, nz)
      this.paint.push(p)
    }
  }
  /** Box centred at (x, y, z) with size (w, h, d); optional tilt (radians, nose up) and yaw */
  box(x: number, y: number, z: number, w: number, h: number, d: number, p = 0, tilt = 0, yaw = 0): void {
    const ct = Math.cos(tilt), st = Math.sin(tilt), cy = Math.cos(yaw), sy = Math.sin(yaw)
    const v = (sx: number, sy2: number, sz: number): number[] => {
      let lx = (sx * w) / 2, ly = (sy2 * h) / 2, lz = (sz * d) / 2
      const ty = ly * ct + lz * st, tz = -ly * st + lz * ct
      ly = ty; lz = tz
      return [x + lx * cy + lz * sy, y + ly, z - lx * sy + lz * cy]
    }
    const c = [v(-1, -1, -1), v(1, -1, -1), v(1, 1, -1), v(-1, 1, -1), v(-1, -1, 1), v(1, -1, 1), v(1, 1, 1), v(-1, 1, 1)]
    const f = (a: number, b: number, cc: number, d2: number): void => { this.tri(c[a], c[b], c[cc], p); this.tri(c[a], c[cc], c[d2], p) }
    f(4, 5, 6, 7); f(1, 0, 3, 2); f(5, 1, 2, 6); f(0, 4, 7, 3); f(7, 6, 2, 3); f(0, 1, 5, 4)
  }
  /** Cylinder along Z (or tilted up by `tilt`), radius r, from z0 to z1 */
  tube(x: number, y: number, z0: number, z1: number, r: number, p = 0, tilt = 0, sides = 8, r1 = r): void {
    const ct = Math.cos(tilt), st = Math.sin(tilt)
    const at = (a: number, zz: number, rr: number): number[] => {
      const lx = Math.cos(a) * rr, ly = Math.sin(a) * rr
      return [x + lx, y + ly * ct + zz * st, ly * -st + zz * ct]
    }
    for (let i = 0; i < sides; i++) {
      const a0 = (i / sides) * Math.PI * 2, a1 = ((i + 1) / sides) * Math.PI * 2
      const p00 = at(a0, z0, r), p01 = at(a1, z0, r), p10 = at(a0, z1, r1), p11 = at(a1, z1, r1)
      this.tri(p00, p01, p11, p); this.tri(p00, p11, p10, p)
      if (r1 > 0) this.tri(at(0, z1, 0), p10, p11, p)
      this.tri(at(0, z0, 0), p01, p00, p)
    }
  }
  /** Flat wing: a thin triangle/trapezoid from root chord to tip */
  wing(z: number, y: number, rootLen: number, span: number, sweep: number, tipLen: number, p = 0, t = 0.25): void {
    for (const s of [-1, 1]) {
      const a = [0, y, z + rootLen / 2], b = [0, y, z - rootLen / 2]
      const c = [s * span, y, z - rootLen / 2 - sweep], d = [s * span, y, z - rootLen / 2 - sweep + tipLen]
      for (const off of [t / 2, -t / 2]) {
        const up = (q: number[]): number[] => [q[0], q[1] + off, q[2]]
        this.tri(up(a), up(d), up(c), p)
        this.tri(up(a), up(c), up(b), p)
      }
    }
  }
  done(air: boolean): Mesh {
    let len = 0
    for (let i = 2; i < this.pos.length; i += 3) len = Math.max(len, Math.abs(this.pos[i]) * 2)
    return { pos: new Float32Array(this.pos), nrm: new Float32Array(this.nrm), paint: new Float32Array(this.paint), length: len || 1, air }
  }
}

function make(kind: ModelKind): Mesh {
  const b = new Builder()
  switch (kind) {
    case 'infantry':
      for (const [x, z] of [[0, 1.2], [-1.3, -0.8], [1.3, -0.8]]) { b.box(x, 0.9, z, 0.7, 1.8, 0.5, 0); b.box(x, 1.95, z, 0.45, 0.4, 0.45, 1) }
      return b.done(false)
    case 'tank':
      b.box(0, 0.75, 0, 3.4, 1.2, 7, 0); b.box(0, 0.35, 0, 3.6, 0.5, 6.6, 2)
      b.box(0, 1.65, -0.6, 2.4, 0.7, 3, 0); b.tube(0, 1.7, 0.8, 5.4, 0.16, 1)
      return b.done(false)
    case 'ifv':
      b.box(0, 1.0, 0, 3.2, 1.6, 6.6, 0); b.box(0, 0.35, 0, 3.3, 0.5, 6.2, 2)
      b.box(0, 2.1, 0.2, 1.6, 0.6, 1.8, 0); b.tube(0, 2.15, 1.0, 3.3, 0.09, 1); b.box(0.95, 2.2, 0.0, 0.4, 0.4, 1.4, 1)
      return b.done(false)
    case 'apc':
      b.box(0, 1.1, 0, 2.9, 1.8, 7.4, 0, 0.0); b.box(0, 0.3, 0, 3.0, 0.4, 6.8, 2); b.box(0, 2.15, 0.6, 0.9, 0.35, 0.9, 1)
      return b.done(false)
    case 'atgm':
      b.box(0, 0.8, 0, 2.3, 1.2, 4.8, 0); b.box(0, 1.65, -0.4, 0.2, 0.6, 0.2, 2); b.tube(-0.25, 2.0, -0.6, 1.2, 0.14, 1); b.tube(0.25, 2.0, -0.6, 1.2, 0.14, 1)
      return b.done(false)
    case 'recon':
      b.box(0, 0.8, 0, 2.4, 1.2, 5.2, 0); b.box(0, 1.9, -0.8, 0.15, 1.2, 0.15, 2); b.tube(-0.18, 2.55, -1.0, -0.4, 0.13, 1); b.tube(0.18, 2.55, -1.0, -0.4, 0.13, 1)
      return b.done(false)
    case 'drone':
      b.tube(0, 0, -2.5, 2.5, 0.35, 0, 0, 6, 0.2); b.wing(0.4, 0, 1.2, 6, 0.2, 0.8, 0, 0.12); b.box(0, 0.5, -2.2, 0.08, 0.8, 0.6, 0)
      return b.done(true)
    case 'truck':
      b.box(0, 0.6, 0, 2.5, 0.5, 7.5, 2); b.box(0, 1.5, 2.6, 2.4, 1.6, 1.9, 0); b.box(0, 1.75, -1.0, 2.5, 2.0, 4.8, 1)
      return b.done(false)
    case 'sam':
      b.box(0, 0.9, 0, 3, 1.3, 8, 0); b.box(0, 1.8, -0.5, 2.2, 0.5, 2.4, 2)
      b.tube(-0.55, 2.4, -1.5, 3.0, 0.32, 1, 0.75); b.tube(0.55, 2.4, -1.5, 3.0, 0.32, 1, 0.75); b.box(0, 2.8, -3.3, 2.2, 1.6, 0.15, 2, 0.25)
      return b.done(false)
    case 'shorad':
      b.box(0, 0.9, 0, 3.1, 1.4, 6.6, 0); b.box(0, 2.0, -0.2, 1.9, 0.8, 2.2, 0)
      b.box(-1.35, 2.3, 0.4, 0.5, 0.5, 1.6, 1, 0.5); b.box(1.35, 2.3, 0.4, 0.5, 0.5, 1.6, 1, 0.5); b.box(0, 3.0, -1.0, 1.4, 0.9, 0.12, 2)
      return b.done(false)
    case 'mlrs':
      b.box(0, 0.7, 0, 2.6, 0.6, 7.6, 2); b.box(0, 1.6, 2.7, 2.5, 1.6, 1.8, 0); b.box(0, 2.0, -1.2, 2.3, 1.1, 4.8, 0, 0.3); b.box(0, 2.85, 1.0, 2.1, 0.75, 0.05, 1, 0.3)
      return b.done(false)
    case 'mortar':
      b.box(0, 0.9, 0, 2.8, 1.5, 5.8, 0); b.box(0, 1.8, -0.4, 1.0, 0.3, 1.0, 2); b.tube(0, 1.9, 0, 2.2, 0.2, 1, 1.05)
      return b.done(false)
    case 'arty':
      b.box(0, 0.75, 0, 3.3, 1.2, 7.2, 0); b.box(0, 0.35, 0, 3.4, 0.5, 6.8, 2); b.box(0, 1.85, -1.4, 2.8, 1.2, 3.6, 0); b.tube(0, 2.0, 0.4, 6.4, 0.18, 1, 0.22)
      return b.done(false)
    case 'heli':
      b.tube(0, 0, -1.0, 3.0, 1.0, 0, 0, 8, 0.5); b.tube(0, 0.3, -7.5, -1.0, 0.25, 0); b.box(0, 0.9, -7.3, 0.12, 1.4, 0.8, 0)
      b.box(0, 1.25, 0.5, 0.4, 0.15, 13, 1, 0, 0.7); b.box(0, 1.25, 0.5, 0.4, 0.15, 13, 1, 0, -0.85)
      return b.done(true)
    case 'attackHeli':
      b.tube(0, 0, -1.2, 3.4, 0.7, 0, 0, 8, 0.3); b.tube(0, 0.25, -8, -1.2, 0.22, 0); b.box(0, 0.9, -7.8, 0.12, 1.4, 0.8, 0)
      b.box(0, -0.2, 0.2, 4.2, 0.12, 0.9, 0); b.tube(-1.9, -0.45, -0.4, 0.9, 0.22, 1); b.tube(1.9, -0.45, -0.4, 0.9, 0.22, 1)
      b.box(0, 1.1, 0.4, 0.35, 0.12, 13, 1, 0, 0.8); b.box(0, 1.1, 0.4, 0.35, 0.12, 13, 1, 0, -0.75)
      return b.done(true)
    case 'jet':
      b.tube(0, 0, -7.5, 7.5, 0.8, 0, 0, 8, 0.15); b.wing(-1.5, 0, 6, 5.5, 3, 1.2, 0); b.wing(-6.3, 0, 2, 2.6, 1, 0.8, 0, 0.18); b.box(0, 1.5, -5.8, 0.15, 2.4, 2.4, 0, 0.5)
      return b.done(true)
    case 'bomber':
      b.tube(0, 0, -20, 20, 1.6, 0, 0, 10, 0.35); b.wing(1, 0, 10, 22, 9, 2.5, 0, 0.4)
      for (const x of [-12, -6.5, 6.5, 12]) b.tube(x, -0.7, -2.5 - Math.abs(x) * 0.4, 1.5 - Math.abs(x) * 0.4, 0.6, 1)
      b.box(0, 3.2, -17, 0.25, 5, 4.5, 0, 0.45)
      return b.done(true)
    case 'cargoPlane':
      b.tube(0, 0, -17, 17, 2.4, 0, 0, 10, 0.6); b.wing(1, 1.7, 6, 20, 2, 3, 0, 0.4)
      for (const x of [-11, -5.5, 5.5, 11]) b.tube(x, 1.0, -1, 3, 0.7, 1)
      b.box(0, 4.0, -15, 0.3, 6, 4.5, 0, 0.4)
      return b.done(true)
    case 'shell':
      b.tube(0, 0, -0.6, 0.35, 0.12, 1, 0, 6); b.tube(0, 0, 0.35, 0.65, 0.12, 1, 0, 6, 0)
      return b.done(true)
    case 'rocket':
      b.tube(0, 0, -1.2, 0.9, 0.1, 1, 0, 6); b.tube(0, 0, 0.9, 1.3, 0.1, 1, 0, 6, 0)
      return b.done(true)
    case 'missile':
      b.tube(0, 0, -1.6, 1.2, 0.15, 1, 0, 6); b.tube(0, 0, 1.2, 1.7, 0.15, 1, 0, 6, 0)
      b.box(0, 0, -1.4, 0.9, 0.04, 0.4, 1); b.box(0, 0, -1.4, 0.04, 0.9, 0.4, 1)
      return b.done(true)
    case 'bomb':
      b.tube(0, 0, -1.4, 0.9, 0.32, 1, 0, 8); b.tube(0, 0, 0.9, 1.5, 0.32, 1, 0, 8, 0)
      b.box(0, 0, -1.25, 1.0, 0.05, 0.5, 1); b.box(0, 0, -1.25, 0.05, 1.0, 0.5, 1)
      return b.done(true)
  }
}

const cache = new Map<ModelKind, Mesh>()
export function mesh(kind: ModelKind): Mesh {
  let m = cache.get(kind)
  if (!m) cache.set(kind, (m = make(kind)))
  return m
}

const DB = raw as unknown as { units: Record<string, (string | number)[]> }
/** Which model a unit uses, from its category and role in the game data; and its real length (m) */
export function modelOf(unitId: number): { kind: ModelKind; length: number } {
  const u = DB.units[String(unitId)]
  if (!u) return { kind: 'apc', length: 6 }
  const cat = Number(u[7]), role = Number(u[8]), len = Number(u[2]) || 6
  const k = ((): ModelKind => {
    if (cat === 1) return 'infantry'
    if (cat === 0) return role === 10 ? 'ifv' : role === 11 ? 'tank' : role === 12 ? 'apc' : role === 100 ? 'drone' : role >= 30 && role < 40 ? 'infantry' : 'recon'
    if (cat === 2) return role === 11 ? 'tank' : role === 10 ? 'ifv' : role === 13 ? 'atgm' : role === 133 ? 'arty' : 'apc'
    if (cat === 3) return role === 14 ? 'truck' : role === 15 ? 'sam' : role === 16 ? 'shorad' : role === 130 || role === 132 ? 'mlrs' : role === 131 ? 'mortar' : 'arty'
    if (cat === 5) return role === 70 || role === 73 ? 'attackHeli' : 'heli'
    if (cat === 6) return role === 162 ? 'bomber' : role === 163 ? 'cargoPlane' : 'jet'
    return 'truck'
  })()
  return { kind: k, length: k === 'infantry' ? 4 : len }
}

const ALL: ModelKind[] = ['infantry', 'tank', 'ifv', 'apc', 'atgm', 'recon', 'drone', 'truck', 'sam', 'shorad', 'mlrs', 'mortar', 'arty', 'heli', 'attackHeli', 'jet', 'bomber', 'cargoPlane', 'shell', 'missile', 'rocket', 'bomb']
/** Every model for the renderer: accent 1 = bright part, -1 = dark part, 0 = player colour */
export const MODELS = Object.fromEntries(
  ALL.map((k) => {
    const m = mesh(k)
    return [k, { pos: m.pos, nrm: m.nrm, accent: m.paint.map((p) => (p === 1 ? 1 : p === 2 ? -1 : 0)), length: m.length }]
  })
) as Record<ModelKind, { pos: Float32Array; nrm: Float32Array; accent: Float32Array; length: number }>
