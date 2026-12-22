// Low-poly 3D models for the replay map, built from boxes, cylinders and cones (our own, no model files).
// Model space: +Z is the front, +Y up, X right. Sizes are in metres for a typical vehicle; the renderer
// scales each instance to the unit's real length (game data) and keeps it readable when zoomed out.
// Each vertex has a paint: 0 = player colour, 3 = darker player colour, 1 = bright, 2 = dark, 4/5 = ground shadow (centre/rim).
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

type V3 = number[]
/** Lofted section: [z, width, height, centre y, corner roundness 0..1] */
type Sec = number[]

class Builder {
  pos: number[] = []
  nrm: number[] = []
  paint: number[] = []
  private start = 0
  /** Triangle; the normal points away from `ref` (a point inside the part) */
  private tri(a: V3, b: V3, c: V3, p: number, ref: V3): void {
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2]
    const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2]
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx
    const l = Math.hypot(nx, ny, nz)
    if (l < 1e-9) return
    nx /= l; ny /= l; nz /= l
    const cx = (a[0] + b[0] + c[0]) / 3 - ref[0], cy = (a[1] + b[1] + c[1]) / 3 - ref[1], cz = (a[2] + b[2] + c[2]) / 3 - ref[2]
    if (nx * cx + ny * cy + nz * cz < 0) { nx = -nx; ny = -ny; nz = -nz }
    for (const v of [a, b, c]) { this.pos.push(v[0], v[1], v[2]); this.nrm.push(nx, ny, nz); this.paint.push(p) }
  }
  private begin(): void { this.start = this.pos.length / 3 }
  /** Smooth shading across the part's faces that meet at under ~50°; sharper edges stay crisp */
  private smooth(): void {
    const s = this.start, e = this.pos.length / 3, P = this.pos, N = this.nrm
    const groups = new Map<string, number[]>()
    for (let i = s; i < e; i++) {
      const k = `${Math.round(P[i * 3] * 500)},${Math.round(P[i * 3 + 1] * 500)},${Math.round(P[i * 3 + 2] * 500)}`
      const g = groups.get(k)
      if (g) g.push(i)
      else groups.set(k, [i])
    }
    const out = N.slice(s * 3, e * 3)
    for (const g of groups.values()) {
      if (g.length < 2) continue
      for (const i of g) {
        let x = 0, y = 0, z = 0
        for (const j of g) {
          const d = N[i * 3] * N[j * 3] + N[i * 3 + 1] * N[j * 3 + 1] + N[i * 3 + 2] * N[j * 3 + 2]
          if (d > 0.64) { x += N[j * 3]; y += N[j * 3 + 1]; z += N[j * 3 + 2] }
        }
        const l = Math.hypot(x, y, z) || 1
        out[(i - s) * 3] = x / l; out[(i - s) * 3 + 1] = y / l; out[(i - s) * 3 + 2] = z / l
      }
    }
    for (let i = 0; i < out.length; i++) N[s * 3 + i] = out[i]
  }
  /** Soft round shadow on the ground (drawn first, see-through at the rim) */
  shadow(rx: number, rz: number, y = 0.22): void {
    const n = 18
    for (let i = 0; i < n; i++) {
      const a0 = (i / n) * Math.PI * 2, a1 = ((i + 1) / n) * Math.PI * 2
      this.pos.push(0, y, 0, Math.cos(a0) * rx, y, Math.sin(a0) * rz, Math.cos(a1) * rx, y, Math.sin(a1) * rz)
      for (let k = 0; k < 3; k++) this.nrm.push(0, 1, 0)
      this.paint.push(4, 5, 5)
    }
  }
  /** Box centred at (x, y, z) with size (w, h, d); optional tilt (radians, nose up) and yaw */
  box(x: number, y: number, z: number, w: number, h: number, d: number, p = 0, tilt = 0, yaw = 0): void {
    this.begin()
    const ct = Math.cos(tilt), st = Math.sin(tilt), cy = Math.cos(yaw), sy = Math.sin(yaw)
    const v = (sx: number, sy2: number, sz: number): V3 => {
      let lx = (sx * w) / 2, ly = (sy2 * h) / 2, lz = (sz * d) / 2
      const ty = ly * ct + lz * st, tz = -ly * st + lz * ct
      ly = ty; lz = tz
      return [x + lx * cy + lz * sy, y + ly, z - lx * sy + lz * cy]
    }
    const c = [v(-1, -1, -1), v(1, -1, -1), v(1, 1, -1), v(-1, 1, -1), v(-1, -1, 1), v(1, -1, 1), v(1, 1, 1), v(-1, 1, 1)]
    const r = [x, y, z]
    const f = (a: number, b: number, cc: number, d2: number): void => { this.tri(c[a], c[b], c[cc], p, r); this.tri(c[a], c[cc], c[d2], p, r) }
    f(4, 5, 6, 7); f(1, 0, 3, 2); f(5, 1, 2, 6); f(0, 4, 7, 3); f(7, 6, 2, 3); f(0, 1, 5, 4)
  }
  /** Body lofted along Z through rounded-rectangle sections (hulls, turrets, cabs, covers) */
  loft(x: number, secs: Sec[], p = 0, k = 3): void {
    this.begin()
    const ring = (sc: Sec): V3[] => {
      const [z, w, h, y, r = 0.3] = sc
      const rc = Math.max(0.002, (r * Math.min(w, h)) / 2)
      const pts: V3[] = []
      const q = [[1, 1], [-1, 1], [-1, -1], [1, -1]]
      for (let c = 0; c < 4; c++) {
        for (let i = 0; i <= k; i++) {
          const a = ((c + i / k) * Math.PI) / 2
          pts.push([x + q[c][0] * (w / 2 - rc) + Math.cos(a) * rc, y + q[c][1] * (h / 2 - rc) + Math.sin(a) * rc, z])
        }
      }
      return pts
    }
    const rings = secs.map(ring)
    const n = rings[0].length
    for (let s = 0; s < rings.length - 1; s++) {
      const A = rings[s], B = rings[s + 1]
      const ref = [x, (secs[s][3] + secs[s + 1][3]) / 2, (secs[s][0] + secs[s + 1][0]) / 2]
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n
        this.tri(A[i], A[j], B[j], p, ref); this.tri(A[i], B[j], B[i], p, ref)
      }
    }
    const cap = (si: number, nb: number): void => {
      const R = rings[si], c = [x, secs[si][3], secs[si][0]], ref = [x, secs[nb][3], secs[nb][0]]
      for (let i = 0; i < n; i++) this.tri(c, R[i], R[(i + 1) % n], p, ref)
    }
    cap(0, 1); cap(rings.length - 1, rings.length - 2)
    this.smooth()
  }
  /** Body turned around an axis through `c`: prof = [radius, distance along the axis]; sa/sb squash it */
  lathe(axis: 'x' | 'y' | 'z', c: V3, prof: number[][], p = 0, sides = 12, sa = 1, sb = 1, tilt = 0): void {
    this.begin()
    const ct = Math.cos(tilt), st = Math.sin(tilt)
    const pt = (a: number, r: number, t: number): V3 => {
      let v = axis === 'y' ? [Math.cos(a) * r * sa, t, Math.sin(a) * r * sb] : axis === 'z' ? [Math.cos(a) * r * sa, Math.sin(a) * r * sb, t] : [t, Math.sin(a) * r * sa, Math.cos(a) * r * sb]
      if (tilt) v = [v[0], v[1] * ct + v[2] * st, -v[1] * st + v[2] * ct]
      return [c[0] + v[0], c[1] + v[1], c[2] + v[2]]
    }
    const ang = (i: number): number => (i / sides) * Math.PI * 2
    for (let j = 0; j < prof.length - 1; j++) {
      const ref = pt(0, 0, (prof[j][1] + prof[j + 1][1]) / 2)
      for (let i = 0; i < sides; i++) {
        const a = pt(ang(i), prof[j][0], prof[j][1]), b = pt(ang(i + 1), prof[j][0], prof[j][1])
        const cc = pt(ang(i + 1), prof[j + 1][0], prof[j + 1][1]), d = pt(ang(i), prof[j + 1][0], prof[j + 1][1])
        this.tri(a, b, cc, p, ref); this.tri(a, cc, d, p, ref)
      }
    }
    const L = prof.length - 1
    for (const [j, nb] of [[0, 1], [L, L - 1]]) {
      if (prof[j][0] <= 0) continue
      const o = pt(0, 0, prof[j][1]), ref = pt(0, 0, prof[nb][1])
      for (let i = 0; i < sides; i++) this.tri(o, pt(ang(i), prof[j][0], prof[j][1]), pt(ang(i + 1), prof[j][0], prof[j][1]), p, ref)
    }
    this.smooth()
  }
  /** Wing pair with thickness that thins to the tip: root chord at z, swept back by `sweep` */
  wing(z: number, y: number, rootLen: number, span: number, sweep: number, tipLen: number, p = 0, t = 0.25, x0 = 0): void {
    for (const s of [-1, 1]) {
      this.loftX(s, x0, y, [[0, z, rootLen, t], [span, z - sweep - (rootLen - tipLen) / 2, tipLen, t * 0.4]], p)
    }
  }
  /** Flat lofted surface along X (wings, fins): sections [x, z centre, chord, thickness] */
  private loftX(side: number, x0: number, y: number, secs: number[][], p: number): void {
    this.begin()
    const ring = (s: number[]): V3[] => {
      const [xx, zc, ch, th] = s, X = side * (x0 + xx)
      return [[X, y, zc + ch / 2], [X, y + th / 2, zc + ch * 0.15], [X, y, zc - ch / 2], [X, y - th / 2, zc + ch * 0.15]]
    }
    const A = ring(secs[0]), B = ring(secs[1])
    const ref = (i: number): V3 => [side * (x0 + (secs[0][0] + secs[1][0]) / 2), y, (secs[0][1] + secs[1][1]) / 2]
    for (let i = 0; i < 4; i++) {
      const j = (i + 1) % 4
      this.tri(A[i], A[j], B[j], p, ref(i)); this.tri(A[i], B[j], B[i], p, ref(i))
    }
    const r0 = [side * x0 + side * 1, y, secs[0][1]], r1 = [side * (x0 + secs[1][0]) - side * 1, y, secs[1][1]]
    this.tri(A[0], A[1], A[2], p, r0); this.tri(A[0], A[2], A[3], p, r0)
    this.tri(B[0], B[1], B[2], p, r1); this.tri(B[0], B[2], B[3], p, r1)
    this.smooth()
  }
  done(air: boolean): Mesh {
    let len = 0
    for (let i = 2; i < this.pos.length; i += 3) len = Math.max(len, Math.abs(this.pos[i]) * 2)
    return { pos: new Float32Array(this.pos), nrm: new Float32Array(this.nrm), paint: new Float32Array(this.paint), length: len || 1, air }
  }
}

// Paints: 0 player colour, 3 darker player colour (details), 1 bright, 2 dark (rubber, glass, metal)

/** Tracked chassis: tracks with road wheels and a hull with a sloped front. Returns the hull's top height. */
function tracked(b: Builder, L: number, W: number, hh = 0.85, glacis = 1.3): number {
  const hw = W / 2, tw = 0.62, tx = hw - tw / 2
  b.shadow(hw + 0.5, L / 2 + 0.4)
  for (const sx of [-1, 1]) {
    b.loft(sx * tx, [[-L / 2, tw, 0.5, 0.52, 1], [-L / 2 + 0.4, tw, 0.9, 0.5, 0.6], [L / 2 - 0.5, tw, 0.9, 0.5, 0.6], [L / 2, tw, 0.45, 0.72, 1]], 2, 2)
    const n = Math.max(4, Math.round(L / 1.15))
    for (let i = 0; i < n; i++) {
      const z = -L / 2 + 0.75 + ((L - 1.6) / (n - 1)) * i
      b.lathe('x', [sx * hw, 0.42, z], [[0, -0.05], [0.32, -0.05], [0.32, 0.05], [0, 0.05]], 3, 10)
    }
  }
  const y = 0.55 + hh / 2
  b.loft(0, [[-L / 2 + 0.05, W * 0.94, hh * 0.85, y + hh * 0.05, 0.3], [-L / 2 + 0.35, W, hh, y, 0.25], [L / 2 - glacis, W, hh, y, 0.25], [L / 2 - 0.05, W * 0.94, hh * 0.38, y - hh * 0.3, 0.35]])
  return 0.55 + hh
}
/** Wheeled chassis: tyres, a dark frame and (optionally) an armoured hull. Returns the top height. */
function wheeled(b: Builder, L: number, W: number, axles: number, hh: number, r = 0.55, hull = true): number {
  b.shadow(W / 2 + 0.45, L / 2 + 0.4)
  const span = L - 2 * r - 1.2
  for (let i = 0; i < axles; i++) {
    const z = L / 2 - r - 0.75 - (axles > 1 ? (span / (axles - 1)) * i : 0)
    for (const sx of [-1, 1]) {
      const x = sx * (W / 2 - 0.22)
      b.lathe('x', [x, r, z], [[0, -0.22], [r * 0.86, -0.22], [r, -0.14], [r, 0.14], [r * 0.86, 0.22], [0, 0.22]], 2, 12)
      b.lathe('x', [x + sx * 0.2, r, z], [[0, -0.03], [r * 0.45, -0.03], [r * 0.45, 0.04], [0, 0.04]], 3, 10)
    }
  }
  if (!hull) { b.box(0, r + 0.25, 0, W - 0.9, 0.3, L - 0.3, 2); return r + 0.4 }
  const y = r + 0.3 + hh / 2
  b.loft(0, [[-L / 2, W * 0.92, hh * 0.9, y, 0.35], [-L / 2 + 0.3, W, hh, y, 0.3], [L / 2 - 1.7, W, hh, y, 0.3], [L / 2 - 0.05, W * 0.86, hh * 0.45, y - hh * 0.22, 0.4]])
  return r + 0.3 + hh
}
/** Truck cab at the front, from z0 forward */
function cab(b: Builder, z0: number, W: number, y0: number, h = 1.7): void {
  const y = y0 + h / 2
  b.loft(0, [[z0, W, h, y, 0.3], [z0 + 1.2, W, h, y, 0.3], [z0 + 1.65, W * 0.96, h * 0.6, y - h * 0.2, 0.4]])
  b.loft(0, [[z0 + 1.02, W * 0.88, h * 0.32, y + h * 0.2, 0.3], [z0 + 1.24, W * 0.86, h * 0.3, y + h * 0.17, 0.3]], 2)
}
/** Gun barrel along +Z from z0 to z1 at height y, with a muzzle */
function barrel(b: Builder, x: number, y: number, z0: number, z1: number, r: number, p = 3, tilt = 0, sleeve = true): void {
  const prof = [[r * 1.15, z0], [r, z0 + 0.2], [r * 0.9, z1 - 0.35], [r * 1.25, z1 - 0.3], [r * 1.25, z1], [0, z1]]
  if (sleeve) prof.splice(2, 0, [r, (z0 + z1) * 0.5], [r * 1.5, (z0 + z1) * 0.52], [r * 1.5, (z0 + z1) * 0.6], [r * 0.92, (z0 + z1) * 0.62])
  b.lathe('z', [x, y, 0], prof, p, 10, 1, 1, tilt)
}
/** One soldier, 1.8 m: legs, torso, helmeted head, rifle */
function soldier(b: Builder, x: number, z: number): void {
  b.shadow(0.55, 0.55)
  // move the shadow under this soldier
  const n = 18 * 3
  for (let i = b.pos.length / 3 - n; i < b.pos.length / 3; i++) { b.pos[i * 3] += x; b.pos[i * 3 + 2] += z }
  b.lathe('y', [x, 0, z], [[0, 0], [0.2, 0], [0.23, 0.45], [0.24, 0.85], [0, 0.85]], 3, 8, 1.1, 0.75)
  b.lathe('y', [x, 0, z], [[0, 0.82], [0.25, 0.82], [0.3, 1.25], [0.27, 1.42], [0.14, 1.5], [0, 1.5]], 0, 8, 1.15, 0.8)
  b.lathe('y', [x, 0, z], [[0, 1.48], [0.13, 1.5], [0.15, 1.62], [0.1, 1.72], [0, 1.73]], 1, 8)
  b.lathe('y', [x, 0, z + 0.02], [[0.19, 1.66], [0.19, 1.71], [0.15, 1.8], [0.06, 1.84], [0, 1.85]], 3, 8)
  b.box(x + 0.22, 1.2, z + 0.25, 0.08, 0.1, 1.0, 2, 0.2)
}

function make(kind: ModelKind): Mesh {
  const b = new Builder()
  if (kind.startsWith('inf')) {
    // A squad: one figure per member, in a loose wedge (leader in front), 2.4 m apart
    const n = Math.max(1, Math.min(16, Number(kind.slice(3)) || 3))
    const rows: number[] = []
    let left = n, row = 1
    while (left > 0) { const k = Math.min(left, row === 1 ? 1 : row === 2 ? 2 : 4); rows.push(k); left -= k; row++ }
    let z = ((rows.length - 1) * 2.4) / 2
    for (const k of rows) {
      for (let i = 0; i < k; i++) soldier(b, (i - (k - 1) / 2) * 2.4, z + (i % 2 ? -0.6 : 0))
      z -= 2.4
    }
    return b.done(false)
  }
  switch (kind) {
    case 'tank': {
      const top = tracked(b, 7.4, 3.5, 0.85, 1.4)
      const ty = top + 0.4
      b.lathe('y', [0, top - 0.02, -0.4], [[1.4, 0], [1.4, 0.14]], 2, 18)
      b.loft(0, [[-3.2, 2.3, 0.62, ty, 0.4], [-2.7, 2.8, 0.78, ty, 0.35], [0.2, 3.0, 0.8, ty, 0.35], [1.25, 1.9, 0.6, ty - 0.03, 0.5]])
      b.loft(0, [[-3.55, 2.1, 0.46, ty, 0.3], [-3.15, 2.3, 0.5, ty, 0.3]], 3)
      b.loft(0, [[1.1, 0.95, 0.56, ty, 0.4], [1.6, 0.7, 0.44, ty, 0.5]], 3)
      barrel(b, 0, ty, 1.5, 6.2, 0.12)
      b.lathe('y', [0.75, ty + 0.38, -1.2], [[0.36, 0], [0.36, 0.18], [0.26, 0.3], [0, 0.32]], 3, 12)
      b.box(-0.8, ty + 0.5, -0.2, 0.45, 0.32, 0.5, 2)
      return b.done(false)
    }
    case 'ifv': {
      const top = tracked(b, 6.6, 3.2, 1.2, 1.7)
      const ty = top + 0.32
      b.lathe('y', [0, top - 0.02, 0.1], [[1.05, 0], [1.05, 0.12]], 2, 16)
      b.loft(0, [[-0.95, 1.7, 0.5, ty, 0.4], [-0.75, 2.0, 0.64, ty, 0.35], [0.7, 2.0, 0.64, ty, 0.35], [1.15, 1.3, 0.46, ty - 0.02, 0.5]])
      barrel(b, 0, ty, 1.0, 3.9, 0.075, 2, 0, false)
      b.loft(1.15, [[-0.6, 0.38, 0.36, ty + 0.1, 0.5], [0.7, 0.38, 0.36, ty + 0.1, 0.5]], 3)
      b.box(-0.55, ty + 0.42, -0.35, 0.32, 0.22, 0.4, 2)
      return b.done(false)
    }
    case 'apc': {
      const top = wheeled(b, 7.4, 2.8, 4, 1.35)
      b.lathe('y', [0, top, 0.6], [[0.45, 0], [0.45, 0.25], [0.3, 0.42], [0, 0.44]], 3, 12)
      barrel(b, 0, top + 0.25, 0.9, 2.6, 0.055, 2, 0, false)
      b.box(0, top - 0.6, -3.62, 1.2, 1.0, 0.1, 3)
      return b.done(false)
    }
    case 'atgm': {
      const top = wheeled(b, 4.9, 2.2, 2, 0.95, 0.45)
      b.loft(0, [[-1.1, 1.95, 0.6, top + 0.28, 0.4], [0.9, 1.95, 0.6, top + 0.28, 0.4], [1.3, 1.85, 0.3, top + 0.16, 0.5]], 3)
      b.lathe('y', [0, top + 0.55, -0.6], [[0.09, 0], [0.09, 0.55]], 2, 8)
      b.lathe('z', [0, top + 1.2, -0.6], [[0.16, -0.7], [0.16, 0.85], [0.13, 0.9], [0, 0.9]], 1, 10, 1, 1, 0.08)
      b.box(0.3, top + 1.2, -0.55, 0.25, 0.3, 0.4, 2)
      return b.done(false)
    }
    case 'recon': {
      const top = wheeled(b, 5.2, 2.4, 2, 1.0, 0.48)
      b.lathe('y', [0, top, 0.2], [[0.55, 0], [0.55, 0.25], [0.4, 0.4], [0, 0.42]], 3, 12)
      barrel(b, 0, top + 0.22, 0.6, 2.2, 0.05, 2, 0, false)
      b.lathe('y', [0, top, -1.4], [[0.07, 0], [0.05, 1.8]], 2, 6)
      b.loft(0, [[-1.55, 0.7, 0.32, top + 1.85, 0.6], [-1.25, 0.7, 0.32, top + 1.85, 0.6]], 1)
      return b.done(false)
    }
    case 'truck': {
      const y0 = wheeled(b, 7.6, 2.5, 3, 0, 0.55, false)
      cab(b, 1.9, 2.4, y0)
      b.loft(0, [[-3.7, 2.45, 0.5, y0 + 0.3, 0.2], [1.7, 2.45, 0.5, y0 + 0.3, 0.2]], 2)
      b.loft(0, [[-3.7, 2.4, 1.65, y0 + 1.35, 0.7], [1.6, 2.4, 1.65, y0 + 1.35, 0.7]], 3)
      return b.done(false)
    }
    case 'sam': {
      const y0 = wheeled(b, 8.2, 2.6, 4, 0, 0.55, false)
      cab(b, 2.4, 2.5, y0)
      b.loft(0, [[-4.0, 2.4, 0.6, y0 + 0.35, 0.3], [2.2, 2.4, 0.6, y0 + 0.35, 0.3]], 3)
      for (const x of [-0.58, 0.58]) b.lathe('z', [x, y0 + 1.25, -1.6], [[0.36, -2.0], [0.36, 2.2], [0.3, 2.25], [0, 2.25]], 1, 12, 1, 1, 0.75)
      b.box(0, y0 + 1.1, -1.6, 1.8, 0.35, 0.9, 2)
      b.loft(0, [[-3.95, 1.9, 1.5, y0 + 2.2, 0.15], [-3.8, 1.9, 1.5, y0 + 2.2, 0.15]], 2)
      return b.done(false)
    }
    case 'shorad': {
      const top = tracked(b, 6.6, 3.2, 1.1, 1.5)
      const ty = top + 0.45
      b.loft(0, [[-1.1, 1.9, 0.85, ty, 0.35], [0.8, 1.9, 0.85, ty, 0.35], [1.2, 1.5, 0.6, ty - 0.05, 0.5]])
      for (const sx of [-1, 1]) {
        b.lathe('x', [sx * 1.05, ty + 0.05, 0.1], [[0, 0], [0.12, 0], [0.12, sx * 0.2], [0, sx * 0.2]], 2, 8)
        b.loft(sx * 1.4, [[-0.6, 0.5, 0.55, ty + 0.15, 0.4], [1.1, 0.5, 0.55, ty + 0.15, 0.4]], 1)
      }
      barrel(b, -0.5, ty + 0.1, 0.9, 3.0, 0.05, 2, 0, false); barrel(b, 0.5, ty + 0.1, 0.9, 3.0, 0.05, 2, 0, false)
      b.lathe('z', [0, ty + 0.9, -0.9], [[0, -0.05], [0.6, 0], [0.62, 0.06], [0, 0.12]], 2, 14, 1.4, 0.9, -0.2)
      return b.done(false)
    }
    case 'mlrs': {
      const y0 = wheeled(b, 7.8, 2.5, 3, 0, 0.55, false)
      cab(b, 2.2, 2.45, y0)
      b.box(0, y0 + 0.4, -1.0, 2.2, 0.55, 4.8, 3)
      b.box(0, y0 + 1.3, -1.3, 2.25, 1.15, 4.4, 3, 0.3)
      b.box(0, y0 + 1.95, 0.85, 2.05, 0.9, 0.06, 2, 0.3)
      return b.done(false)
    }
    case 'mortar': {
      const top = tracked(b, 5.8, 3.0, 1.2, 1.4)
      b.box(0, top + 0.02, -0.6, 2.0, 0.06, 2.4, 2)
      b.lathe('z', [0, top + 0.1, -0.6], [[0.14, 0], [0.12, 2.0], [0.15, 2.05], [0, 2.05]], 3, 10, 1, 1, 1.0)
      b.lathe('y', [0, top, -0.6], [[0.5, 0], [0.5, 0.1], [0, 0.12]], 2, 12)
      return b.done(false)
    }
    case 'arty': {
      const top = tracked(b, 7.2, 3.3, 0.9, 1.4)
      const ty = top + 0.65
      b.loft(0, [[-3.4, 2.9, 1.2, ty, 0.25], [-0.2, 3.0, 1.3, ty, 0.25], [0.9, 2.4, 0.9, ty - 0.1, 0.4]])
      b.loft(0, [[0.8, 1.0, 0.6, ty - 0.05, 0.4], [1.3, 0.7, 0.45, ty - 0.05, 0.5]], 3)
      barrel(b, 0, ty - 0.05, 1.2, 8.0, 0.15, 3, 0.18)
      b.lathe('y', [0.8, ty + 0.62, -1.5], [[0.32, 0], [0.32, 0.16], [0, 0.2]], 3, 12)
      return b.done(false)
    }
    case 'drone':
      b.lathe('z', [0, 0, 0], [[0, -2.6], [0.22, -2.4], [0.32, 0], [0.33, 1.4], [0.25, 2.2], [0, 2.5]], 0, 10)
      b.wing(0.4, 0.05, 0.6, 3.6, 0.1, 0.35, 0, 0.12)
      b.wing(-2.2, 0.15, 0.45, 0.9, 0.2, 0.25, 3, 0.06)
      b.lathe('z', [0, 0, 0], [[0, -2.75], [0.08, -2.7], [0.08, -2.55], [0, -2.5]], 2, 8)
      return b.done(true)
    case 'heli':
      b.lathe('z', [0, 0, 0], [[0, -2.4], [0.85, -1.9], [1.15, -0.4], [1.12, 1.5], [0.9, 2.6], [0.45, 3.3], [0, 3.5]], 0, 14, 0.95, 1.05)
      b.lathe('z', [0, 0.3, 0], [[0, 1.5], [0.6, 1.9], [0.72, 2.6], [0.45, 3.1], [0, 3.35]], 2, 12, 1.25, 0.95)
      b.lathe('z', [0, 0.35, 0], [[0.5, -2.1], [0.22, -7.6], [0, -7.7]], 0, 10)
      b.loft(0, [[-0.8, 1.1, 0.5, 1.2, 0.6], [1.1, 1.0, 0.45, 1.18, 0.6], [1.5, 0.6, 0.3, 1.12, 0.7]], 3)
      b.box(0, 1.0, -7.4, 0.1, 1.6, 0.9, 0, -0.35)
      b.box(0.22, 0.95, -7.5, 0.04, 1.7, 0.16, 2)
      b.lathe('y', [0, 1.3, 0.2], [[0.22, 0], [0.22, 0.25], [0, 0.3]], 2, 10)
      for (const a of [0.4, 1.97, 3.54, 5.11]) b.box(Math.sin(a) * 3.6, 1.5, 0.2 + Math.cos(a) * 3.6, 0.42, 0.05, 7.2, 2, 0, a)
      for (const sx of [-1, 1]) {
        b.lathe('z', [sx * 0.95, -1.1, 0], [[0, -1.6], [0.07, -1.55], [0.07, 2.0], [0, 2.3]], 2, 6)
        for (const z of [-0.6, 1.2]) b.box(sx * 0.82, -0.8, z, 0.06, 0.6, 0.08, 2, 0, 0)
      }
      return b.done(true)
    case 'attackHeli':
      b.lathe('z', [0, 0, 0], [[0, -2.0], [0.6, -1.5], [0.75, 0], [0.7, 1.8], [0.45, 3.0], [0, 3.4]], 0, 12, 0.7, 1.05)
      b.lathe('z', [0, 0.5, 0], [[0, 0.2], [0.42, 0.6], [0.5, 1.5], [0.48, 2.2], [0.32, 2.7], [0, 2.9]], 2, 10, 1, 0.9)
      b.lathe('z', [0, 0.3, 0], [[0.38, -1.8], [0.17, -8.2], [0, -8.3]], 0, 10)
      b.box(0, 0.95, -8, 0.1, 1.5, 0.9, 0, -0.3)
      b.box(0, 0.35, -7.3, 2.0, 0.06, 0.55, 3)
      b.wing(0.1, -0.1, 1.0, 2.2, 0.1, 0.8, 3, 0.14, 0.4)
      for (const sx of [-1, 1]) {
        b.lathe('z', [sx * 1.55, -0.45, 0], [[0, -0.9], [0.2, -0.8], [0.2, 0.7], [0.1, 0.9], [0, 0.9]], 2, 8)
        b.lathe('z', [sx * 2.35, -0.4, 0], [[0, -0.7], [0.16, -0.6], [0.16, 0.6], [0, 0.8]], 1, 8)
      }
      b.lathe('y', [0, 1.05, 0.4], [[0.2, 0], [0.2, 0.25], [0, 0.3]], 2, 10)
      for (const a of [0.2, 1.77, 3.34, 4.91]) b.box(Math.sin(a) * 3.5, 1.3, 0.4 + Math.cos(a) * 3.5, 0.38, 0.05, 7, 2, 0, a)
      barrel(b, 0, -0.75, 2.4, 3.5, 0.05, 2, -0.1, false)
      return b.done(true)
    case 'jet':
      b.lathe('z', [0, 0, 0], [[0.55, -7.8], [0.8, -6.5], [0.9, -2], [0.85, 2.5], [0.6, 5.0], [0.25, 7.6], [0, 8.4]], 0, 14, 1.15, 0.85)
      b.lathe('z', [0, 0.55, 0], [[0, 2.3], [0.32, 2.9], [0.38, 4.0], [0.22, 5.0], [0, 5.5]], 2, 12)
      b.lathe('z', [0, 0, 0], [[0.48, -8.3], [0.52, -7.8], [0, -7.75]], 2, 12)
      b.wing(0.4, 0, 6.2, 5.6, 3.6, 1.3, 0, 0.3, 0.6)
      b.wing(-5.8, 0.1, 2.4, 2.8, 1.2, 0.9, 0, 0.16, 0.6)
      for (const sx of [-1, 1]) b.box(sx * 0.55, 1.3, -5.6, 0.1, 2.2, 2.4, 3, 0.55, sx * 0.0)
      return b.done(true)
    case 'bomber':
      b.lathe('z', [0, 0, 0], [[0.9, -21], [1.6, -17], [1.9, -5], [1.9, 10], [1.3, 17], [0.5, 21], [0, 22]], 0, 14, 1.1, 0.85)
      b.lathe('z', [0, 1.1, 0], [[0, 14], [0.7, 15], [0.75, 17], [0, 18.6]], 2, 10)
      b.wing(4, 0, 12, 23, 10, 3, 0, 0.9, 1.2)
      for (const x of [-12, -7, 7, 12]) b.lathe('z', [x, -0.8, 0], [[0.4, -3 - Math.abs(x) * 0.4], [0.65, -1 - Math.abs(x) * 0.4], [0.62, 3 - Math.abs(x) * 0.4], [0.3, 3.4 - Math.abs(x) * 0.4], [0, 3.4 - Math.abs(x) * 0.4]], 2, 10)
      b.wing(-18.5, 0.3, 4, 7, 2.2, 1.6, 0, 0.3)
      b.box(0, 3.4, -18, 0.3, 5.2, 4.6, 0, 0.45)
      return b.done(true)
    case 'cargoPlane':
      b.lathe('z', [0, 0, 0], [[0.6, -16.5], [1.8, -13], [2.4, -6], [2.4, 11], [1.8, 15.5], [0.8, 18], [0, 18.4]], 0, 14, 1, 1)
      b.lathe('z', [0, 1.1, 0], [[0, 14.5], [0.9, 15.4], [0.9, 16.4], [0, 17.2]], 2, 10, 1.3, 0.7)
      b.wing(2, 2.1, 6, 20, 2, 3.2, 0, 0.7, 1)
      for (const x of [-11, -5.5, 5.5, 11]) {
        b.lathe('z', [x, 1.0, 0], [[0.45, -1.2], [0.75, -0.6], [0.72, 2.6], [0.55, 3.2], [0, 3.25]], 3, 10)
        b.lathe('z', [x, 1.0, 0], [[0, 3.25], [0.15, 3.3], [0, 3.6]], 2, 8)
      }
      b.wing(-14.5, 2.4, 3.4, 7, 1.4, 1.8, 0, 0.3)
      b.box(0, 4.4, -14.5, 0.35, 6.4, 4.6, 0, 0.42)
      return b.done(true)
    case 'shell':
      b.lathe('z', [0, 0, 0], [[0.1, -0.6], [0.12, -0.5], [0.12, 0.25], [0.07, 0.55], [0, 0.7]], 1, 8)
      return b.done(true)
    case 'rocket':
      b.lathe('z', [0, 0, 0], [[0.08, -1.25], [0.1, -1.1], [0.1, 0.9], [0.05, 1.25], [0, 1.35]], 1, 8)
      b.box(0, 0, -1.05, 0.5, 0.03, 0.3, 1); b.box(0, 0, -1.05, 0.03, 0.5, 0.3, 1)
      return b.done(true)
    case 'missile':
      b.lathe('z', [0, 0, 0], [[0.12, -1.65], [0.15, -1.5], [0.15, 1.1], [0.1, 1.5], [0, 1.75]], 1, 10)
      b.box(0, 0, -1.4, 0.9, 0.04, 0.4, 1); b.box(0, 0, -1.4, 0.04, 0.9, 0.4, 1)
      b.box(0, 0, 0.4, 0.5, 0.03, 0.3, 1); b.box(0, 0, 0.4, 0.03, 0.5, 0.3, 1)
      return b.done(true)
    case 'bomb':
      b.lathe('z', [0, 0, 0], [[0.15, -1.2], [0.28, -0.8], [0.33, 0.2], [0.25, 1.0], [0, 1.4]], 1, 10)
      b.box(0, 0, -1.2, 1.0, 0.05, 0.5, 1); b.box(0, 0, -1.2, 0.05, 1.0, 0.5, 1)
      return b.done(true)
  }
  b.loft(0, [[-3, 2.5, 1.5, 1, 0.3], [3, 2.5, 1.5, 1, 0.3]])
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
  return { pos: m.pos, nrm: m.nrm, accent: m.paint.map((p) => (p === 1 ? 1 : p === 2 ? -1 : p === 3 ? -0.25 : p === 4 ? -2 : p === 5 ? -3 : 0)), length: m.length }
}
/** The vehicle, aircraft and shell models (squads are made when first needed) */
export const MODELS = Object.fromEntries(ALL.map((k) => [k, renderMesh(k)])) as Record<string, RenderMesh>
