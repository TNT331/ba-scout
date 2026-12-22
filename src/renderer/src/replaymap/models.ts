// Low-poly 3D models for the replay map, built from boxes, cylinders and cones (our own, no model files).
// Model space: +Z is the front, +Y up, X right. Sizes are in metres for a typical vehicle; the renderer
// scales each instance to the unit's real length (game data) and keeps it readable when zoomed out.
// Each vertex has a paint: 0 = player colour, 3 = darker player colour, 1 = bright, 2 = dark, 4/5 = ground shadow (centre/rim).
import raw from '@shared/game/combat.json'

export type ModelKind =
  | 'infantry' | 'tank' | 'ifv' | 'apc' | 'atgm' | 'recon' | 'drone' | 'truck' | 'sam' | 'shorad' | 'mlrs' | 'mortar' | 'arty'
  | 'heli' | 'attackHeli' | 'jet' | 'bomber' | 'cargoPlane'
  | 'shell' | 'missile' | 'rocket' | 'bomb'
  /** Missiles by job: anti-tank, surface-to-air (small / large), air-to-air, air-to-ground */
  | 'mAtgm' | 'mSam' | 'mSamBig' | 'mAam' | 'mAsm'
  /** Infantry squad with this many members */
  | `inf${number}`
  /** Infantry from afar: three pawns */
  | 'infFar'
  /** Supply pile, size tier 1-4 */
  | `sup${number}`

export interface Mesh {
  pos: Float32Array
  nrm: Float32Array
  paint: Float32Array
  /** Per vertex: [1, pivot x, pivot z] for turret parts (they turn towards the target), else [0, 0, 0] */
  tur: Float32Array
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
  /** Per-vertex turret tag (see Mesh.tur) */
  tv: number[] = []
  /** While set, new parts belong to the turret, which turns round this point (x, z) */
  turret: [number, number] | null = null
  private tag(): void { const t = this.turret; this.tv.push(t ? 1 : 0, t ? t[0] : 0, t ? t[1] : 0) }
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
    // Facing outwards, and wound counter-clockwise seen from outside (so back faces can be culled)
    if (nx * cx + ny * cy + nz * cz < 0) { nx = -nx; ny = -ny; nz = -nz; const t = b; b = c; c = t }
    for (const v of [a, b, c]) { this.pos.push(v[0], v[1], v[2]); this.nrm.push(nx, ny, nz); this.paint.push(p); this.tag() }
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
      this.pos.push(0, y, 0, Math.cos(a1) * rx, y, Math.sin(a1) * rz, Math.cos(a0) * rx, y, Math.sin(a0) * rz)
      for (let k = 0; k < 3; k++) this.nrm.push(0, 1, 0)
      this.paint.push(4, 5, 5)
      this.tag(); this.tag(); this.tag()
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
  /** Armour block: a bottom outline (x, z) at y0 and a smaller top outline at y0 + h, joined by sloped flat plates */
  plates(y0: number, h: number, bot: number[][], top: number[][] | number, p = 0, dx = 0, dz = 0): void {
    this.begin()
    const cx = bot.reduce((a, v) => a + v[0], 0) / bot.length + dx, cz = bot.reduce((a, v) => a + v[1], 0) / bot.length + dz
    // A number: the roof is the floor outline shrunk towards its centre (keeps every side a flat plate)
    const tp = typeof top === 'number' ? bot.map(([x, z]) => [(x + dx - cx) * top + cx - dx, (z + dz - cz) * top + cz - dz]) : top
    const B = bot.map(([x, z]) => [x + dx, y0, z + dz]), T = tp.map(([x, z]) => [x + dx, y0 + h, z + dz])
    const ref = [cx, y0 + h / 2, cz], n = B.length
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n
      this.tri(B[i], B[j], T[j], p, ref); this.tri(B[i], T[j], T[i], p, ref)
    }
    for (let i = 1; i < n - 1; i++) { this.tri(B[0], B[i], B[i + 1], p, ref); this.tri(T[0], T[i], T[i + 1], p, ref) }
  }
  /** Side outline (z, y) pushed out between x0 and x1: tracks, cabs, fins */
  side(prof: number[][], x0: number, x1: number, p = 0): void {
    this.begin()
    const A = prof.map(([z, y]) => [x0, y, z]), B = prof.map(([z, y]) => [x1, y, z])
    const n = prof.length
    const ref = [(x0 + x1) / 2, prof.reduce((a, v) => a + v[1], 0) / n, prof.reduce((a, v) => a + v[0], 0) / n]
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n
      this.tri(A[i], A[j], B[j], p, ref); this.tri(A[i], B[j], B[i], p, ref)
    }
    for (let i = 1; i < n - 1; i++) { this.tri(A[0], A[i], A[i + 1], p, ref); this.tri(B[0], B[i], B[i + 1], p, ref) }
  }
  /** Body lofted along Z through rounded-rectangle sections (hulls, turrets, cabs, covers) */
  loft(x: number, secs: Sec[], p = 0, k = 1, soft = false): void {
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
    if (soft) this.smooth()
  }
  /** Body turned around an axis through `c`: prof = [radius, distance along the axis]; sa/sb squash it */
  lathe(axis: 'x' | 'y' | 'z', c: V3, prof: number[][], p = 0, sides = 12, sa = 1, sb = 1, tilt = 0, soft = true): void {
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
    if (soft) this.smooth()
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
  }
  done(air: boolean): Mesh {
    let len = 0
    for (let i = 2; i < this.pos.length; i += 3) len = Math.max(len, Math.abs(this.pos[i]) * 2)
    return { pos: new Float32Array(this.pos), nrm: new Float32Array(this.nrm), paint: new Float32Array(this.paint), tur: new Float32Array(this.tv), length: len || 1, air }
  }
}

// Paints: 0 player colour, 3 darker player colour (details), 1 bright, 2 dark (rubber, glass, metal), 6 wood, 7 dark wood, 8 light player colour, 9 rotor blade (spins), 10 spinning-rotor blur disc

/** Outline moved along z */
const mv = (pts: number[][], oz: number, ox = 0): number[][] => pts.map(([x, z]) => [x + ox, z + oz])
const rect = (x0: number, x1: number, z0: number, z1: number): number[][] => [[x0, z0], [x1, z0], [x1, z1], [x0, z1]]

/** Tracked running gear: dark tracks with sprocket and idler ends, armoured side skirts over them */
function tracks(b: Builder, L: number, W: number, skirt = true): void {
  const hw = W / 2
  b.shadow(hw + 0.6, L / 2 + 0.5)
  for (const sx of [-1, 1]) {
    b.side([[-L / 2, 0.45], [-L / 2 + 0.3, 0.05], [L / 2 - 0.45, 0.05], [L / 2 + 0.05, 0.5], [L / 2 - 0.15, 0.82], [-L / 2 + 0.05, 0.82]], sx * (hw - 0.75), sx * (hw - 0.1), 2)
    // Road wheel hubs showing under the skirt
    const n = Math.max(5, Math.round(L / 1.1))
    for (let i = 0; i < n; i++) b.lathe('x', [sx * (hw - 0.09), 0.36, -L / 2 + 0.8 + ((L - 1.7) / (n - 1)) * i], [[0, -0.03], [0.3, -0.03], [0.3, 0.03], [0, 0.03]], 2, 8, 1, 1, 0, false)
    if (skirt) b.side([[-L / 2 + 0.15, 0.42], [L / 2 - 0.65, 0.42], [L / 2 - 0.15, 1.02], [-L / 2 + 0.05, 1.02]], sx * (hw - 0.1), sx * hw, 0)
  }
}
/** Tyres with hubs */
function tyres(b: Builder, L: number, W: number, axles: number, r: number, gaps: number[] = []): void {
  const hw = W / 2
  b.shadow(hw + 0.5, L / 2 + 0.45)
  const span = L - 2 * r - 1.3
  for (let i = 0; i < axles; i++) {
    const z = L / 2 - r - 0.8 - (axles > 1 ? (span / (axles - 1)) * i : 0) - (gaps[i] ?? 0)
    for (const sx of [-1, 1]) {
      const x = sx * (hw - 0.27)
      b.lathe('x', [x, r, z], [[0, -0.26], [r * 0.82, -0.26], [r, -0.17], [r, 0.17], [r * 0.82, 0.26], [0, 0.26]], 2, 10, 1, 1, 0, false)
      b.lathe('x', [x + sx * 0.24, r, z], [[0, -0.03], [r * 0.5, -0.03], [r * 0.42, 0.06], [0, 0.06]], 3, 6, 1, 1, 0, false)
    }
  }
}
/** Truck chassis frame and cab (from z0 forward); returns the frame top */
function truckFront(b: Builder, L: number, W: number, axles: number, cabZ: number, gaps: number[] = []): number {
  const r = 0.55
  tyres(b, L, W, axles, r, gaps)
  const y0 = r + 0.35
  b.side([[-L / 2, r + 0.05], [L / 2 - 0.1, r + 0.05], [L / 2, y0], [-L / 2, y0]], -W / 2 + 0.55, W / 2 - 0.55, 2)
  // Cab: flat face, sloped windscreen, roof
  const z1 = L / 2
  b.side([[cabZ, y0 - 0.2], [z1, y0 - 0.2], [z1, y0 + 0.75], [z1 - 0.3, y0 + 1.55], [cabZ, y0 + 1.6]], -W / 2, W / 2, 0)
  b.side([[z1 - 0.02, y0 + 0.82], [z1 + 0.01, y0 + 0.8], [z1 - 0.27, y0 + 1.48], [z1 - 0.3, y0 + 1.5]], -W / 2 + 0.15, W / 2 - 0.15, 2)
  b.box(0, y0 - 0.05, z1 + 0.05, W - 0.3, 0.35, 0.12, 2)
  for (const sx of [-1, 1]) b.box(sx * (W / 2 + 0.08), y0 + 1.05, z1 - 0.5, 0.06, 0.35, 0.2, 2)
  return y0
}
/** Gun barrel along +Z from z0 to z1 at height y: thermal sleeve and muzzle */
function barrel(b: Builder, x: number, y: number, z0: number, z1: number, r: number, p = 3, tilt = 0, sleeve = true): void {
  const L = z1 - z0
  const prof = [[r * 1.4, z0], [r * 1.4, z0 + 0.35], [r, z0 + 0.37]]
  if (sleeve) prof.push([r, z0 + L * 0.35], [r * 1.35, z0 + L * 0.36], [r * 1.35, z0 + L * 0.55], [r, z0 + L * 0.56])
  prof.push([r * 0.92, z1 - L * 0.07], [r * 1.3, z1 - L * 0.06], [r * 1.3, z1], [0, z1])
  b.lathe('z', [x, y, 0], prof, p, 8, 1, 1, tilt)
}
/** Small hatch or cupola */
const hatch = (b: Builder, x: number, y: number, z: number, r: number, h = 0.08, p = 3): void =>
  b.lathe('y', [x, y, z], [[r, 0], [r, h], [r * 0.8, h * 1.6], [0, h * 1.7]], p, 8, 1, 1, 0, false)
/** Wedge turret outline (back to pointed front) */
const WEDGE = [[-1.55, -2.0], [1.55, -2.0], [1.7, 0.4], [1.1, 1.75], [0.45, 2.0], [-0.45, 2.0], [-1.1, 1.75], [-1.7, 0.4]]

/** One supply box like the game's supply icon: a long low box, its lid split into three panels by dark grooves.
 *  Lies along z, bottom at y0; paint 8 = the player's colour, lightened */
function ammoBox(b: Builder, x: number, y0: number, z: number, w: number, h: number, d: number, yaw = 0): void {
  const c = Math.cos(yaw), sn = Math.sin(yaw)
  b.box(x, y0 + h / 2, z, w, h, d, 8, 0, yaw)
  for (const f of [-1 / 6, 1 / 6]) {
    const dz = d * f
    b.box(x + sn * dz, y0 + h + 0.004, z + c * dz, w + 0.01, 0.02, 0.07, 2, 0, yaw)
  }
}
/** One soldier as a clean diamond pawn with a small diamond head (style from BA-Briefing), 1.8 m tall */
function soldier(b: Builder, x: number, z: number, s = 1): void {
  b.shadow(0.5 * s, 0.5 * s)
  const n = 18 * 3
  for (let i = b.pos.length / 3 - n; i < b.pos.length / 3; i++) { b.pos[i * 3] += x; b.pos[i * 3 + 2] += z }
  b.lathe('y', [x, 0, z], [[0, 0], [0.36 * s, 0.75 * s], [0, 1.35 * s]], 0, 4, 1, 1, 0, false)
  b.lathe('y', [x, 0, z], [[0, 1.38 * s], [0.2 * s, 1.58 * s], [0, 1.8 * s]], 0, 4, 1, 1, 0, false)
}

function make(kind: ModelKind): Mesh {
  const b = new Builder()
  if (kind.startsWith('sup')) {
    // Supply pile like the game's supply icon: boxes stacked in a pyramid. Tier 1-4 = 1, 3, 6 or 10 boxes
    const tier = Math.max(1, Math.min(4, Number(kind.slice(3)) || 1))
    const w = 1.15, h = 0.6, d = 2.2
    b.shadow((tier * w) / 2 + 0.7, d / 2 + 0.6)
    let k = 0
    for (let row = 0; row < tier; row++) {
      const n = tier - row
      for (let i = 0; i < n; i++) {
        const yaw = ((((k++ * 7919) % 13) / 13) - 0.5) * 0.24
        ammoBox(b, (i - (n - 1) / 2) * (w + 0.05), row * h, ((k % 3) - 1) * 0.08, w, h - 0.02, d, yaw)
      }
    }
    return b.done(false)
  }
  if (kind === 'infFar') {
    // Infantry seen from afar: three pawns in a triangle, leader in front
    soldier(b, 0, 1.0, 1.15); soldier(b, -1.1, -0.8); soldier(b, 1.1, -0.8)
    return b.done(false)
  }
  if (kind.startsWith('inf')) {
    // A squad close up: one pawn per member, in a loose wedge (leader in front), 2.4 m apart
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
      // Main battle tank: low hull with a long shallow glacis, big wedge turret, long gun well past the nose
      tracks(b, 7.6, 3.75)
      b.side([[-3.8, 0.62], [3.3, 0.62], [3.85, 0.92], [2.1, 1.25], [-3.75, 1.25], [-3.85, 1.05]], -1.75, 1.75)
      b.box(0, 1.27, -2.9, 2.2, 0.04, 1.4, 2)
      for (const sx of [-1, 1]) b.box(sx * 1.45, 1.38, -2.4, 0.55, 0.26, 1.8, 3)
      const ty = 1.25
      b.turret = [0, -0.4]
      b.plates(ty, 0.72, mv(WEDGE, -0.7), 0.9)
      b.plates(ty + 0.05, 0.55, rect(-1.35, 1.35, -3.45, -2.6), 0.94, 3)
      b.plates(ty + 0.1, 0.55, [[-0.45, 1.15], [0.45, 1.15], [0.38, 1.55], [-0.38, 1.55]], 0.9, 3)
      barrel(b, 0, ty + 0.38, 1.4, 7.2, 0.11)
      hatch(b, 0.75, ty + 0.72, -1.45, 0.38, 0.22)
      b.box(0.75, ty + 1.12, -1.3, 0.22, 0.2, 0.3, 2)
      hatch(b, -0.65, ty + 0.72, -1.5, 0.34, 0.05)
      b.plates(ty + 0.72, 0.32, rect(-1.15, -0.65, 0.0, 0.6), 0.85, 2)
      for (const sx of [-1, 1]) {
        b.box(sx * 1.45, ty + 0.55, 0.15, 0.38, 0.24, 0.42, 2, 0.35, sx * 0.55)
        b.box(sx * 1.2, ty + 1.45, -2.7, 0.03, 1.5, 0.03, 2)
      }
      b.turret = null
      return b.done(false)
    }
    case 'ifv': {
      // Infantry fighting vehicle: tall hull, small offset turret, autocannon and a missile box
      tracks(b, 6.8, 3.3)
      b.side([[-3.4, 0.62], [3.0, 0.62], [3.45, 1.05], [2.0, 1.75], [-3.35, 1.75], [-3.42, 1.5]], -1.55, 1.55)
      b.box(0, 1.77, 2.3, 1.2, 0.04, 0.9, 2)
      const T = [[-0.95, -1.0], [0.95, -1.0], [1.05, 0.4], [0.65, 1.05], [-0.65, 1.05], [-1.05, 0.4]]
      const ty = 1.75
      b.turret = [0.2, -0.2]
      b.plates(ty, 0.6, T, 0.82, 0, 0.2, -0.2)
      barrel(b, 0.2, ty + 0.32, 0.8, 4.0, 0.07, 2, 0, false)
      b.plates(ty + 0.1, 0.45, rect(-1.55, -1.15, -1.0, 0.4), 0.9, 3, 0.2, -0.2)
      hatch(b, 0.65, ty + 0.6, -0.7, 0.3, 0.15)
      b.turret = null
      hatch(b, -0.9, ty, -2.2, 0.35, 0.05)
      hatch(b, 0.9, ty, -2.2, 0.35, 0.05)
      b.box(0, 1.15, -3.42, 1.3, 0.85, 0.06, 3)
      for (const sx of [-1, 1]) b.box(sx * 1.25, ty + 1.2, -2.9, 0.03, 1.4, 0.03, 2)
      return b.done(false)
    }
    case 'apc': {
      // 8x8 armoured personnel carrier: V belly, sloped nose, remote gun station
      tyres(b, 7.6, 2.9, 4, 0.55, [0, 0, 0.5, 0.5])
      b.side([[-3.8, 0.55], [3.1, 0.55], [3.5, 0.85], [-3.8, 0.85]], -1.0, 1.0, 3)
      b.side([[-3.8, 0.8], [3.35, 0.8], [3.85, 1.2], [2.0, 1.95], [-3.75, 1.95], [-3.82, 1.75]], -1.45, 1.45)
      b.turret = [0, 0.5]
      b.plates(1.95, 0.32, rect(-0.45, 0.45, 0.1, 0.9), 0.85, 3)
      barrel(b, 0, 2.15, 0.9, 2.7, 0.06, 2, 0, false)
      b.box(0.3, 2.42, 0.4, 0.2, 0.2, 0.3, 2)
      b.turret = null
      for (const z of [-0.6, -1.6, -2.6]) b.box(0, 1.97, z, 1.6, 0.05, 0.5, 3)
      b.box(0, 1.35, -3.82, 1.2, 0.9, 0.06, 3)
      for (const sx of [-1, 1]) b.box(sx * 1.15, 2.6, -3.3, 0.03, 1.4, 0.03, 2)
      return b.done(false)
    }
    case 'atgm': {
      // Light vehicle with a missile launcher on a post
      tyres(b, 5.0, 2.3, 2, 0.47)
      b.side([[-2.5, 0.55], [2.15, 0.55], [2.5, 0.95], [1.9, 1.2], [0.9, 1.25], [0.45, 1.85], [-2.4, 1.85], [-2.5, 1.6]], -1.1, 1.1)
      b.side([[0.9, 1.27], [0.45, 1.8], [0.38, 1.8], [0.84, 1.27]], -1.0, 1.0, 2)
      b.box(0, 2.2, -0.8, 0.14, 0.7, 0.14, 2)
      b.turret = [0, -0.8]
      for (const x of [-0.16, 0.16]) b.lathe('z', [x, 2.6, -0.8], [[0.15, -0.8], [0.15, 0.85], [0, 0.86]], 1, 6, 1, 1, 0.06, false)
      b.box(0.35, 2.6, -0.75, 0.25, 0.3, 0.35, 2)
      b.turret = null
      return b.done(false)
    }
    case 'recon': {
      // Wheeled scout: low hull, small turret, tall sensor mast
      tyres(b, 5.4, 2.5, 2, 0.5)
      b.side([[-2.7, 0.55], [2.3, 0.55], [2.7, 0.95], [1.5, 1.6], [-2.6, 1.6], [-2.7, 1.4]], -1.2, 1.2)
      b.turret = [0, 0]
      b.plates(1.6, 0.4, [[-0.6, -0.6], [0.6, -0.6], [0.65, 0.3], [0.3, 0.75], [-0.3, 0.75], [-0.65, 0.3]], 0.82, 3)
      barrel(b, 0, 1.8, 0.6, 2.4, 0.05, 2, 0, false)
      b.turret = null
      b.box(0, 2.6, -1.5, 0.1, 2.0, 0.1, 2)
      b.box(0, 3.65, -1.45, 0.7, 0.3, 0.35, 1)
      return b.done(false)
    }
    case 'truck': {
      // Logistics truck: flatbed with supply crates and a cab guard
      const y0 = truckFront(b, 7.7, 2.5, 3, 2.2, [0, 0.9, 0.9])
      b.box(0, y0 + 0.12, -1.0, 2.5, 0.24, 5.6, 3)
      b.box(0, y0 + 0.9, 1.95, 2.4, 1.4, 0.1, 2)
      // Supply boxes like the game's supply icon: two side by side and one on top, three rows deep
      for (const z of [0.95, -0.75, -2.45]) {
        for (const x of [-0.6, 0.6]) ammoBox(b, x, y0 + 0.24, z, 1.1, 0.55, 1.6)
        ammoBox(b, 0, y0 + 0.79, z, 1.1, 0.55, 1.6)
      }
      return b.done(false)
    }
    case 'sam': {
      // Long-range SAM: launcher of box canisters raised steeply, radar panel at the back
      const y0 = truckFront(b, 8.4, 2.6, 4, 2.6, [0, 0, 0.6, 0.6])
      b.box(0, y0 + 0.2, -1.1, 2.6, 0.4, 6.4, 3)
      b.box(0, y0 + 0.6, -1.6, 1.8, 0.4, 1.4, 2)
      for (const x of [-0.62, 0.62]) for (const yy of [0, 0.85]) b.box(x, y0 + 1.6 + yy * Math.cos(0.75), -1.6 - yy * Math.sin(0.75), 1.15, 0.8, 4.6, 1, 0.75)
      b.box(0, y0 + 2.1, -4.15, 2.2, 1.7, 0.16, 2, 0.25)
      return b.done(false)
    }
    case 'shorad': {
      // Gun/missile air defence: tall turret, missile pods each side, radar on top
      tracks(b, 6.8, 3.3)
      b.side([[-3.4, 0.62], [3.0, 0.62], [3.45, 1.0], [2.2, 1.5], [-3.35, 1.5], [-3.42, 1.3]], -1.55, 1.55)
      const T = [[-1.0, -1.3], [1.0, -1.3], [1.1, 0.6], [0.65, 1.25], [-0.65, 1.25], [-1.1, 0.6]]
      b.turret = [0, 0]
      b.plates(1.5, 0.95, T, 0.86)
      for (const sx of [-1, 1]) {
        b.box(sx * 1.25, 2.05, 0.1, 0.4, 0.22, 0.22, 2)
        b.box(sx * 1.7, 2.2, 0.2, 0.55, 0.6, 1.7, 1, 0.45)
      }
      barrel(b, -0.45, 2.05, 1.0, 3.4, 0.05, 2, 0, false); barrel(b, 0.45, 2.05, 1.0, 3.4, 0.05, 2, 0, false)
      b.box(0, 2.85, -0.9, 1.7, 0.9, 0.1, 2, 0.3)
      b.turret = null
      return b.done(false)
    }
    case 'mlrs': {
      const y0 = truckFront(b, 7.9, 2.5, 3, 2.3, [0, 0.9, 0.9])
      b.box(0, y0 + 0.25, -1.0, 2.4, 0.5, 5.0, 3)
      b.box(0, y0 + 1.25, -1.3, 2.3, 1.15, 4.4, 3, 0.3)
      b.box(0, y0 + 1.9, 0.82, 2.1, 0.95, 0.06, 2, 0.3)
      return b.done(false)
    }
    case 'mortar': {
      // Boxy tracked carrier with the roof open and the mortar tube raised
      tracks(b, 6.0, 3.0, false)
      b.side([[-3.0, 0.62], [2.55, 0.62], [3.0, 1.0], [2.3, 1.95], [-2.95, 1.95], [-3.02, 1.75]], -1.5, 1.5)
      b.box(0, 1.97, -0.9, 2.0, 0.04, 2.6, 2)
      b.lathe('z', [0, 2.0, -0.9], [[0.17, 0], [0.15, 2.2], [0.19, 2.25], [0, 2.25]], 3, 8, 1, 1, 1.0)
      hatch(b, 0.8, 1.95, 1.5, 0.35, 0.12)
      return b.done(false)
    }
    case 'arty': {
      // Self-propelled howitzer: big boxy turret at the back, very long gun raised over the nose
      tracks(b, 7.4, 3.4)
      b.side([[-3.7, 0.62], [3.15, 0.62], [3.7, 0.95], [2.4, 1.3], [-3.65, 1.3], [-3.72, 1.1]], -1.6, 1.6)
      b.turret = [0, -1.2]
      b.plates(1.3, 1.35, [[-1.55, -3.5], [1.55, -3.5], [1.55, 0.4], [1.15, 1.0], [-1.15, 1.0], [-1.55, 0.4]], 0.92)
      b.plates(1.65, 0.75, [[-0.5, 0.9], [0.5, 0.9], [0.42, 1.35], [-0.42, 1.35]], 0.9, 3)
      barrel(b, 0, 2.0, 1.2, 8.4, 0.15, 3, 0.15)
      hatch(b, 0.8, 2.65, -1.6, 0.4, 0.2)
      b.box(-0.8, 2.75, -0.8, 0.4, 0.25, 0.5, 2)
      b.turret = null
      return b.done(false)
    }
    case 'drone':
      b.loft(0, [[-2.6, 0.2, 0.2, 0, 0.5], [-1.8, 0.5, 0.5, 0, 0.5], [1.4, 0.6, 0.6, 0, 0.5], [2.4, 0.2, 0.3, -0.05, 0.5]])
      b.wing(0.4, 0.05, 0.6, 3.8, 0.1, 0.35, 0, 0.12)
      b.wing(-2.2, 0.15, 0.45, 0.9, 0.2, 0.25, 3, 0.06)
      b.lathe('y', [0, -0.3, 1.6], [[0, -0.2], [0.2, -0.1], [0.2, 0.05], [0, 0.1]], 1, 6, 1, 1, 0, false)
      return b.done(true)
    case 'heli': {
      // Utility / transport helicopter: bulky cabin, glass nose, engine hump, tail boom with fin and tail rotor.
      // The main rotor hub sits at the model's origin so the blades can spin around it
      b.loft(0, [[-2.4, 1.6, 1.7, 0, 0.5], [-1.0, 2.3, 2.1, 0, 0.4], [2.2, 2.3, 2.1, 0, 0.4], [3.4, 1.9, 1.7, -0.15, 0.5], [4.4, 1.0, 1.0, -0.35, 0.6], [4.8, 0.4, 0.4, -0.45, 0.8]])
      b.loft(0, [[3.05, 1.95, 0.8, 0.45, 0.5], [3.9, 1.5, 0.6, 0.22, 0.5], [4.5, 0.85, 0.3, -0.05, 0.6]], 2)
      for (const sx of [-1, 1]) {
        b.box(sx * 1.16, 0.25, 0.6, 0.02, 0.9, 1.6, 2)
        b.box(sx * 1.16, 0.35, -1.2, 0.02, 0.5, 0.6, 2)
      }
      b.loft(0, [[-1.7, 1.3, 0.6, 1.25, 0.5], [1.2, 1.4, 0.65, 1.25, 0.5], [1.9, 1.0, 0.45, 1.2, 0.6]], 3)
      for (const sx of [-1, 1]) b.box(sx * 0.55, 1.25, -1.85, 0.3, 0.3, 0.3, 2)
      b.loft(0, [[-2.3, 0.9, 1.0, 0.35, 0.5], [-8.6, 0.35, 0.45, 0.75, 0.5]])
      b.side([[-8.0, 0.6], [-9.0, 0.7], [-9.6, 2.4], [-9.0, 2.4]], -0.07, 0.07, 0)
      b.box(0, 0.75, -8.2, 2.6, 0.08, 0.7, 0)
      for (const [x, z] of [[-1.1, 2.8], [1.1, 2.8], [-1.25, -1.0], [1.25, -1.0]]) {
        b.box(x * 0.8, -0.95, z, 0.08, 0.5, 0.08, 2)
        b.lathe('x', [x, -1.25, z], [[0, -0.09], [0.24, -0.09], [0.24, 0.09], [0, 0.09]], 2, 8, 1, 1, 0, false)
      }
      b.lathe('y', [0, 1.5, 0], [[0.18, 0], [0.18, 0.25], [0.28, 0.3], [0, 0.35]], 2, 8, 1, 1, 0, false)
      for (const a of [0.4, 1.97, 3.54, 5.11]) b.box(Math.sin(a) * 4, 1.82, Math.cos(a) * 4, 0.45, 0.05, 8, 9, 0, a)
      b.lathe('x', [0.32, 1.9, -9.25], [[0, -0.02], [1.4, -0.02], [1.4, 0.02], [0, 0.02]], 10, 16, 1, 1, 0, false)
      b.lathe('y', [0, 1.8, 0], [[0, 0], [8, 0], [8, 0.01], [0, 0.01]], 10, 28, 1, 1, 0, false)
      return b.done(true)
    }
    case 'attackHeli': {
      // Attack helicopter: narrow body, stepped tandem canopy, engines on the sides, stub wings with rocket pods
      // and missiles, chin gun, tail wheel
      b.loft(0, [[-2.6, 0.7, 1.0, 0.1, 0.5], [-1.4, 1.15, 1.6, 0, 0.45], [1.6, 1.05, 1.55, -0.05, 0.45], [3.3, 0.75, 1.05, -0.25, 0.5], [4.2, 0.3, 0.4, -0.42, 0.7]])
      b.loft(0, [[0.5, 0.88, 0.7, 0.85, 0.5], [1.55, 0.84, 0.62, 0.8, 0.5]], 2)
      b.loft(0, [[1.85, 0.82, 0.55, 0.55, 0.5], [3.0, 0.68, 0.42, 0.22, 0.5], [3.55, 0.38, 0.2, -0.02, 0.6]], 2)
      for (const sx of [-1, 1]) {
        b.loft(sx * 0.82, [[-1.8, 0.55, 0.6, 0.75, 0.6], [0.5, 0.6, 0.62, 0.75, 0.6], [0.8, 0.45, 0.45, 0.75, 0.7]], 3)
        b.box(sx * 0.82, 0.75, -1.95, 0.4, 0.4, 0.3, 2)
      }
      b.box(0, 0.0, 0.1, 3.8, 0.1, 0.95, 3)
      for (const sx of [-1, 1]) {
        b.loft(sx * 1.2, [[-0.8, 0.5, 0.5, -0.38, 0.6], [0.8, 0.5, 0.5, -0.38, 0.6], [1.0, 0.36, 0.36, -0.38, 0.7]], 2)
        for (const dx of [-0.13, 0.13]) b.lathe('z', [sx * 1.85 + dx, -0.3, 0], [[0, -0.6], [0.09, -0.55], [0.09, 0.6], [0, 0.75]], 1, 6, 1, 1, 0, false)
        b.box(sx * 1.85, -0.12, 0, 0.4, 0.1, 0.9, 2)
      }
      b.lathe('y', [0, -0.95, 2.9], [[0, 0], [0.22, 0.1], [0.2, 0.32], [0, 0.4]], 2, 8, 1, 1, 0, false)
      barrel(b, 0, -0.8, 2.95, 4.1, 0.05, 2, 0, false)
      b.loft(0, [[-2.4, 0.6, 0.7, 0.3, 0.5], [-8.4, 0.3, 0.4, 0.5, 0.5]])
      b.side([[-7.7, 0.4], [-8.6, 0.5], [-9.0, 2.3], [-8.4, 2.3]], -0.06, 0.06, 0)
      b.box(0, 0.45, -7.6, 2.0, 0.06, 0.6, 0)
      for (const [x, z] of [[-1.0, 1.4], [1.0, 1.4]]) {
        b.box(x * 0.85, -0.8, z, 0.08, 0.6, 0.08, 2)
        b.lathe('x', [x, -1.15, z], [[0, -0.09], [0.22, -0.09], [0.22, 0.09], [0, 0.09]], 2, 8, 1, 1, 0, false)
      }
      b.lathe('x', [0, -0.1, -8.0], [[0, -0.05], [0.15, -0.05], [0.15, 0.05], [0, 0.05]], 2, 8, 1, 1, 0, false)
      b.lathe('y', [0, 1.0, 0], [[0.16, 0], [0.16, 0.3], [0.24, 0.35], [0, 0.4]], 2, 8, 1, 1, 0, false)
      for (const a of [0.2, 1.77, 3.34, 4.91]) b.box(Math.sin(a) * 3.6, 1.35, Math.cos(a) * 3.6, 0.42, 0.05, 7.2, 9, 0, a)
      b.lathe('x', [0.28, 1.75, -8.75], [[0, -0.02], [1.3, -0.02], [1.3, 0.02], [0, 0.02]], 10, 16, 1, 1, 0, false)
      b.lathe('y', [0, 1.33, 0], [[0, 0], [7.3, 0], [7.3, 0.01], [0, 0.01]], 10, 28, 1, 1, 0, false)
      return b.done(true)
    }
    case 'jet':
      b.loft(0, [[-7.8, 1.1, 0.9, 0, 0.4], [-5.5, 1.9, 1.3, 0, 0.4], [2.0, 1.7, 1.3, 0, 0.4], [5.0, 1.1, 1.0, -0.05, 0.5], [7.6, 0.4, 0.4, -0.1, 0.5], [8.4, 0.05, 0.05, -0.1, 0.5]])
      b.loft(0, [[2.4, 0.4, 0.3, 0.55, 0.5], [3.2, 0.75, 0.6, 0.75, 0.5], [4.4, 0.7, 0.55, 0.7, 0.5], [5.4, 0.3, 0.25, 0.5, 0.5]], 2)
      for (const sx of [-1, 1]) b.loft(sx * 1.05, [[-0.5, 0.7, 0.9, -0.1, 0.3], [2.4, 0.7, 0.9, -0.1, 0.3]], 2)
      b.wing(0.4, 0, 6.2, 5.6, 3.6, 1.3, 0, 0.3, 0.6)
      b.wing(-5.8, 0.1, 2.4, 2.8, 1.2, 0.9, 0, 0.16, 0.6)
      for (const sx of [-1, 1]) b.side([[-4.4, 0.6], [-6.6, 0.6], [-7.6, 2.8], [-6.6, 2.8]], sx * 0.5 - 0.05, sx * 0.5 + 0.05, 0)
      return b.done(true)
    case 'bomber':
      b.loft(0, [[-21, 1.2, 1.2, 0.3, 0.5], [-16, 3.4, 3.0, 0, 0.5], [10, 3.6, 3.2, 0, 0.5], [17, 2.4, 2.4, -0.2, 0.5], [21, 0.8, 0.9, -0.3, 0.5], [22, 0.1, 0.1, -0.3, 0.5]])
      b.loft(0, [[14, 0.9, 0.5, 1.4, 0.5], [15.5, 1.6, 0.9, 1.6, 0.5], [17.5, 1.3, 0.7, 1.4, 0.5], [18.6, 0.4, 0.3, 1.1, 0.5]], 2)
      b.wing(4, 0, 12, 23, 10, 3, 0, 0.9, 1.2)
      for (const x of [-12, -7, 7, 12]) b.loft(x, [[-3 - Math.abs(x) * 0.4, 1.0, 1.0, -0.9, 0.5], [3.2 - Math.abs(x) * 0.4, 1.3, 1.3, -0.9, 0.5]], 2)
      b.wing(-18.5, 0.3, 4, 7, 2.2, 1.6, 0, 0.3)
      b.side([[-15, 1.2], [-19.5, 1.2], [-22, 6.5], [-19, 6.5]], -0.15, 0.15, 0)
      return b.done(true)
    case 'cargoPlane':
      b.loft(0, [[-16.5, 1.2, 1.4, 1.2, 0.5], [-12, 4.2, 4.0, 0.3, 0.6], [11, 4.6, 4.6, 0, 0.6], [15.5, 3.6, 3.4, -0.2, 0.6], [18.4, 1.0, 1.2, -0.5, 0.6]])
      b.loft(0, [[14.5, 1.8, 0.6, 1.9, 0.5], [16.2, 1.8, 0.7, 1.4, 0.5]], 2)
      b.wing(2, 2.2, 6, 20, 2, 3.2, 0, 0.7, 1.6)
      for (const x of [-11, -5.5, 5.5, 11]) b.loft(x, [[-1.2, 0.9, 1.0, 1.1, 0.5], [3.0, 1.4, 1.5, 1.1, 0.5], [3.3, 0.6, 0.6, 1.1, 0.5]], 3)
      b.wing(-14.5, 2.6, 3.4, 7, 1.4, 1.8, 0, 0.3)
      b.side([[-11, 2.0], [-15, 2.2], [-17.5, 8.0], [-14.5, 8.0]], -0.18, 0.18, 0)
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
    // Missiles: white bodies, the class colour on the nose (paint 0), each with its own shape
    case 'mAtgm':
      // Short, fat body with a big cruciform wing in the middle and a tracker flare at the tail
      b.lathe('z', [0, 0, 0], [[0.06, -0.6], [0.11, -0.5], [0.11, 0.35], [0.09, 0.5], [0, 0.6]], 1, 8, 1, 1, 0, false)
      b.lathe('z', [0, 0, 0], [[0.1, 0.3], [0.1, 0.5], [0, 0.62]], 0, 8, 1, 1, 0, false)
      b.box(0, 0, -0.05, 0.75, 0.025, 0.22, 1); b.box(0, 0, -0.05, 0.025, 0.75, 0.22, 1)
      return b.done(true)
    case 'mSam':
      // Shoulder / short-range SAM: thin and long, small canards at the nose, fins at the tail
      b.lathe('z', [0, 0, 0], [[0.05, -0.8], [0.06, -0.7], [0.06, 0.6], [0, 0.85]], 1, 8, 1, 1, 0, false)
      b.lathe('z', [0, 0, 0], [[0.06, 0.45], [0.06, 0.62], [0, 0.85]], 0, 8, 1, 1, 0, false)
      b.box(0, 0, 0.45, 0.28, 0.02, 0.1, 1); b.box(0, 0, 0.45, 0.02, 0.28, 0.1, 1)
      b.box(0, 0, -0.68, 0.36, 0.02, 0.14, 1); b.box(0, 0, -0.68, 0.02, 0.36, 0.14, 1)
      return b.done(true)
    case 'mSamBig':
      // Long-range SAM: big, long body with a sharp nose and large tail fins
      b.lathe('z', [0, 0, 0], [[0.16, -2.6], [0.2, -2.4], [0.2, 1.6], [0.1, 2.3], [0, 2.6]], 1, 10, 1, 1, 0, false)
      b.lathe('z', [0, 0, 0], [[0.18, 1.5], [0.18, 1.8], [0.1, 2.3], [0, 2.6]], 0, 10, 1, 1, 0, false)
      b.box(0, 0, -2.2, 1.0, 0.04, 0.5, 1); b.box(0, 0, -2.2, 0.04, 1.0, 0.5, 1)
      return b.done(true)
    case 'mAam':
      // Air-to-air: slender, long strakes along the body, delta fins at the tail
      b.lathe('z', [0, 0, 0], [[0.07, -1.5], [0.08, -1.4], [0.08, 1.1], [0, 1.5]], 1, 8, 1, 1, 0, false)
      b.lathe('z', [0, 0, 0], [[0.08, 0.9], [0.08, 1.15], [0, 1.5]], 0, 8, 1, 1, 0, false)
      b.box(0, 0, 0.1, 0.3, 0.02, 1.4, 1); b.box(0, 0, 0.1, 0.02, 0.3, 1.4, 1)
      b.box(0, 0, -1.3, 0.55, 0.02, 0.3, 1); b.box(0, 0, -1.3, 0.02, 0.55, 0.3, 1)
      return b.done(true)
    case 'mAsm':
      // Air-to-ground: heavy body with flat pop-out wings
      b.lathe('z', [0, 0, 0], [[0.14, -1.6], [0.18, -1.45], [0.18, 1.0], [0.12, 1.45], [0, 1.6]], 1, 8, 1, 1, 0, false)
      b.lathe('z', [0, 0, 0], [[0.17, 0.9], [0.17, 1.1], [0.12, 1.45], [0, 1.6]], 0, 8, 1, 1, 0, false)
      b.box(0, 0, -0.1, 1.5, 0.04, 0.4, 1)
      b.box(0, 0, -1.4, 0.6, 0.03, 0.25, 1); b.box(0, 0, -1.4, 0.03, 0.6, 0.25, 1)
      return b.done(true)
    case 'bomb':
      b.lathe('z', [0, 0, 0], [[0.15, -1.2], [0.28, -0.8], [0.33, 0.2], [0.25, 1.0], [0, 1.4]], 1, 10)
      b.box(0, 0, -1.2, 1.0, 0.05, 0.5, 1); b.box(0, 0, -1.2, 0.05, 1.0, 0.5, 1)
      return b.done(true)
  }
  b.plates(0.3, 1.4, [[-1.2, -3], [1.2, -3], [1.2, 3], [-1.2, 3]], [[-1, -2.8], [1, -2.8], [1, 2.6], [-1, 2.6]])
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

const ALL: ModelKind[] = ['mAtgm', 'mSam', 'mSamBig', 'mAam', 'mAsm', 'tank', 'ifv', 'apc', 'atgm', 'recon', 'drone', 'truck', 'sam', 'shorad', 'mlrs', 'mortar', 'arty', 'heli', 'attackHeli', 'jet', 'bomber', 'cargoPlane', 'shell', 'missile', 'rocket', 'bomb']
export interface RenderMesh {
  pos: Float32Array; nrm: Float32Array; accent: Float32Array; tur: Float32Array; length: number
  /** Size used to keep units the same size on screen when zoomed out: a ground unit's footprint (its shadow,
   *  so a long gun barrel doesn't make the tank look small), an aircraft's length */
  body: number
  air: boolean
}
/** A model for the renderer: accent 1 = bright part, -1 = dark part, 0 = player colour */
export function renderMesh(k: ModelKind): RenderMesh {
  const m = mesh(k)
  let foot = 0
  for (let i = 0; i < m.paint.length; i++) if (m.paint[i] === 5) foot = Math.max(foot, Math.abs(m.pos[i * 3 + 2]) * 2, Math.abs(m.pos[i * 3]) * 2)
  return { tur: m.tur, air: m.air, body: m.air || !foot ? m.length : foot, pos: m.pos, nrm: m.nrm, accent: m.paint.map((p) => (p === 1 ? 1 : p === 2 ? -1 : p === 3 ? -0.25 : p === 4 ? -2 : p === 5 ? -3 : p === 6 ? 2 : p === 7 ? 3 : p === 8 ? 0.35 : p === 9 ? 5 : p === 10 ? 6 : 0)), length: m.length }
}
/** The vehicle, aircraft and shell models (squads are made when first needed) */
export const MODELS = Object.fromEntries(ALL.map((k) => [k, renderMesh(k)])) as Record<string, RenderMesh>
