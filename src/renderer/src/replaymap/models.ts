// Low-poly 3D models for the replay map, built from boxes, cylinders and cones (our own, no model files).
// Model space: +Z is the front, +Y up, X right. Sizes are in metres for a typical vehicle; the renderer
// scales each instance to the unit's real length (game data) and keeps it readable when zoomed out.
// Each vertex has a paint: 0 = player colour, 1 = bright (white), 2 = dark.
import raw from '@shared/game/combat.json'

export type ModelKind =
  | 'infantry' | 'tank' | 'ifv' | 'apc' | 'atgm' | 'recon' | 'drone' | 'truck' | 'sam' | 'shorad' | 'mlrs' | 'mortar' | 'arty'
  | 'heli' | 'attackHeli' | 'jet' | 'bomber' | 'cargoPlane'
  | 'shell' | 'missile' | 'rocket' | 'bomb'
  /** Infantry squad with this many members */
  | `inf${number}`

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
  /** Cylinder across the model (along X): a wheel or an axle */
  axle(x: number, y: number, z: number, r: number, w: number, p = 2, sides = 10): void {
    for (let i = 0; i < sides; i++) {
      const a0 = (i / sides) * Math.PI * 2, a1 = ((i + 1) / sides) * Math.PI * 2
      const pt = (a: number, dx: number): number[] => [x + dx, y + Math.sin(a) * r, z + Math.cos(a) * r]
      const l0 = pt(a0, -w / 2), l1 = pt(a1, -w / 2), r0 = pt(a0, w / 2), r1 = pt(a1, w / 2)
      this.tri(l0, l1, r1, p); this.tri(l0, r1, r0, p)
      this.tri([x - w / 2, y, z], l1, l0, p); this.tri([x + w / 2, y, z], r0, r1, p)
    }
  }
  /** Hull with a sloped front and back (glacis): the top is shorter than the bottom by `front` and `back` metres */
  hull(x: number, y: number, z: number, w: number, h: number, d: number, p: number, front: number, back: number): void {
    const hw = w / 2, hh = h / 2, hd = d / 2
    const b0 = [[-hw, -hh, -hd], [hw, -hh, -hd], [hw, -hh, hd], [-hw, -hh, hd]].map((v) => [x + v[0], y + v[1], z + v[2]])
    const t0 = [[-hw, hh, -hd + back], [hw, hh, -hd + back], [hw, hh, hd - front], [-hw, hh, hd - front]].map((v) => [x + v[0], y + v[1], z + v[2]])
    const q = (a: number[], bb: number[], c: number[], dd: number[]): void => { this.tri(a, bb, c, p); this.tri(a, c, dd, p) }
    q(t0[0], t0[3], t0[2], t0[1]); q(b0[0], b0[1], b0[2], b0[3])
    q(b0[3], b0[2], t0[2], t0[3]); q(b0[1], b0[0], t0[0], t0[1])
    q(b0[0], b0[3], t0[3], t0[0]); q(b0[2], b0[1], t0[1], t0[2])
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

/** Road wheels / tyres: dark cylinders across the hull (along X) */
function wheels(b: Builder, n: number, len: number, y: number, r: number, halfW: number, w = 0.45): void {
  for (let i = 0; i < n; i++) {
    const z = -len / 2 + (len / (n - 1 || 1)) * i
    for (const sx of [-1, 1]) b.axle(sx * halfW, y, z, r, w, 2)
  }
}
/** Tank / IFV tracks: a dark belt each side with a sloped front */
function tracks(b: Builder, len: number, halfW: number, h = 0.95, w = 0.62): void {
  for (const sx of [-1, 1]) {
    b.box(sx * halfW, h / 2, 0, w, h, len * 0.86, 2)
    b.box(sx * halfW, h * 0.45, len * 0.45, w, h * 0.7, len * 0.1, 2, -0.5)
    b.box(sx * halfW, h * 0.45, -len * 0.45, w, h * 0.7, len * 0.1, 2, 0.5)
  }
}
/** One soldier: legs, body in the player's colour, head and rifle */
function soldier(b: Builder, x: number, z: number, yaw = 0): void {
  b.box(x, 0.45, z, 0.42, 0.9, 0.3, 2, 0, yaw)
  b.box(x, 1.2, z, 0.55, 0.75, 0.35, 0, 0, yaw)
  b.box(x, 1.75, z, 0.32, 0.32, 0.32, 1, 0, yaw)
  b.box(x + 0.3, 1.25, z + 0.35, 0.08, 0.08, 0.9, 2, 0.15, yaw)
}

function make(kind: ModelKind): Mesh {
  const b = new Builder()
  if (kind.startsWith('inf')) {
    // A squad: one figure per member, in a loose wedge (leader in front), 2.2 m apart
    const n = Math.max(1, Math.min(16, Number(kind.slice(3)) || 3))
    const rows: number[] = []
    let left = n, row = 1
    while (left > 0) { const k = Math.min(left, row === 1 ? 1 : row === 2 ? 2 : 4); rows.push(k); left -= k; row++ }
    let z = ((rows.length - 1) * 2.2) / 2
    for (const k of rows) {
      for (let i = 0; i < k; i++) soldier(b, (i - (k - 1) / 2) * 2.2, z + (i % 2 ? -0.5 : 0))
      z -= 2.2
    }
    return b.done(false)
  }
  switch (kind) {
    case 'tank':
      tracks(b, 7.2, 1.5)
      b.hull(0, 0.95, 0, 2.6, 0.75, 6.8, 0, 1.6, 0.7)
      b.box(0, 0.9, -3.3, 2.4, 0.35, 0.3, 2)
      b.hull(0, 1.65, -0.5, 2.3, 0.6, 3.0, 0, 0.9, 0.5)
      b.box(0, 2.1, -1.2, 0.7, 0.25, 0.7, 2)
      b.tube(0, 1.75, 1.0, 5.8, 0.13, 0); b.tube(0, 1.75, 4.2, 4.8, 0.2, 2)
      return b.done(false)
    case 'ifv':
      tracks(b, 6.4, 1.4, 0.9)
      b.hull(0, 1.2, 0, 2.6, 1.2, 6.4, 0, 1.4, 0.4)
      b.hull(0, 2.05, 0.3, 1.5, 0.5, 1.8, 0, 0.5, 0.3)
      b.tube(0, 2.1, 1.0, 3.6, 0.07, 2)
      b.box(0.95, 2.15, 0.1, 0.4, 0.4, 1.3, 1)
      b.box(0, 1.85, -3.2, 2.2, 0.9, 0.12, 2)
      return b.done(false)
    case 'apc':
      wheels(b, 4, 5.6, 0.55, 0.55, 1.3)
      b.hull(0, 1.35, 0, 2.6, 1.4, 7.2, 0, 1.8, 0.4)
      b.box(0, 2.2, 0.6, 0.9, 0.35, 0.9, 0); b.tube(0, 2.25, 1.0, 2.2, 0.06, 2)
      return b.done(false)
    case 'atgm':
      wheels(b, 2, 3.0, 0.45, 0.45, 1.0, 0.35)
      b.hull(0, 1.05, 0, 2.1, 0.9, 4.8, 0, 1.2, 0.3)
      b.box(0, 1.75, 0.6, 1.9, 0.5, 1.2, 2)
      b.box(0, 1.8, -0.6, 0.18, 0.7, 0.18, 2)
      b.tube(-0.24, 2.2, -0.9, 0.9, 0.14, 1); b.tube(0.24, 2.2, -0.9, 0.9, 0.14, 1)
      return b.done(false)
    case 'recon':
      wheels(b, 2, 3.2, 0.45, 0.45, 1.05, 0.35)
      b.hull(0, 1.05, 0, 2.2, 0.9, 5.0, 0, 1.3, 0.3)
      b.box(0, 1.75, 0.4, 1.9, 0.5, 1.4, 2)
      b.box(0, 2.3, -0.9, 0.12, 1.4, 0.12, 2)
      b.tube(-0.16, 3.05, -1.1, -0.5, 0.12, 1); b.tube(0.16, 3.05, -1.1, -0.5, 0.12, 1)
      return b.done(false)
    case 'drone':
      b.tube(0, 0, -2.8, 2.6, 0.35, 0, 0, 8, 0.15); b.wing(0.3, 0.1, 1.0, 7, 0.3, 0.6, 0, 0.1)
      b.wing(-2.4, 0.1, 0.5, 1.2, 0.2, 0.4, 0, 0.08); b.box(0, 0.45, -2.5, 0.06, 0.8, 0.5, 0, 0.6)
      return b.done(true)
    case 'truck':
      wheels(b, 3, 5.0, 0.55, 0.55, 1.05)
      b.box(0, 0.95, 0, 2.3, 0.35, 7.4, 2)
      b.hull(0, 1.75, 2.7, 2.4, 1.6, 1.9, 0, 0.6, 0.2)
      b.box(0, 1.25, 2.7, 2.42, 0.2, 1.9, 2)
      b.box(0, 2.05, -1.0, 2.45, 1.85, 4.8, 1)
      b.box(0, 3.0, -1.0, 2.3, 0.1, 4.6, 0)
      return b.done(false)
    case 'sam':
      wheels(b, 4, 6.2, 0.55, 0.55, 1.25)
      b.box(0, 1.15, 0, 2.6, 0.9, 8.2, 0); b.hull(0, 1.95, 3.1, 2.5, 1.1, 1.9, 0, 0.6, 0.2)
      b.box(0, 1.85, -0.8, 2.0, 0.4, 2.2, 2)
      b.tube(-0.55, 2.6, -2.2, 2.6, 0.34, 1, 0.8); b.tube(0.55, 2.6, -2.2, 2.6, 0.34, 1, 0.8)
      b.box(0, 3.1, -3.6, 1.8, 1.6, 0.12, 2, 0.25)
      return b.done(false)
    case 'shorad':
      tracks(b, 6.4, 1.4, 0.9)
      b.hull(0, 1.2, 0, 2.6, 1.1, 6.4, 0, 1.2, 0.4)
      b.box(0, 2.15, -0.2, 1.8, 0.8, 2.1, 0)
      b.box(-1.25, 2.4, 0.3, 0.5, 0.5, 1.5, 1, 0.55); b.box(1.25, 2.4, 0.3, 0.5, 0.5, 1.5, 1, 0.55)
      b.tube(-0.35, 2.4, 0.9, 2.4, 0.05, 2, 0.4); b.tube(0.35, 2.4, 0.9, 2.4, 0.05, 2, 0.4)
      b.box(0, 3.15, -1.0, 1.4, 0.9, 0.1, 2)
      return b.done(false)
    case 'mlrs':
      wheels(b, 3, 5.2, 0.55, 0.55, 1.1)
      b.box(0, 0.95, 0, 2.3, 0.35, 7.6, 2); b.hull(0, 1.75, 2.8, 2.4, 1.5, 1.8, 0, 0.6, 0.2)
      b.box(0, 2.1, -1.3, 2.2, 1.1, 4.6, 0, 0.32)
      b.box(0, 2.95, 0.85, 2.0, 0.85, 0.06, 1, 0.32)
      return b.done(false)
    case 'mortar':
      tracks(b, 5.6, 1.3, 0.8)
      b.box(0, 1.25, 0, 2.4, 1.2, 5.8, 0)
      b.box(0, 1.95, -0.4, 1.4, 0.25, 1.6, 2)
      b.tube(0, 2.1, 0, 2.0, 0.2, 1, 1.0)
      return b.done(false)
    case 'arty':
      tracks(b, 7.0, 1.5)
      b.hull(0, 1.0, 0, 2.6, 0.8, 7.0, 0, 1.4, 0.4)
      b.hull(0, 2.0, -1.2, 2.8, 1.3, 3.6, 0, 0.8, 0.6)
      b.tube(0, 2.25, 0.6, 7.2, 0.17, 0, 0.2); b.tube(0, 2.25, 6.4, 7.0, 0.24, 2, 0.2)
      return b.done(false)
    case 'heli':
      b.tube(0, 0, -1.2, 3.2, 1.05, 0, 0, 10, 0.45)
      b.box(0, 0.25, 2.6, 1.3, 0.7, 0.9, 1, -0.3)
      b.tube(0, 0.35, -7.8, -1.2, 0.26, 0, 0, 6, 0.15); b.box(0, 0.95, -7.6, 0.1, 1.5, 0.9, 0, -0.3)
      b.box(0.25, 0.9, -7.7, 0.04, 1.6, 0.18, 2)
      for (const a of [0.4, 1.97, 3.54, 5.11]) b.box(0, 1.3, 0.2, 0.45, 0.06, 7, 1, 0, a)
      b.box(0, 1.15, 0.2, 0.5, 0.35, 0.5, 2)
      for (const sx of [-1, 1]) b.box(sx * 0.9, -1.05, 0.6, 0.12, 0.12, 4.2, 2)
      return b.done(true)
    case 'attackHeli':
      b.tube(0, 0, -1.4, 3.6, 0.72, 0, 0, 8, 0.25)
      b.box(0, 0.45, 2.2, 0.7, 0.6, 1.0, 1, -0.25); b.box(0, 0.6, 0.9, 0.75, 0.55, 1.0, 1, -0.2)
      b.tube(0, 0.3, -8.2, -1.4, 0.22, 0, 0, 6, 0.12); b.box(0, 0.95, -8, 0.1, 1.5, 0.9, 0, -0.3)
      b.box(0, -0.15, 0.1, 4.4, 0.12, 0.9, 0)
      for (const sx of [-1, 1]) { b.tube(sx * 1.6, -0.45, -0.5, 1.0, 0.2, 1); b.tube(sx * 2.15, -0.45, -0.4, 0.8, 0.16, 1) }
      for (const a of [0.2, 1.77, 3.34, 4.91]) b.box(0, 1.1, 0.4, 0.4, 0.05, 7, 1, 0, a)
      b.tube(0, -0.7, 2.6, 3.6, 0.06, 2, -0.1)
      return b.done(true)
    case 'jet':
      b.tube(0, 0, -7.5, 6.5, 0.8, 0, 0, 10, 0.5); b.tube(0, 0, 6.5, 8.5, 0.5, 0, 0, 10, 0)
      b.box(0, 0.75, 3.6, 0.7, 0.55, 2.6, 1, -0.05)
      b.wing(-1.2, 0, 6, 5.8, 3.2, 1.2, 0)
      b.wing(-6.4, 0.1, 2.2, 2.8, 1.1, 0.9, 0, 0.18)
      b.box(0, 1.6, -5.8, 0.15, 2.5, 2.6, 0, 0.55)
      b.tube(0, 0, -8.3, -7.5, 0.55, 2)
      return b.done(true)
    case 'bomber':
      b.tube(0, 0, -21, 18, 1.7, 0, 0, 12, 0.6); b.tube(0, 0, 18, 22, 0.6, 0, 0, 12, 0)
      b.box(0, 1.3, 15.5, 1.6, 0.8, 3, 1)
      b.wing(1, 0, 11, 23, 9, 2.5, 0, 0.45)
      for (const x of [-13, -7, 7, 13]) b.tube(x, -0.8, -3 - Math.abs(x) * 0.4, 1.8 - Math.abs(x) * 0.4, 0.62, 1)
      b.wing(-18.5, 0.3, 4, 7, 2, 1.6, 0, 0.25)
      b.box(0, 3.4, -17.5, 0.25, 5.2, 4.6, 0, 0.45)
      return b.done(true)
    case 'cargoPlane':
      b.tube(0, 0, -16, 16, 2.4, 0, 0, 12, 0.9); b.tube(0, 0, 16, 18, 0.9, 0, 0, 12, 0)
      b.box(0, 1.4, 15, 2.0, 0.8, 1.6, 1)
      b.wing(1, 1.8, 6, 20, 2, 3.4, 0, 0.45)
      for (const x of [-11, -5.5, 5.5, 11]) b.tube(x, 1.0, -1.2, 3.2, 0.72, 1)
      b.wing(-14.5, 2.2, 3, 7, 1.2, 1.8, 0, 0.25)
      b.box(0, 4.2, -14, 0.3, 6.2, 4.8, 0, 0.4)
      return b.done(true)
    case 'shell':
      b.tube(0, 0, -0.6, 0.35, 0.12, 1, 0, 6); b.tube(0, 0, 0.35, 0.65, 0.12, 1, 0, 6, 0)
      return b.done(true)
    case 'rocket':
      b.tube(0, 0, -1.2, 0.9, 0.1, 1, 0, 6); b.tube(0, 0, 0.9, 1.3, 0.1, 1, 0, 6, 0)
      b.box(0, 0, -1.1, 0.5, 0.03, 0.25, 1); b.box(0, 0, -1.1, 0.03, 0.5, 0.25, 1)
      return b.done(true)
    case 'missile':
      b.tube(0, 0, -1.6, 1.2, 0.15, 1, 0, 8); b.tube(0, 0, 1.2, 1.7, 0.15, 1, 0, 8, 0)
      b.box(0, 0, -1.4, 0.9, 0.04, 0.4, 1); b.box(0, 0, -1.4, 0.04, 0.9, 0.4, 1)
      b.box(0, 0, 0.4, 0.5, 0.03, 0.3, 1); b.box(0, 0, 0.4, 0.03, 0.5, 0.3, 1)
      return b.done(true)
    case 'bomb':
      b.tube(0, 0, -1.4, 0.9, 0.32, 1, 0, 8); b.tube(0, 0, 0.9, 1.5, 0.32, 1, 0, 8, 0)
      b.box(0, 0, -1.25, 1.0, 0.05, 0.5, 1); b.box(0, 0, -1.25, 0.05, 1.0, 0.5, 1)
      return b.done(true)
  }
  b.box(0, 1, 0, 2.5, 1.5, 6, 0)
  return b.done(false)
}

const cache = new Map<ModelKind, Mesh>()
export function mesh(kind: ModelKind): Mesh {
  let m = cache.get(kind)
  if (!m) cache.set(kind, (m = make(kind)))
  return m
}

const DB = raw as unknown as { units: Record<string, (string | number)[]>; squad: Record<string, number[][]> }
/** Members in an infantry squad (game data: one entry per soldier); 3 if unknown */
export function squadSize(unitId: number): number {
  const n = DB.squad?.[String(unitId)]?.length
  return n && n > 0 ? Math.min(16, n) : 3
}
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
  return { kind: k === 'infantry' ? (`inf${squadSize(unitId)}` as ModelKind) : k, length: k === 'infantry' ? 4 : len }
}

const ALL: ModelKind[] = ['tank', 'ifv', 'apc', 'atgm', 'recon', 'drone', 'truck', 'sam', 'shorad', 'mlrs', 'mortar', 'arty', 'heli', 'attackHeli', 'jet', 'bomber', 'cargoPlane', 'shell', 'missile', 'rocket', 'bomb']
export interface RenderMesh { pos: Float32Array; nrm: Float32Array; accent: Float32Array; length: number }
/** A model for the renderer: accent 1 = bright part, -1 = dark part, 0 = player colour */
export function renderMesh(k: ModelKind): RenderMesh {
  const m = mesh(k)
  return { pos: m.pos, nrm: m.nrm, accent: m.paint.map((p) => (p === 1 ? 1 : p === 2 ? -1 : 0)), length: m.length }
}
/** The vehicle, aircraft and shell models (squads are made when first needed) */
export const MODELS = Object.fromEntries(ALL.map((k) => [k, renderMesh(k)])) as Record<string, RenderMesh>
