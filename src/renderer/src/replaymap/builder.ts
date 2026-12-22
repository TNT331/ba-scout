/**
 * Low-poly model building blocks for the replay map: the Builder (boxes, armour plates, lofts, lathes, wings,
 * shadows, turret tagging) and shared parts (tracks, tyres, truck cab, barrels, hatches, crates, soldiers).
 * Models are in metres, +Z forward, +Y up; flat-shaded unless a part asks to be smooth.
 */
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

export class Builder {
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
export const mv = (pts: number[][], oz: number, ox = 0): number[][] => pts.map(([x, z]) => [x + ox, z + oz])
export const rect = (x0: number, x1: number, z0: number, z1: number): number[][] => [[x0, z0], [x1, z0], [x1, z1], [x0, z1]]

/** Tracked running gear: dark tracks with sprocket and idler ends, armoured side skirts over them */
export function tracks(b: Builder, L: number, W: number, skirt = true): void {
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
export function tyres(b: Builder, L: number, W: number, axles: number, r: number, gaps: number[] = []): void {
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
export function truckFront(b: Builder, L: number, W: number, axles: number, cabZ: number, gaps: number[] = []): number {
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
export function barrel(b: Builder, x: number, y: number, z0: number, z1: number, r: number, p = 3, tilt = 0, sleeve = true): void {
  const L = z1 - z0
  const prof = [[r * 1.4, z0], [r * 1.4, z0 + 0.35], [r, z0 + 0.37]]
  if (sleeve) prof.push([r, z0 + L * 0.35], [r * 1.35, z0 + L * 0.36], [r * 1.35, z0 + L * 0.55], [r, z0 + L * 0.56])
  prof.push([r * 0.92, z1 - L * 0.07], [r * 1.3, z1 - L * 0.06], [r * 1.3, z1], [0, z1])
  b.lathe('z', [x, y, 0], prof, p, 8, 1, 1, tilt)
}
/** Small hatch or cupola */
export const hatch = (b: Builder, x: number, y: number, z: number, r: number, h = 0.08, p = 3): void =>
  b.lathe('y', [x, y, z], [[r, 0], [r, h], [r * 0.8, h * 1.6], [0, h * 1.7]], p, 8, 1, 1, 0, false)
/** Wedge turret outline (back to pointed front) */
export const WEDGE = [[-1.55, -2.0], [1.55, -2.0], [1.7, 0.4], [1.1, 1.75], [0.45, 2.0], [-0.45, 2.0], [-1.1, 1.75], [-1.7, 0.4]]

/** One supply box like the game's supply icon: a long low box, its lid split into three panels by dark grooves.
 *  Lies along z, bottom at y0; paint 8 = the player's colour, lightened */
export function ammoBox(b: Builder, x: number, y0: number, z: number, w: number, h: number, d: number, yaw = 0): void {
  const c = Math.cos(yaw), sn = Math.sin(yaw)
  b.box(x, y0 + h / 2, z, w, h, d, 8, 0, yaw)
  for (const f of [-1 / 6, 1 / 6]) {
    const dz = d * f
    b.box(x + sn * dz, y0 + h + 0.004, z + c * dz, w + 0.01, 0.02, 0.07, 2, 0, yaw)
  }
}
/** One soldier as a clean diamond pawn with a small diamond head (style from BA-Briefing), 1.8 m tall */
export function soldier(b: Builder, x: number, z: number, s = 1): void {
  b.shadow(0.5 * s, 0.5 * s)
  const n = 18 * 3
  for (let i = b.pos.length / 3 - n; i < b.pos.length / 3; i++) { b.pos[i * 3] += x; b.pos[i * 3 + 2] += z }
  b.lathe('y', [x, 0, z], [[0, 0], [0.36 * s, 0.75 * s], [0, 1.35 * s]], 0, 4, 1, 1, 0, false)
  b.lathe('y', [x, 0, z], [[0, 1.38 * s], [0.2 * s, 1.58 * s], [0, 1.8 * s]], 0, 4, 1, 1, 0, false)
}

