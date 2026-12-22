import { Builder, type Mesh, mv, rect, tracks, hatch, ammoBox } from '../builder'

// Paints: 0 player colour, 3 darker player colour, 1 bright, 2 dark, 7 dark wood.
// Turrets and launchers are drawn pointing forward (+Z): the renderer turns them from there.

// ───────────────────────────── shared parts ─────────────────────────────

/** Centre the finished vehicle front to back (long guns, ramps), so it is scaled and placed by its overall size */
function fin(b: Builder): Mesh {
  let lo = Infinity, hi = -Infinity
  for (let i = 0; i < b.pos.length / 3; i++) {
    if (b.paint[i] === 4 || b.paint[i] === 5) continue
    const z = b.pos[i * 3 + 2]
    if (z < lo) lo = z
    if (z > hi) hi = z
  }
  const dz = -(lo + hi) / 2
  for (let i = 0; i < b.pos.length / 3; i++) {
    b.pos[i * 3 + 2] += dz
    if (b.tv[i * 3]) b.tv[i * 3 + 2] += dz
  }
  return b.done(false)
}

/** Road wheels at the given z positions (front first) */
function wheels(b: Builder, W: number, r: number, zs: number[], tw = 0.5): void {
  const hw = W / 2
  b.shadow(hw + 0.5, Math.max(...zs.map(Math.abs)) + r + 0.5)
  for (const z of zs) for (const s of [-1, 1]) {
    const x = s * (hw - tw / 2)
    b.lathe('x', [x, r, z], [[0, -tw / 2], [r * 0.82, -tw / 2], [r, -tw / 3], [r, tw / 3], [r * 0.82, tw / 2], [0, tw / 2]], 2, 10, 1, 1, 0, false)
    b.lathe('x', [x + s * (tw / 2 - 0.01), r, z], [[0, -0.03], [r * 0.52, -0.03], [r * 0.42, 0.06], [0, 0.06]], 3, 6, 1, 1, 0, false)
  }
}
/** Tube or barrel from its breech at (x, y, z), pointing forward and raised by `tilt` */
function tube(b: Builder, x: number, y: number, z: number, len: number, r: number, p = 3, tilt = 0, sides = 8): void {
  b.lathe('z', [x, y, z], [[r, 0], [r, len], [0, len]], p, sides, 1, 1, tilt, false)
}
/** Gun: mantlet sleeve, bore evacuator at `evac` (0 = none), muzzle brake of radius factor `brake` */
function gun(b: Builder, x: number, y: number, z: number, len: number, r: number, tilt = 0, p = 3, evac = 0.45, brake = 1.25): void {
  const pr = [[r * 1.5, 0], [r * 1.5, 0.45], [r, 0.47]]
  if (evac) pr.push([r, len * evac], [r * 1.6, len * evac + 0.05], [r * 1.6, len * (evac + 0.17)], [r, len * (evac + 0.17) + 0.05])
  pr.push([r * 0.9, len - 0.42], [r * brake, len - 0.38], [r * brake, len], [0, len])
  b.lathe('z', [x, y, z], pr, p, 8, 1, 1, tilt, false)
}
/** Box of length `len` rising from its rear end (x, y, z) at angle `tilt` */
function raised(b: Builder, x: number, y: number, z: number, w: number, h: number, len: number, tilt: number, p = 0, lift = 0): void {
  const c = Math.cos(tilt), s = Math.sin(tilt)
  b.box(x, y + (s * len) / 2 + c * lift, z + (c * len) / 2 - s * lift, w, h, len, p, tilt)
}
const antenna = (b: Builder, x: number, y: number, z: number, h = 1.5): void => b.box(x, y + h / 2, z, 0.04, h, 0.04, 2)
/** Machine gun on a small pintle; belongs to whatever turret is current */
function mg(b: Builder, x: number, y: number, z: number): void {
  b.box(x, y + 0.14, z, 0.12, 0.3, 0.12, 2)
  b.box(x, y + 0.33, z + 0.1, 0.2, 0.18, 0.55, 2)
  tube(b, x, y + 0.35, z + 0.35, 0.8, 0.045, 2, 0, 5)
}
/** Remote weapon station: its own little turret */
function rws(b: Builder, x: number, y: number, z: number, len = 1.3, r = 0.055): void {
  b.turret = [x, z]
  b.lathe('y', [x, y, z], [[0.36, 0], [0.32, 0.16], [0, 0.17]], 2, 8, 1, 1, 0, false)
  b.box(x, y + 0.36, z, 0.34, 0.34, 0.5, 3)
  b.box(x + 0.32, y + 0.4, z, 0.24, 0.3, 0.38, 2)
  b.box(x - 0.3, y + 0.34, z - 0.05, 0.22, 0.26, 0.4, 0)
  tube(b, x, y + 0.42, z + 0.2, len, r, 2, 0, 6)
  b.turret = null
}
/** Flat windscreen or window strip sloping back from (z0, y0) to (z1, y1) */
const glass = (b: Builder, z0: number, y0: number, z1: number, y1: number, hw: number): void =>
  b.side([[z0, y0], [z0 + 0.05, y0 + 0.01], [z1 + 0.05, y1 + 0.01], [z1, y1]], -hw, hw, 2)
/** Fuel drums across the back of a Russian hull, and the unditching log */
function drums(b: Builder, y: number, z: number, hw: number): void {
  for (const s of [-1, 1]) b.lathe('x', [s * hw * 0.52, y, z], [[0, -0.55], [0.32, -0.55], [0.32, 0.55], [0, 0.55]], 3, 8, 1, 1, 0, false)
  b.lathe('x', [0, y - 0.45, z - 0.1], [[0, -hw], [0.17, -hw], [0.17, hw], [0, hw]], 7, 6, 1, 1, 0, false)
}

// ───────────────────────────── hulls ─────────────────────────────

/** M2 Bradley hull: tall, short glacis, armoured skirts, rear ramp */
function bradleyHull(b: Builder): void {
  tracks(b, 6.5, 3.3)
  b.side([[-3.25, 0.62], [2.9, 0.62], [3.3, 1.15], [1.7, 1.75], [0.7, 2.0], [-3.2, 2.0], [-3.27, 1.8]], -1.55, 1.55)
  for (const s of [-1, 1]) b.box(s * 1.66, 0.98, -0.15, 0.1, 0.62, 5.7, 3)
  b.box(0, 1.3, -3.28, 1.7, 1.1, 0.07, 3)
  b.box(-0.75, 1.92, 1.4, 0.9, 0.05, 0.7, 2)
  hatch(b, -0.75, 1.98, 0.55, 0.33)
  b.box(0, 2.03, -2.3, 1.4, 0.06, 1.1, 3)
  for (const s of [-1, 1]) antenna(b, s * 1.3, 2.0, -3.0)
}
/** BMP hull: very low, long pointed boat nose, exposed wheels, two rear doors */
function bmpHull(b: Builder, L = 6.8, W = 3.15): void {
  tracks(b, L, W, false)
  const h = L / 2, w = W / 2 - 0.05
  b.side([[-h, 0.8], [h - 0.6, 0.6], [h + 0.35, 1.05], [h - 2.2, 1.52], [-h, 1.55]], -w + 0.1, w - 0.1)
  for (const s of [-1, 1]) b.box(s * (w - 0.25), 0.98, -0.2, 0.6, 0.14, L - 0.9, 0)
  for (let i = 0; i < 4; i++) b.box(0, 1.17 + i * 0.09, h - 0.55 - i * 0.38, W - 0.9, 0.05, 0.1, 3)
  for (const s of [-1, 1]) {
    b.box(s * 0.68, 1.62, -h + 1.0, 0.95, 0.14, 1.5, 3)
    b.box(s * 0.6, 1.12, -h - 0.05, 0.85, 0.75, 0.14, 3)
  }
}
/** Stryker hull: tall flat sides, long sloped nose, eight close-spaced wheels */
function strykerHull(b: Builder): void {
  wheels(b, 2.95, 0.55, [2.35, 0.95, -0.7, -2.1])
  b.side([[-3.45, 0.55], [2.9, 0.55], [3.4, 1.0], [-3.45, 1.0]], -0.95, 0.95, 2)
  b.side([[-3.55, 1.05], [3.2, 0.95], [3.75, 1.35], [1.7, 2.15], [-3.5, 2.15], [-3.6, 1.9]], -1.42, 1.42)
  for (const s of [-1, 1]) {
    b.box(s * 1.47, 1.3, -0.3, 0.12, 0.28, 6.1, 3)
    b.box(s * 1.38, 1.85, -2.1, 0.16, 0.45, 1.9, 3)
    antenna(b, s * 1.15, 2.15, -3.2)
  }
  hatch(b, -0.75, 2.02, 1.65, 0.32, 0.08)
  b.box(0.75, 2.05, 1.3, 0.8, 0.08, 0.8, 2)
  for (const s of [-1, 1]) hatch(b, s * 0.65, 2.15, -2.4, 0.38, 0.05)
  b.box(0, 1.45, -3.62, 1.3, 1.0, 0.06, 3)
}
/** BTR-80/82 hull: low boat shape with sloped-in sides, wheels in two pairs with a gap */
function btrHull(b: Builder): void {
  wheels(b, 2.95, 0.58, [2.55, 1.2, -0.95, -2.3])
  b.side([[-3.7, 0.65], [3.0, 0.65], [3.85, 1.2], [3.0, 1.35], [-3.7, 1.35]], -1.0, 1.0, 0)
  const bot = [[-1.45, -3.7], [1.45, -3.7], [1.45, 2.5], [0.75, 3.85], [-0.75, 3.85], [-1.45, 2.5]]
  const top = [[-1.05, -3.6], [1.05, -3.6], [1.05, 1.7], [0.6, 2.6], [-0.6, 2.6], [-1.05, 1.7]]
  b.plates(1.15, 0.75, bot, top)
  b.side([[2.55, 1.92], [1.95, 1.93], [1.95, 1.98], [2.55, 1.97]], -0.8, 0.8, 2)
  for (const s of [-1, 1]) {
    b.box(s * 1.33, 1.4, -0.05, 0.15, 0.3, 0.75, 2)
    antenna(b, s * 0.9, 1.9, -3.1)
  }
  for (const z of [-1.7, -2.6]) b.box(0, 1.92, z, 1.5, 0.06, 0.65, 3)
}
/** M113: a plain box with an angled front plate */
function m113Hull(b: Builder, h = 1.95): void {
  tracks(b, 4.9, 2.7, false)
  b.side([[-2.45, 0.6], [2.05, 0.6], [2.55, 1.15], [1.6, h], [-2.45, h]], -1.34, 1.34)
  for (const s of [-1, 1]) b.box(s * 1.35, 0.95, -0.2, 0.08, 0.3, 4.4, 3)
  b.side([[2.45, 1.3], [2.52, 1.32], [1.85, h - 0.08], [1.78, h - 0.1]], -1.05, 1.05, 3)
  b.box(0, 1.25, -2.48, 1.6, 1.2, 0.07, 3)
  hatch(b, -0.7, h, 0.95, 0.33)
  antenna(b, 1.1, h, -2.2)
}
/** MT-LB: very low and wide, flat roof, engine amidships, little turret at the front right */
function mtlbHull(b: Builder, turret = true): void {
  tracks(b, 6.4, 2.9, false)
  b.side([[-3.2, 0.7], [2.7, 0.65], [3.4, 1.0], [2.0, 1.58], [-3.2, 1.6]], -1.45, 1.45)
  b.box(0, 1.62, -0.1, 1.9, 0.05, 0.9, 2)
  for (const s of [-1, 1]) {
    b.box(s * 0.62, 1.43, 2.42, 0.75, 0.05, 0.45, 2, -0.38)
    b.box(s * 1.2, 1.7, -1.6, 0.4, 0.18, 1.6, 3)
    b.box(s * 0.55, 1.15, -3.22, 0.85, 0.7, 0.07, 3)
  }
  if (turret) {
    b.turret = [0.65, 1.25]
    b.lathe('y', [0.65, 1.58, 1.25], [[0.52, 0], [0.42, 0.34], [0, 0.4]], 3, 8, 1, 1, 0, false)
    tube(b, 0.65, 1.78, 1.5, 1.2, 0.045, 2, 0, 5)
    b.turret = null
  }
}
/** Humvee body: wide, flat hood, upright windscreen */
function humveeHull(b: Builder, back = true): void {
  wheels(b, 2.35, 0.52, [1.6, -1.6], 0.5)
  b.side([[-2.4, 0.65], [2.35, 0.65], [2.45, 1.05], [2.3, 1.32], [0.85, 1.42], [-2.4, 1.42]], -0.85, 0.85)
  for (const s of [-1, 1]) for (const z of [1.6, -1.6]) b.box(s * 0.97, 1.16, z, 0.48, 0.12, 1.25, 3)
  if (back) {
    b.side([[-1.55, 1.42], [0.85, 1.42], [0.55, 2.1], [-1.45, 2.1]], -1.12, 1.12)
    glass(b, 0.82, 1.52, 0.6, 2.02, 0.95)
    for (const s of [-1, 1]) b.box(s * 1.12, 1.8, -0.4, 0.03, 0.38, 1.5, 2)
    b.box(0, 1.55, -2.0, 1.9, 0.3, 0.75, 3)
  }
  b.box(0, 1.1, 2.45, 1.2, 0.35, 0.08, 2)
  antenna(b, -0.95, 1.42, -2.25, 1.6)
}
/** GAZ Tigr: tall rounded armoured body, short sloped nose */
function tigrHull(b: Builder): void {
  wheels(b, 2.45, 0.6, [1.75, -1.65], 0.55)
  b.side([[-2.7, 0.75], [2.7, 0.75], [2.85, 1.3], [2.5, 1.55], [1.4, 1.75], [0.85, 2.3], [-2.6, 2.3], [-2.75, 1.9]], -1.0, 1.0)
  b.loft(0, [[-2.55, 1.9, 0.2, 2.3, 0.9], [0.8, 1.9, 0.2, 2.3, 0.9]], 0)
  for (const s of [-1, 1]) {
    for (const z of [1.75, -1.65]) b.box(s * 1.08, 1.33, z, 0.34, 0.16, 1.45, 3)
    for (const z of [0.35, -0.65, -1.65]) b.box(s * 1.0, 1.92, z, 0.03, 0.34, 0.68, 2)
    antenna(b, s * 0.8, 2.35, -2.45, 1.2)
  }
  glass(b, 1.37, 1.82, 0.94, 2.25, 0.85)
  b.box(0, 1.15, 2.82, 1.3, 0.4, 0.08, 2)
}
/** Cab-over truck: flat-nosed cab from z0 to z1 */
function flatCab(b: Builder, z0: number, z1: number, W: number, y: number, h = 1.5): void {
  const hw = W / 2
  b.side([[z0, y], [z1, y], [z1, y + h * 0.5], [z1 - 0.2, y + h], [z0, y + h]], -hw, hw)
  glass(b, z1 - 0.02, y + h * 0.56, z1 - 0.18, y + h * 0.92, hw - 0.12)
  for (const s of [-1, 1]) {
    b.box(s * (hw + 0.01), y + h * 0.72, (z0 + z1) / 2 + 0.1, 0.03, h * 0.32, (z1 - z0) * 0.55, 2)
    b.box(s * (hw + 0.14), y + h * 0.7, z1 - 0.1, 0.1, 0.4, 0.14, 2)
  }
  b.box(0, y - 0.1, z1 + 0.05, W - 0.1, 0.35, 0.16, 2)
}
/** Ural: long bonnet, separate flat fenders, rounded cab behind it */
function uralCab(b: Builder, zf: number, W: number, y: number): void {
  const hw = W / 2
  b.loft(0, [[zf - 1.55, 1.45, 0.85, y + 0.38, 0.5], [zf, 1.2, 0.72, y + 0.32, 0.6]])
  b.box(0, y + 0.3, zf + 0.03, 0.9, 0.55, 0.08, 2)
  for (const s of [-1, 1]) b.box(s * (hw - 0.3), y + 0.22, zf - 0.75, 0.66, 0.14, 1.4, 3)
  b.side([[zf - 3.0, y], [zf - 1.55, y], [zf - 1.55, y + 0.85], [zf - 1.75, y + 1.5], [zf - 3.0, y + 1.55]], -hw, hw)
  glass(b, zf - 1.55, y + 0.92, zf - 1.71, y + 1.42, hw - 0.12)
  for (const s of [-1, 1]) b.box(s * (hw + 0.01), y + 1.12, zf - 2.25, 0.03, 0.42, 0.75, 2)
  b.box(0, y - 0.15, zf + 0.15, W, 0.28, 0.18, 2)
}
const chassis = (b: Builder, z0: number, z1: number, y: number): void => b.box(0, y - 0.2, (z0 + z1) / 2, 1.25, 0.4, z1 - z0, 2)
/** 8x8 launcher truck (MZKT/BAZ): wide low cab at the front, long deck; returns the deck height */
function heavy8(b: Builder, L: number): number {
  const h = L / 2
  wheels(b, 3.05, 0.7, [h - 1.25, h - 2.8, -h + 2.55, -h + 1.0], 0.6)
  chassis(b, -h, h - 0.2, 1.4)
  flatCab(b, h - 2.0, h, 3.05, 1.3, 1.35)
  b.box(0, 1.55, (h - 2.4 - h) / 2, 3.0, 0.3, L - 2.4, 3)
  return 1.7
}

/** Box of launch tubes: a shell with `nx` × `ny` dark muzzle holes on its front face */
function pod(b: Builder, x: number, y: number, z: number, w: number, h: number, len: number, nx: number, ny: number, p = 0, tilt = 0): void {
  raised(b, x, y, z, w, h, len, tilt, p)
  const c = Math.cos(tilt), s = Math.sin(tilt), r = Math.min(w / nx, h / ny) * 0.36
  for (let i = 0; i < nx; i++) for (let j = 0; j < ny; j++) {
    const off = -h / 2 + (h / ny) * (j + 0.5)
    tube(b, x - w / 2 + (w / nx) * (i + 0.5), y + s * len + c * off, z + c * len - s * off, 0.07, r, 2, tilt, 6)
  }
}

export const GROUND: Record<string, (b: Builder) => Mesh> = {
  // ── Main battle tanks ──
  // M1 Abrams (also Leopard 2, M60): long flat hull, huge angular turret with a long bustle, one clean 120 mm
  'mbt.us': (b) => {
    tracks(b, 7.8, 3.7)
    b.side([[-3.9, 0.62], [3.3, 0.62], [3.95, 0.98], [1.9, 1.32], [-3.85, 1.38], [-3.95, 1.1]], -1.75, 1.75)
    for (const s of [-1, 1]) b.box(s * 1.82, 0.93, -0.2, 0.1, 0.55, 7.0, 0)
    b.box(0, 1.4, -2.95, 2.5, 0.05, 1.5, 2)
    b.box(0, 1.0, -3.95, 2.4, 0.45, 0.08, 2)
    b.turret = [0, -0.35]
    const T = [[-1.45, -2.9], [1.45, -2.9], [1.75, -0.9], [1.7, 0.5], [0.5, 1.75], [-0.5, 1.75], [-1.7, 0.5], [-1.75, -0.9]]
    b.plates(1.34, 0.78, T, 0.9)
    b.plates(1.5, 0.45, rect(-1.45, 1.45, -3.5, -2.75), 0.96, 3)
    b.box(0, 1.73, 1.72, 0.8, 0.5, 0.45, 3)
    gun(b, 0, 1.74, 1.85, 4.9, 0.12, 0, 3, 0.48, 1.1)
    b.box(0.85, 2.22, 0.45, 0.55, 0.3, 0.6, 3)
    b.box(0.85, 2.23, 0.76, 0.4, 0.2, 0.05, 2)
    hatch(b, 0.72, 2.1, -0.65, 0.42, 0.16)
    mg(b, 0.72, 2.3, -0.55)
    hatch(b, -0.72, 2.1, -0.65, 0.36, 0.05)
    b.lathe('y', [-0.75, 2.1, 0.2], [[0.24, 0], [0.24, 0.42], [0, 0.46]], 2, 8, 1, 1, 0, false)
    for (const s of [-1, 1]) {
      b.box(s * 1.66, 1.82, -0.55, 0.22, 0.26, 0.6, 2)
      b.box(s * 0.7, 2.14, -2.2, 0.85, 0.08, 1.0, 3)
      antenna(b, s * 1.25, 2.1, -2.75)
    }
    b.turret = null
    return fin(b)
  },
  // T-72 / T-80 / T-90: low hull, round turret wrapped in ERA wedges, ERA on the glacis, fuel drums and log
  'mbt.ru': (b) => {
    tracks(b, 6.9, 3.55, false)
    b.side([[-3.45, 0.62], [3.0, 0.62], [3.55, 0.9], [1.6, 1.25], [-3.45, 1.28]], -1.45, 1.45)
    for (const s of [-1, 1]) {
      b.box(s * 1.58, 0.98, 0, 0.55, 0.1, 6.8, 0)
      for (let i = 0; i < 5; i++) b.box(s * 1.82, 0.8, 2.5 - i * 0.9, 0.14, 0.45, 0.8, 3)
      b.box(s * 1.55, 1.18, -1.9, 0.45, 0.28, 2.0, 3)
    }
    for (let r = 0; r < 2; r++) for (let i = -2; i <= 2; i++) b.box(i * 0.56, 1.13 + r * 0.11, 2.75 - r * 0.6, 0.5, 0.12, 0.5, 3, -0.18)
    drums(b, 1.35, -3.65, 1.6)
    b.turret = [0, -0.1]
    b.lathe('y', [0, 1.24, -0.1], [[1.5, 0], [1.46, 0.28], [1.15, 0.56], [0.55, 0.72], [0, 0.75]], 0, 14, 1, 1.05, 0, false)
    for (const s of [-1, 1]) {
      // Kontakt-5 V-shaped cheek blocks
      b.box(s * 0.62, 1.58, 1.33, 0.85, 0.45, 0.55, 3, 0, s * 0.42)
      b.box(s * 1.28, 1.56, 0.8, 0.75, 0.42, 0.5, 3, 0, s * 0.95)
      b.box(s * 1.52, 1.52, 0.02, 0.35, 0.36, 0.7, 3)
      for (let i = 0; i < 3; i++) tube(b, s * (1.45 - i * 0.08), 1.62 + i * 0.05, -0.75 - i * 0.18, 0.4, 0.07, 2, 0.6, 5)
      antenna(b, s * 0.8, 1.7, -1.2)
    }
    b.plates(1.35, 0.45, rect(-1.0, 1.0, -2.0, -1.35), 0.92, 3)
    gun(b, 0, 1.62, 1.3, 5.0, 0.115, 0, 2, 0.42, 1.15)
    hatch(b, 0.62, 1.88, -0.35, 0.4, 0.18)
    mg(b, 0.62, 2.12, -0.3)
    hatch(b, -0.62, 1.88, -0.3, 0.32, 0.06)
    b.box(-0.65, 2.02, 0.35, 0.4, 0.3, 0.45, 2)
    b.turret = null
    return fin(b)
  },

  // ── Light tanks ──
  // M10 Booker / M8 AGS: compact tall hull, boxy turret with a 105 mm and a commander's sight
  'lightTank.us': (b) => {
    tracks(b, 6.4, 3.25)
    b.side([[-3.2, 0.62], [2.75, 0.62], [3.25, 1.05], [1.8, 1.55], [-3.15, 1.55], [-3.25, 1.3]], -1.55, 1.55)
    b.box(0, 1.57, -2.4, 2.1, 0.05, 1.1, 2)
    for (const s of [-1, 1]) b.box(s * 1.66, 0.98, -0.2, 0.08, 0.55, 5.6, 3)
    b.turret = [0, -0.25]
    b.plates(1.55, 0.85, [[-1.25, -2.0], [1.25, -2.0], [1.35, 0.35], [0.75, 1.2], [-0.75, 1.2], [-1.35, 0.35]], 0.86)
    b.plates(1.7, 0.45, rect(-1.0, 1.0, -2.55, -1.9), 0.95, 3)
    gun(b, 0, 1.98, 1.15, 3.6, 0.1, 0, 3, 0.4, 1.5)
    b.box(0.6, 2.55, 0.0, 0.4, 0.32, 0.4, 2)
    hatch(b, 0.6, 2.4, -0.8, 0.36, 0.1)
    hatch(b, -0.6, 2.4, -0.7, 0.32, 0.06)
    mg(b, -0.6, 2.45, -0.4)
    antenna(b, -0.9, 2.4, -1.7)
    b.turret = null
    return fin(b)
  },
  // 2S25 Sprut-SD (PT-76, Uran-9): small flat airborne hull carrying a very long 125 mm
  'lightTank.ru': (b) => {
    tracks(b, 6.0, 3.0, false)
    b.side([[-3.0, 0.75], [2.35, 0.62], [3.2, 0.98], [1.7, 1.35], [-3.0, 1.38]], -1.3, 1.3)
    for (const s of [-1, 1]) b.box(s * 1.28, 0.97, -0.1, 0.5, 0.1, 5.8, 0)
    for (const s of [-1, 1]) b.lathe('z', [s * 0.75, 1.0, -3.15], [[0, 0], [0.2, 0.05], [0.2, 0.2], [0, 0.22]], 2, 8, 1, 1, 0, false)
    b.turret = [0, -0.5]
    b.plates(1.36, 0.6, [[-0.95, -1.7], [0.95, -1.7], [1.25, -0.4], [0.6, 0.85], [-0.6, 0.85], [-1.25, -0.4]], 0.78)
    b.plates(1.45, 0.38, rect(-0.75, 0.75, -2.3, -1.6), 0.9, 3)
    gun(b, 0, 1.7, 0.65, 5.3, 0.11, 0, 2, 0.45, 1.6)
    hatch(b, 0.45, 1.96, -0.85, 0.3, 0.08)
    b.box(-0.45, 2.08, -0.4, 0.32, 0.25, 0.35, 2)
    antenna(b, 0.6, 1.9, -1.5, 1.7)
    b.turret = null
    return fin(b)
  },

  // ── Infantry fighting vehicles ──
  // M2/M3 Bradley (CV90): tall hull, big two-man turret with 25 mm and the twin TOW box on its left
  'ifv.us': (b) => {
    bradleyHull(b)
    b.turret = [0.15, -0.35]
    b.plates(2.0, 0.68, [[-0.85, -1.4], [1.2, -1.4], [1.25, 0.1], [0.75, 0.75], [-0.45, 0.75], [-0.85, 0.2]], 0.84)
    b.box(0.2, 2.3, 0.75, 0.6, 0.4, 0.4, 3)
    gun(b, 0.2, 2.3, 0.8, 2.6, 0.065, 0, 2, 0, 1.6)
    b.box(-1.18, 2.42, -0.3, 0.55, 0.52, 1.35, 3)
    for (const x of [-1.31, -1.05]) b.box(x, 2.42, 0.39, 0.2, 0.3, 0.03, 2)
    b.box(0.65, 2.77, -0.1, 0.38, 0.26, 0.4, 2)
    hatch(b, 0.65, 2.68, -0.85, 0.34, 0.1)
    hatch(b, -0.3, 2.68, -0.8, 0.28, 0.06)
    b.turret = null
    return fin(b)
  },
  // BMP-2 / BMP-3 (BMD): very low boat hull, flat cone turret with 100 mm and 30 mm side by side
  'ifv.ru': (b) => {
    bmpHull(b)
    b.turret = [0, -0.1]
    b.lathe('y', [0, 1.54, -0.1], [[1.2, 0], [1.05, 0.3], [0.7, 0.55], [0, 0.6]], 0, 12, 1, 1.05, 0, false)
    b.box(0, 1.84, 0.95, 0.75, 0.35, 0.45, 3)
    gun(b, -0.1, 1.86, 1.0, 2.0, 0.11, 0, 3, 0, 1.0)
    gun(b, 0.24, 1.86, 1.0, 2.8, 0.05, 0, 2, 0, 1.4)
    hatch(b, 0.45, 2.1, -0.3, 0.3, 0.1)
    hatch(b, -0.45, 2.1, -0.3, 0.28, 0.08)
    b.box(-0.55, 2.2, 0.25, 0.3, 0.2, 0.3, 2)
    for (const s of [-1, 1]) b.box(s * 1.05, 1.82, -0.6, 0.22, 0.24, 0.55, 2)
    antenna(b, 0.6, 2.0, -0.9)
    b.turret = null
    return fin(b)
  },

  // ── Wheeled IFVs ──
  // ACV (Vilkas): bulky amphibious 8x8 with a boat bow, high flat roof, compact 30 mm turret
  'wheeledIfv.us': (b) => {
    wheels(b, 3.15, 0.65, [2.6, 1.05, -0.8, -2.35])
    b.side([[-3.7, 0.7], [3.0, 0.7], [3.4, 1.15], [-3.7, 1.15]], -0.95, 0.95, 2)
    b.side([[-3.75, 1.2], [3.2, 1.0], [4.05, 1.75], [2.5, 2.45], [-3.65, 2.45], [-3.8, 2.1]], -1.55, 1.55)
    b.side([[3.2, 1.0], [4.05, 1.75], [4.15, 1.7], [3.3, 0.92]], -1.45, 1.45, 3)
    for (const s of [-1, 1]) {
      b.box(s * 1.57, 2.05, -0.6, 0.1, 0.45, 5.4, 3)
      hatch(b, s * 0.75, 2.45, -2.3, 0.42, 0.06)
      antenna(b, s * 1.35, 2.45, -3.45)
    }
    glass(b, 3.55, 2.0, 2.9, 2.29, 0.95)
    b.turret = [0, 0.1]
    b.plates(2.45, 0.55, [[-0.7, -0.8], [0.7, -0.8], [0.75, 0.3], [0.4, 0.8], [-0.4, 0.8], [-0.75, 0.3]], 0.82, 3)
    gun(b, 0, 2.75, 0.65, 2.4, 0.07, 0, 2, 0, 1.6)
    b.box(0.45, 3.1, -0.15, 0.34, 0.28, 0.4, 2)
    b.turret = null
    return fin(b)
  },
  // K-16 Bumerang (BTR-90): wide sloped 8x8, flat unmanned Epoch turret with 30 mm and Kornet tubes
  'wheeledIfv.ru': (b) => {
    wheels(b, 3.2, 0.68, [2.55, 0.95, -1.05, -2.6], 0.55)
    b.side([[-3.8, 0.75], [3.2, 0.75], [3.85, 1.2], [-3.8, 1.2]], -0.95, 0.95, 2)
    b.plates(1.2, 0.95, [[-1.6, -3.85], [1.6, -3.85], [1.6, 2.4], [0.9, 4.1], [-0.9, 4.1], [-1.6, 2.4]], [[-1.25, -3.75], [1.25, -3.75], [1.25, 1.2], [0.65, 2.1], [-0.65, 2.1], [-1.25, 1.2]])
    for (const s of [-1, 1]) {
      b.box(s * 1.5, 1.4, -0.7, 0.18, 0.3, 5.2, 3)
      antenna(b, s * 1.1, 2.15, -3.4)
      hatch(b, s * 0.6, 2.15, -2.7, 0.36, 0.05)
    }
    b.turret = [0, -0.3]
    b.lathe('y', [0, 2.15, -0.3], [[0.8, 0], [0.8, 0.2], [0, 0.21]], 2, 10, 1, 1, 0, false)
    b.plates(2.32, 0.45, [[-0.75, -1.45], [0.75, -1.45], [0.6, 0.55], [-0.6, 0.55]], 0.85)
    gun(b, 0, 2.55, 0.45, 2.9, 0.075, 0, 2, 0, 1.6)
    for (const s of [-1, 1]) for (const y of [2.42, 2.7]) {
      tube(b, s * 0.98, y, -1.05, 1.45, 0.13, 3)
      tube(b, s * 0.98, y, 0.4, 0.05, 0.09, 2)
    }
    b.box(-0.3, 2.92, -0.4, 0.34, 0.3, 0.34, 2)
    b.turret = null
    return fin(b)
  },

  // ── Wheeled APCs ──
  // Stryker (LAV-25): flat-sided 8x8 with a remote .50 cal
  'apc.us': (b) => {
    strykerHull(b)
    rws(b, 0.15, 2.15, 0.15)
    return fin(b)
  },
  // BTR-80 / BTR-82A: boat hull, gap between the wheel pairs, small cone turret with 30 mm
  'apc.ru': (b) => {
    btrHull(b)
    b.turret = [0, 0.4]
    b.lathe('y', [0, 1.9, 0.4], [[0.78, 0], [0.55, 0.45], [0, 0.48]], 3, 10, 1, 1, 0, false)
    b.box(0, 2.18, 0.95, 0.4, 0.28, 0.35, 0)
    gun(b, 0.05, 2.18, 1.0, 2.2, 0.055, 0, 2, 0, 1.7)
    b.box(-0.35, 2.45, 0.4, 0.26, 0.24, 0.3, 2)
    b.turret = null
    return fin(b)
  },

  // ── Tracked APCs ──
  // M113A3 / AMPV: tall box with a shielded .50 cal at the commander's hatch
  'trackedApc.us': (b) => {
    m113Hull(b)
    hatch(b, 0, 1.95, -1.3, 0.55, 0.04)
    b.turret = [0.1, 0.2]
    b.lathe('y', [0.1, 1.95, 0.2], [[0.5, 0], [0.5, 0.18], [0, 0.19]], 3, 10, 1, 1, 0, false)
    for (const s of [-1, 1]) b.box(0.1 + s * 0.28, 2.42, 0.55, 0.48, 0.55, 0.07, 0, 0, -s * 0.25)
    b.box(0.1, 2.16, -0.3, 0.9, 0.45, 0.07, 3)
    mg(b, 0.1, 2.1, 0.35)
    b.turret = null
    return fin(b)
  },
  // MT-LB / BTR-D: low flat carrier with its tiny machine-gun turret
  'trackedApc.ru': (b) => {
    mtlbHull(b)
    for (const s of [-1, 1]) hatch(b, s * 0.55, 1.6, -1.9, 0.42, 0.05)
    antenna(b, -1.1, 1.6, -2.9)
    return fin(b)
  },

  // ── Armoured cars ──
  // Humvee / M-ATV: wide 4x4 with a shielded gunner's turret on the roof
  'armoredCar.us': (b) => {
    humveeHull(b)
    b.turret = [0, -0.45]
    b.lathe('y', [0, 2.1, -0.45], [[0.55, 0], [0.55, 0.14], [0, 0.15]], 2, 10, 1, 1, 0, false)
    for (const s of [-1, 1]) {
      b.box(s * 0.33, 2.55, 0.02, 0.55, 0.6, 0.08, 3, 0, -s * 0.3)
      b.box(s * 0.62, 2.45, -0.5, 0.08, 0.42, 0.8, 3)
    }
    mg(b, 0, 2.3, -0.15)
    b.turret = null
    return fin(b)
  },
  // GAZ Tigr (BRDM-2, Typhoon VDV): tall rounded 4x4 with a remote weapon on the roof
  'armoredCar.ru': (b) => {
    tigrHull(b)
    rws(b, 0, 2.38, -0.4, 1.4)
    hatch(b, -0.55, 2.38, 0.35, 0.28, 0.06)
    b.lathe('x', [0, 1.75, -2.85], [[0, -0.2], [0.45, -0.2], [0.45, 0.2], [0, 0.2]], 2, 10, 1, 1, 0, false)
    return fin(b)
  },

  // ── Buggies ──
  // RSOV / IFAV / Wolf: open 4x4 with roll bars, seats, spare wheel and a ring-mounted .50
  'buggy.us': (b) => {
    wheels(b, 2.1, 0.46, [1.5, -1.45], 0.4)
    b.side([[-2.1, 0.55], [2.1, 0.55], [2.2, 1.05], [0.9, 1.15], [0.9, 0.75], [-2.1, 0.75]], -0.72, 0.72)
    for (const s of [-1, 1]) {
      b.box(s * 0.86, 0.98, -0.45, 0.14, 0.45, 2.7, 0)
      b.box(s * 0.88, 1.03, 1.5, 0.45, 0.08, 1.05, 3)
      b.box(s * 0.8, 1.7, -1.15, 0.09, 1.05, 0.09, 2)
      b.box(s * 0.8, 1.45, 0.75, 0.09, 0.6, 0.09, 2)
      b.box(s * 0.8, 2.2, -0.45, 0.09, 0.09, 1.5, 2)
      b.box(s * 0.42, 1.12, 0.05, 0.45, 0.75, 0.14, 2)
    }
    b.box(0, 1.73, 0.75, 1.68, 0.08, 0.08, 2)
    b.box(0, 2.2, -1.15, 1.68, 0.09, 0.09, 2)
    for (const x of [-0.45, 0.45]) b.box(x, 0.98, -1.6, 0.7, 0.45, 0.8, 3)
    b.lathe('z', [0, 1.1, -2.2], [[0, -0.14], [0.44, -0.14], [0.44, 0.14], [0, 0.14]], 2, 10, 1, 1, 0, false)
    b.turret = [0, -0.55]
    b.lathe('y', [0, 2.2, -0.55], [[0.45, 0], [0.45, 0.08], [0, 0.09]], 2, 10, 1, 1, 0, false)
    mg(b, 0, 2.25, -0.4)
    b.turret = null
    return fin(b)
  },
  // Chaborz M-6 / Sarmat / UAZ: skeletal tube-frame buggy with big exposed wheels and a PKM on the hoop
  'buggy.ru': (b) => {
    wheels(b, 2.2, 0.5, [1.55, -1.3], 0.38)
    b.side([[-1.75, 0.5], [1.5, 0.5], [2.1, 0.7], [2.05, 0.95], [0.9, 1.1], [0.8, 0.75], [-1.75, 0.75]], -0.55, 0.55)
    for (const s of [-1, 1]) {
      const x = s * 0.68
      b.box(x, 0.75, -0.3, 0.09, 0.09, 2.6, 2)
      // Hoop: raked front pillar, roof rail, rear stay
      b.box(x, 1.45, 0.65, 0.09, 0.09, 1.35, 2, -0.85)
      b.box(x, 1.95, -0.35, 0.09, 0.09, 1.25, 2)
      b.box(x, 1.45, -1.3, 0.09, 0.09, 1.3, 2, 0.82)
      b.box(x, 1.35, -0.75, 0.09, 1.2, 0.09, 2)
      b.box(s * 0.33, 1.05, -0.15, 0.42, 0.65, 0.16, 3)
    }
    for (const z of [0.25, -0.95]) b.box(0, 1.95, z, 1.45, 0.09, 0.09, 2)
    b.box(0, 1.1, -1.75, 0.9, 0.55, 0.6, 3)
    b.turret = [0, -0.35]
    mg(b, 0, 1.98, -0.35)
    b.turret = null
    return fin(b)
  },

  // ── Tracked reconnaissance ──
  // M7 BFIST / M981 (Scimitar): Bradley hull, turret without TOW but with a big boxed sensor head
  'reconTracked.us': (b) => {
    bradleyHull(b)
    b.turret = [0, -0.4]
    b.plates(2.0, 0.55, [[-0.9, -1.35], [0.9, -1.35], [0.95, 0.15], [0.5, 0.7], [-0.5, 0.7], [-0.95, 0.15]], 0.85)
    gun(b, 0.3, 2.28, 0.65, 1.9, 0.06, 0, 2, 0, 1.4)
    b.box(-0.35, 2.9, -0.25, 0.85, 0.6, 0.75, 3)
    for (const x of [-0.55, -0.15]) b.box(x, 2.92, 0.14, 0.3, 0.3, 0.05, 1)
    hatch(b, 0.5, 2.55, -0.8, 0.32, 0.1)
    b.turret = null
    return fin(b)
  },
  // BRM-3K (BRM-1K, Reostat): BMP hull, wide turret with a surveillance radar dish on a mast
  'reconTracked.ru': (b) => {
    bmpHull(b)
    b.turret = [0, -0.35]
    b.lathe('y', [0, 1.54, -0.35], [[1.3, 0], [1.15, 0.38], [0.8, 0.6], [0, 0.63]], 0, 10, 1, 1.05, 0, false)
    gun(b, 0, 1.85, 0.75, 2.3, 0.055, 0, 2, 0, 1.5)
    b.box(0, 2.45, -1.05, 0.14, 0.8, 0.14, 2)
    b.lathe('z', [0, 2.95, -1.05], [[0, -0.1], [0.55, 0.02], [0.6, 0.1], [0, 0.11]], 1, 10, 1.25, 0.75, 0, false)
    b.box(0.55, 2.28, 0.15, 0.4, 0.35, 0.45, 2)
    hatch(b, -0.5, 2.13, -0.35, 0.32, 0.1)
    antenna(b, -0.8, 2.0, -1.2, 2.0)
    b.turret = null
    return fin(b)
  },

  // ── ATGM cars ──
  // Humvee TOW-2: tube launcher with its sight on a roof ring
  'atgmCar.us': (b) => {
    humveeHull(b)
    b.turret = [0, -0.45]
    b.lathe('y', [0, 2.1, -0.45], [[0.55, 0], [0.55, 0.14], [0, 0.15]], 2, 10, 1, 1, 0, false)
    b.box(0, 2.45, -0.45, 0.18, 0.45, 0.18, 2)
    tube(b, 0, 2.82, -1.25, 1.9, 0.19, 3)
    tube(b, 0, 2.82, 0.6, 0.2, 0.24, 2)
    tube(b, 0, 2.82, -1.35, 0.14, 0.24, 2)
    b.box(-0.34, 2.82, -0.4, 0.3, 0.42, 0.55, 2)
    b.turret = null
    return fin(b)
  },
  // Tigr Kornet-D / BRDM ATGM: two twin Kornet launchers raised out of the roof
  'atgmCar.ru': (b) => {
    tigrHull(b)
    b.box(0, 2.42, -1.2, 1.5, 0.08, 1.7, 2)
    b.turret = [0, -1.1]
    b.box(0, 2.75, -1.2, 0.2, 0.7, 0.2, 2)
    b.box(0, 3.08, -1.2, 1.7, 0.16, 0.2, 2)
    for (const s of [-1, 1]) for (const x of [0.6, 0.95]) {
      tube(b, s * x, 3.18, -1.9, 1.55, 0.15, 3)
      tube(b, s * x, 3.18, -0.35, 0.05, 0.11, 1)
    }
    b.box(0, 3.3, -1.1, 0.4, 0.3, 0.4, 2)
    b.turret = null
    return fin(b)
  },

  // ── Wheeled ATGM carriers ──
  // Stryker ATGM / LAV-AT: armoured twin-TOW head lifted on an arm above the Stryker
  'atgmWheeled.us': (b) => {
    strykerHull(b)
    b.turret = [0, -0.6]
    b.lathe('y', [0, 2.15, -0.6], [[0.6, 0], [0.55, 0.2], [0, 0.21]], 2, 10, 1, 1, 0, false)
    b.box(0, 2.65, -0.8, 0.35, 0.8, 0.4, 3)
    for (const s of [-1, 1]) {
      b.box(s * 0.55, 3.18, -0.5, 0.6, 0.55, 1.7, 0)
      b.box(s * 0.55, 3.18, 0.37, 0.4, 0.38, 0.05, 2)
    }
    b.box(0, 3.15, -0.3, 0.45, 0.45, 0.9, 2)
    b.turret = null
    return fin(b)
  },
  // Kornet-D1: airborne wheeled carrier with two masts of four long Kornet tubes
  'atgmWheeled.ru': (b) => {
    btrHull(b)
    b.turret = [0, -0.4]
    b.box(0, 2.2, -0.4, 0.5, 0.6, 0.5, 2)
    b.box(0, 2.55, -0.4, 1.8, 0.14, 0.3, 2)
    for (const s of [-1, 1]) for (const x of [0.62, 0.96]) for (const y of [2.62, 2.95]) {
      tube(b, s * x, y, -1.15, 1.65, 0.14, 1)
      tube(b, s * x, y, 0.5, 0.05, 0.1, 2)
    }
    b.box(0, 3.0, -0.3, 0.55, 0.42, 0.55, 3)
    b.turret = null
    return fin(b)
  },

  // ── Tracked ATGM carriers ──
  // M901 ITV: M113 with the "hammerhead" TOW turret held high on its arm
  'atgmTracked.us': (b) => {
    m113Hull(b)
    b.turret = [0, -0.4]
    b.lathe('y', [0, 1.95, -0.4], [[0.7, 0], [0.62, 0.32], [0, 0.34]], 3, 10, 1, 1, 0, false)
    b.box(0, 2.65, -0.65, 0.34, 0.85, 0.45, 3)
    for (const s of [-1, 1]) {
      b.box(s * 0.68, 3.28, -0.3, 0.6, 0.6, 1.45, 0)
      for (const y of [3.14, 3.42]) b.box(s * 0.68, y, 0.44, 0.38, 0.22, 0.05, 2)
    }
    b.box(0, 3.22, -0.3, 0.78, 0.45, 0.8, 3)
    b.box(0, 3.22, 0.13, 0.55, 0.25, 0.05, 2)
    b.turret = null
    return fin(b)
  },
  // Shturm-S / Kornet-T: MT-LB with a single launch tube and sight pod on the roof
  'atgmTracked.ru': (b) => {
    mtlbHull(b, false)
    b.turret = [-0.55, 0.3]
    b.box(-0.55, 2.0, 0.3, 0.28, 0.8, 0.28, 2)
    tube(b, -0.55, 2.55, -0.85, 2.2, 0.2, 3, 0.04)
    tube(b, -0.55, 2.64, 1.33, 0.06, 0.14, 2, 0.04)
    b.box(-0.17, 2.42, 0.4, 0.35, 0.4, 0.5, 0)
    b.turret = null
    b.lathe('y', [0.7, 1.6, 0.7], [[0.42, 0], [0.34, 0.45], [0, 0.55]], 3, 8, 1, 1, 0, false)
    b.box(0.7, 1.95, 1.06, 0.34, 0.2, 0.05, 2)
    return fin(b)
  },

  // ── Trucks ──
  // HEMTT / LMTV / PLS: flat-nosed cab, long open flatbed of supply crates
  'truck.us': (b) => {
    wheels(b, 2.6, 0.62, [2.95, -1.35, -2.85], 0.55)
    chassis(b, -4.1, 3.9, 1.25)
    flatCab(b, 2.15, 4.2, 2.6, 1.15, 1.7)
    b.box(0, 1.38, -1.05, 2.6, 0.22, 6.0, 3)
    b.box(0, 2.2, 1.85, 2.45, 1.4, 0.14, 2)
    for (const s of [-1, 1]) b.box(s * 1.27, 1.66, -1.05, 0.08, 0.36, 6.0, 0)
    b.box(0, 1.66, -4.0, 2.6, 0.36, 0.08, 0)
    for (const z of [0.85, -1.05, -2.95]) {
      for (const x of [-0.6, 0.6]) ammoBox(b, x, 1.5, z, 1.1, 0.6, 1.7)
      ammoBox(b, 0, 2.1, z, 1.1, 0.55, 1.7)
    }
    return fin(b)
  },
  // Ural-4320 / KamAZ: long bonnet and a tall canvas-covered bed
  'truck.ru': (b) => {
    wheels(b, 2.55, 0.62, [2.95, -1.3, -2.75], 0.5)
    chassis(b, -3.9, 3.6, 1.2)
    uralCab(b, 3.95, 2.45, 1.15)
    b.box(0, 1.65, -1.55, 2.55, 0.65, 4.7, 3)
    b.loft(0, [[-3.85, 2.55, 1.55, 2.65, 0.7], [0.75, 2.55, 1.55, 2.65, 0.7]])
    for (const z of [-3.0, -1.95, -0.9, 0.15]) b.loft(0, [[z - 0.06, 2.6, 1.6, 2.66, 0.7], [z + 0.06, 2.6, 1.6, 2.66, 0.7]], 3)
    b.box(0, 2.45, -3.88, 1.8, 1.1, 0.06, 2)
    b.lathe('z', [0, 2.0, 0.83], [[0, -0.14], [0.55, -0.14], [0.55, 0.14], [0, 0.14]], 2, 10, 1, 1, 0, false)
    return fin(b)
  },

  // ── Tracked cargo carriers ──
  // M548: M113-based carrier with a small flat cab and an open cargo bed
  'trackedTruck.us': (b) => {
    tracks(b, 5.6, 2.75, false)
    b.box(0, 0.95, -0.1, 2.2, 0.5, 5.5, 3)
    flatCab(b, 1.15, 2.85, 2.7, 1.2, 1.35)
    b.box(0, 1.28, -0.8, 2.75, 0.2, 3.9, 3)
    for (const s of [-1, 1]) b.box(s * 1.33, 1.65, -0.8, 0.1, 0.6, 3.9, 0)
    b.box(0, 1.65, -2.72, 2.7, 0.6, 0.1, 0)
    for (const z of [0.1, -1.6]) for (const x of [-0.6, 0.6]) ammoBox(b, x, 1.38, z, 1.1, 0.6, 1.5)
    hatch(b, 0.65, 2.55, 1.7, 0.36)
    return fin(b)
  },
  // DT-30 Vityaz: two articulated tracked units, cab on the front one, covered cargo body behind
  'trackedTruck.ru': (b) => {
    b.shadow(2.1, 5.6)
    for (const [z0, z1] of [[0.4, 5.0], [-5.0, -0.4]]) for (const s of [-1, 1]) {
      b.side([[z0, 0.45], [z0 + 0.45, 0.05], [z1 - 0.45, 0.05], [z1, 0.5], [z1 - 0.2, 1.05], [z0 + 0.15, 1.05]], s * 0.8, s * 1.6, 2)
      for (let i = 0; i < 4; i++) b.lathe('x', [s * 1.62, 0.42, z0 + 0.75 + i * 1.03], [[0, -0.03], [0.34, -0.03], [0.34, 0.04], [0, 0.04]], 3, 8, 1, 1, 0, false)
      b.box(s * 1.25, 1.18, (z0 + z1) / 2, 0.85, 0.12, z1 - z0, 0)
    }
    b.box(0, 0.95, 2.7, 1.7, 0.6, 4.3, 3)
    b.box(0, 0.95, -2.7, 1.7, 0.6, 4.3, 3)
    b.box(0, 0.95, 0, 0.5, 0.4, 1.4, 2)
    flatCab(b, 2.4, 5.0, 2.9, 1.3, 1.6)
    b.box(0, 1.6, 1.35, 2.5, 0.65, 1.7, 3)
    b.box(0, 1.55, -2.7, 2.8, 0.5, 4.5, 3)
    b.loft(0, [[-4.9, 2.75, 1.3, 2.4, 0.6], [-0.55, 2.75, 1.3, 2.4, 0.6]])
    for (const z of [-3.8, -2.7, -1.6]) b.loft(0, [[z - 0.07, 2.82, 1.36, 2.41, 0.6], [z + 0.07, 2.82, 1.36, 2.41, 0.6]], 3)
    return fin(b)
  },

  // ── Long-range SAM ──
  // Patriot M903 (IRIS-T SLM): truck-drawn launcher with four square canisters raised at the rear
  'samLong.us': (b) => {
    wheels(b, 2.75, 0.62, [4.0, 1.9, 0.55, -2.6, -3.95], 0.5)
    chassis(b, 0.2, 4.8, 1.25)
    flatCab(b, 3.0, 5.0, 2.55, 1.15, 1.55)
    b.box(0, 1.3, -1.7, 2.7, 0.35, 6.0, 3)
    b.box(0, 1.85, 1.3, 2.3, 0.8, 1.6, 3)
    for (const s of [-1, 1]) b.box(s * 1.55, 0.75, -0.9, 0.5, 0.2, 0.5, 2)
    b.turret = [0, -2.4]
    b.box(0, 1.65, -2.4, 2.1, 0.4, 2.2, 2)
    const t = 0.66
    for (const x of [-0.6, 0.6]) for (const l of [0, 1.1]) {
      raised(b, x, 2.0, -3.9, 1.05, 0.98, 5.0, t, 1, l)
      for (const d of [0.4, 4.6]) raised(b, x, 2.0 + Math.sin(t) * d, -3.9 + Math.cos(t) * d, 1.12, 1.05, 0.16, t, 3, l)
      b.box(x, 2.0 + Math.sin(t) * 5.0 + Math.cos(t) * l, -3.9 + Math.cos(t) * 5.0 - Math.sin(t) * l, 0.72, 0.68, 0.04, 2, t)
    }
    b.turret = null
    return fin(b)
  },
  // S-300 / S-400 TEL: 8x8 with four long tubes stood nearly upright at the back
  'samLong.ru': (b) => {
    const y = heavy8(b, 11.0)
    b.box(0, y + 0.4, 2.4, 2.9, 0.8, 1.8, 0)
    b.box(0, y + 0.82, 2.4, 2.2, 0.05, 1.2, 2)
    b.box(0, y + 0.25, -1.2, 1.0, 0.5, 5.0, 2)
    for (const x of [-0.6, 0.6]) for (const z of [-3.45, -4.6]) {
      tube(b, x, y + 0.1, z, 5.6, 0.53, 1, 1.4, 10)
      for (const d of [0.5, 2.9, 5.35]) tube(b, x, y + 0.1 + Math.sin(1.4) * d, z + Math.cos(1.4) * d, 0.18, 0.58, 3, 1.4, 10)
      tube(b, x, y + 0.1 + Math.sin(1.4) * 5.6, z + Math.cos(1.4) * 5.6, 0.06, 0.36, 2, 1.4, 10)
    }
    for (const s of [-1, 1]) b.box(s * 1.75, 0.75, -4.9, 0.5, 0.2, 0.6, 2)
    return fin(b)
  },

  // ── Medium SAM ──
  // Buk TELAR: tracked, turret with a rounded radar nose and four missiles on rails above it
  'samMedium.ru': (b) => {
    tracks(b, 7.6, 3.3)
    b.side([[-3.8, 0.62], [3.3, 0.62], [3.85, 1.05], [2.9, 1.55], [-3.75, 1.55], [-3.82, 1.3]], -1.6, 1.6)
    b.box(0, 1.58, -2.9, 2.6, 0.08, 1.4, 2)
    b.turret = [0, -0.5]
    b.plates(1.55, 0.8, rect(-1.45, 1.45, -2.2, 1.5), 0.88)
    b.lathe('z', [0, 2.05, 1.45], [[0.85, 0], [0.82, 0.45], [0.55, 0.95], [0, 1.2]], 1, 10, 1.15, 0.8, 0, false)
    b.box(0, 2.55, -0.4, 2.7, 0.35, 0.8, 3)
    for (const x of [-1.2, -0.42, 0.42, 1.2]) {
      const t = 0.3, y = 2.65, z = -2.6
      raised(b, x, y, z, 0.16, 0.14, 4.2, t, 2)
      const d = (u: number, up: number): number[] => [y + Math.sin(t) * u + Math.cos(t) * up, z + Math.cos(t) * u - Math.sin(t) * up]
      const [my, mz] = d(0.1, 0.28)
      b.lathe('z', [x, my, mz], [[0.18, 0], [0.2, 0.2], [0.2, 4.0], [0.12, 4.6], [0, 5.0]], 1, 8, 1, 1, t, false)
      const [fy, fz] = d(0.55, 0.28)
      b.box(x, fy, fz, 0.66, 0.05, 0.6, 1, t); b.box(x, fy, fz, 0.05, 0.66, 0.6, 1, t)
    }
    b.turret = null
    return fin(b)
  },

  // ── Tracked short-range air defence ──
  // M6 Linebacker / M163: Bradley with a four-cell Stinger box in place of the TOW
  'shoradTracked.us': (b) => {
    bradleyHull(b)
    b.turret = [0.15, -0.35]
    b.plates(2.0, 0.68, [[-0.85, -1.4], [1.1, -1.4], [1.15, 0.1], [0.7, 0.75], [-0.4, 0.75], [-0.85, 0.2]], 0.84)
    gun(b, 0.25, 2.32, 0.65, 2.6, 0.065, 0, 2, 0, 1.6)
    pod(b, -1.22, 2.65, -1.0, 0.8, 0.75, 1.55, 2, 2, 1, 0.3)
    b.box(-0.95, 2.5, -0.35, 0.25, 0.3, 0.3, 2)
    b.box(0.7, 2.8, -0.2, 0.36, 0.28, 0.4, 2)
    hatch(b, 0.5, 2.68, -0.85, 0.32, 0.1)
    b.turret = null
    return fin(b)
  },
  // 2K22 Tunguska (Shilka, Tor): tall wide turret, twin cannons and missile tubes on both sides, two radars
  'shoradTracked.ru': (b) => {
    tracks(b, 7.6, 3.35)
    b.side([[-3.8, 0.62], [3.3, 0.62], [3.85, 1.0], [2.5, 1.45], [-3.75, 1.45], [-3.82, 1.2]], -1.62, 1.62)
    b.turret = [0, -0.2]
    b.plates(1.45, 1.1, [[-1.25, -1.9], [1.25, -1.9], [1.3, 0.6], [0.8, 1.4], [-0.8, 1.4], [-1.3, 0.6]], 0.85)
    for (const s of [-1, 1]) {
      b.box(s * 1.42, 2.05, 0.0, 0.45, 0.5, 1.2, 2)
      for (const dy of [-0.13, 0.13]) tube(b, s * 1.5, 2.05 + dy, 0.55, 2.5, 0.06, 2, 0.12, 6)
      for (const x of [1.82, 2.1]) for (const y of [1.9, 2.18]) tube(b, s * x, y, -0.95, 2.1, 0.13, 1, 0.25, 6)
    }
    // Round tracking radar in front, long search radar on a mast behind
    b.lathe('z', [0, 2.45, 1.15], [[0.5, -0.2], [0.55, 0.15], [0, 0.3]], 1, 10, 1, 1, 0, false)
    b.box(0, 2.85, -1.5, 0.16, 0.7, 0.16, 2)
    b.box(0, 3.45, -1.5, 2.1, 0.6, 0.16, 3, 0.3)
    b.box(0, 3.45, -1.4, 1.85, 0.42, 0.04, 2, 0.3)
    hatch(b, 0.55, 2.55, -0.45, 0.34, 0.08)
    b.turret = null
    return fin(b)
  },

  // ── Wheeled short-range air defence ──
  // Stryker M-SHORAD (NASAMS, C-RAM): open turret with 30 mm, Hellfire rails and a Stinger pod, flat radars
  'shoradWheeled.us': (b) => {
    strykerHull(b)
    for (const s of [-1, 1]) {
      b.box(s * 1.15, 2.5, 1.0, 0.1, 0.6, 0.65, 1, 0, s * 0.8)
      b.box(s * 1.15, 2.5, -1.9, 0.1, 0.6, 0.65, 1, 0, -s * 0.8)
    }
    b.turret = [0, -0.5]
    b.lathe('y', [0, 2.15, -0.5], [[0.85, 0], [0.8, 0.25], [0, 0.26]], 2, 10, 1, 1, 0, false)
    b.box(0, 2.75, -0.7, 0.75, 0.75, 1.0, 3)
    gun(b, 0, 2.8, -0.2, 2.4, 0.07, 0.08, 2, 0, 1.6)
    pod(b, -0.85, 2.95, -1.0, 0.85, 0.7, 1.6, 2, 2, 0, 0.22)
    for (const x of [0.62, 1.02]) {
      raised(b, x, 2.9, -1.0, 0.08, 0.1, 1.6, 0.22, 2)
      tube(b, x, 3.05, -0.95, 1.7, 0.11, 1, 0.22)
    }
    b.box(0.2, 3.28, -0.6, 0.4, 0.32, 0.4, 2)
    b.turret = null
    return fin(b)
  },
  // Pantsir-S1 (Osa): truck carrying a turret with two cannons, twelve tubes and two radars
  'shoradWheeled.ru': (b) => {
    const y = heavy8(b, 9.4)
    b.box(0, y + 0.3, 1.3, 2.8, 0.6, 1.4, 0)
    b.turret = [0, -1.9]
    b.lathe('y', [0, y, -1.9], [[1.15, 0], [1.1, 0.3], [0, 0.32]], 2, 12, 1, 1, 0, false)
    b.plates(y + 0.3, 1.25, rect(-0.75, 0.75, -2.9, -0.9), 0.82)
    for (const s of [-1, 1]) {
      for (const x of [1.08, 1.4, 1.72]) for (const dy of [0, 0.32]) {
        tube(b, s * x, y + 0.95 + dy, -2.5, 2.4, 0.14, 1, 0.3, 6)
      }
      b.box(s * 0.92, y + 0.75, -1.5, 0.3, 0.35, 0.9, 2)
      for (const dy of [0, 0.17]) tube(b, s * 0.92, y + 0.68 + dy, -1.1, 2.4, 0.06, 2, 0.1, 6)
    }
    b.box(0, y + 1.0, -0.82, 1.0, 0.85, 0.2, 1, 0.12)
    b.box(0, y + 1.8, -2.45, 0.18, 0.6, 0.18, 2)
    b.box(0, y + 2.35, -2.45, 2.0, 0.65, 0.18, 3, 0.25)
    b.box(0, y + 2.35, -2.33, 1.75, 0.46, 0.04, 2, 0.25)
    b.turret = null
    return fin(b)
  },

  // ── Light air defence ──
  // AN/TWQ-1 Avenger: Humvee with a gunner's turret between two four-tube Stinger pods
  'shoradLight.us': (b) => {
    humveeHull(b, false)
    b.side([[-0.2, 1.42], [0.85, 1.42], [0.55, 2.05], [-0.2, 2.05]], -1.12, 1.12)
    glass(b, 0.82, 1.52, 0.6, 1.97, 0.95)
    b.box(0, 1.5, -1.3, 2.0, 0.18, 2.0, 3)
    b.turret = [0, -1.3]
    b.lathe('y', [0, 1.55, -1.3], [[0.7, 0], [0.62, 0.3], [0, 0.32]], 2, 10, 1, 1, 0, false)
    b.box(0, 2.3, -1.4, 0.75, 1.0, 0.9, 0)
    b.box(0, 2.6, -0.93, 0.55, 0.38, 0.05, 2)
    for (const s of [-1, 1]) pod(b, s * 0.82, 2.55, -1.95, 0.72, 0.72, 1.6, 2, 2, 1, 0.3)
    tube(b, 0.3, 1.95, -0.95, 1.2, 0.055, 2, 0, 6)
    b.turret = null
    return fin(b)
  },
  // Ural-4320 with ZU-23-2 (Tigr Gibka): long-nose truck with a twin 23 mm on an open bed
  'shoradLight.ru': (b) => {
    wheels(b, 2.55, 0.62, [2.95, -1.3, -2.75], 0.5)
    chassis(b, -3.9, 3.6, 1.2)
    uralCab(b, 3.95, 2.45, 1.15)
    b.box(0, 1.42, -1.55, 2.55, 0.2, 4.7, 3)
    for (const s of [-1, 1]) b.box(s * 1.25, 1.72, -1.55, 0.08, 0.42, 4.7, 0)
    b.box(0, 1.72, -3.86, 2.55, 0.42, 0.08, 0)
    b.turret = [0, -1.7]
    b.lathe('y', [0, 1.52, -1.7], [[0.75, 0], [0.7, 0.16], [0.25, 0.2], [0.22, 0.65], [0, 0.66]], 2, 10, 1, 1, 0, false)
    b.box(0, 2.35, -1.75, 0.5, 0.4, 1.0, 3)
    for (const s of [-1, 1]) {
      gun(b, s * 0.38, 2.42, -1.7, 2.8, 0.065, 0.35, 2, 0, 1.7)
      b.box(s * 0.75, 2.3, -1.7, 0.36, 0.42, 0.55, 0)
      b.box(s * 0.5, 2.0, -2.5, 0.32, 0.5, 0.12, 2)
    }
    b.turret = null
    return fin(b)
  },

  // ── Wheeled rocket artillery ──
  // M142 HIMARS: 6x6 FMTV with an armoured cab and a single six-rocket pod
  'mlrs.us': (b) => {
    wheels(b, 2.6, 0.64, [2.3, -0.9, -2.35], 0.55)
    chassis(b, -3.4, 3.2, 1.3)
    flatCab(b, 1.35, 3.45, 2.6, 1.2, 1.75)
    b.box(0, 1.45, -1.3, 2.5, 0.25, 4.4, 3)
    b.turret = [0, -1.9]
    b.lathe('y', [0, 1.55, -1.9], [[0.95, 0], [0.9, 0.3], [0, 0.31]], 2, 10, 1, 1, 0, false)
    b.box(0, 2.05, -2.2, 1.9, 0.45, 1.6, 2)
    pod(b, 0, 2.65, -3.5, 2.1, 1.15, 4.2, 3, 2, 0, 0.22)
    b.turret = null
    return fin(b)
  },
  // BM-21 Grad (Uragan, Smerch): long-nose truck with a bank of bare launch tubes
  'mlrs.ru': (b) => {
    wheels(b, 2.55, 0.62, [2.95, -1.3, -2.75], 0.5)
    chassis(b, -3.9, 3.6, 1.2)
    uralCab(b, 3.95, 2.45, 1.15)
    b.box(0, 1.42, -1.55, 2.5, 0.25, 4.7, 3)
    for (const s of [-1, 1]) b.box(s * 1.0, 1.72, -1.0, 0.5, 0.35, 1.8, 0)
    b.turret = [0, -2.3]
    b.box(0, 1.9, -2.3, 1.1, 0.7, 1.0, 2)
    const t = 0.24, z0 = -3.2
    for (const d of [0.4, 2.4]) raised(b, 0, 2.15 + Math.sin(t) * d, z0 + Math.cos(t) * d, 2.35, 1.1, 0.25, t, 3, 0.4)
    for (let i = 0; i < 8; i++) for (let j = 0; j < 4; j++) {
      const x = -0.98 + i * 0.28, up = j * 0.27
      const y = 2.15 + Math.cos(t) * up, z = z0 - Math.sin(t) * up
      tube(b, x, y, z, 3.5, 0.125, 0, t, 6)
      tube(b, x, y + Math.sin(t) * 3.5, z + Math.cos(t) * 3.5, 0.04, 0.09, 2, t, 6)
    }
    b.turret = null
    return fin(b)
  },

  // ── Tracked rocket artillery ──
  // M270: low tracked carrier, armoured cab at the front, box with two six-rocket pods
  'mlrsTracked.us': (b) => {
    tracks(b, 7.0, 3.0, false)
    b.box(0, 1.0, -0.3, 2.9, 0.5, 6.4, 3)
    flatCab(b, 1.6, 3.55, 2.95, 1.2, 1.45)
    for (const x of [-0.8, 0, 0.8]) b.box(x, 2.2, 3.5, 0.6, 0.45, 0.06, 0)
    b.turret = [0, -1.4]
    b.box(0, 1.55, -1.4, 2.3, 0.6, 2.4, 2)
    const t = 0.26
    pod(b, -0.72, 2.45, -3.4, 1.38, 1.15, 4.3, 2, 3, 0, t)
    pod(b, 0.72, 2.45, -3.4, 1.38, 1.15, 4.3, 2, 3, 0, t)
    raised(b, 0, 2.45, -3.4, 0.14, 1.3, 4.35, t, 3)
    b.turret = null
    return fin(b)
  },
  // TOS-1A: T-72 chassis with a huge armoured box of thermobaric rocket tubes
  'mlrsTracked.ru': (b) => {
    tracks(b, 6.9, 3.55)
    b.side([[-3.45, 0.62], [3.0, 0.62], [3.55, 0.9], [1.6, 1.3], [-3.45, 1.32]], -1.55, 1.55)
    for (let i = -2; i <= 2; i++) b.box(i * 0.56, 1.22, 2.3, 0.5, 0.12, 0.7, 3, -0.2)
    drums(b, 1.35, -3.65, 1.6)
    b.turret = [0, -0.5]
    b.lathe('y', [0, 1.3, -0.5], [[1.35, 0], [1.25, 0.4], [0, 0.42]], 2, 12, 1, 1, 0, false)
    for (const s of [-1, 1]) b.box(s * 1.45, 2.05, -0.5, 0.3, 0.9, 1.5, 3)
    pod(b, 0, 2.45, -2.2, 2.6, 1.3, 3.8, 8, 3, 0, 0.12)
    for (const d of [0.5, 3.2]) raised(b, 0, 2.45 + 0.12 * d, -2.2 + d, 2.7, 1.4, 0.2, 0.12, 3)
    b.turret = null
    return fin(b)
  },

  // ── Ballistic missiles ──
  // 9K720 Iskander TEL: long 8x8 with two big missiles raised out of the open bay
  'ballistic.ru': (b) => {
    const y = heavy8(b, 12.4)
    for (const s of [-1, 1]) {
      b.box(s * 1.3, y + 0.45, -1.9, 0.4, 0.9, 8.4, 0)
      b.box(s * 1.51, y + 0.45, -1.9, 0.02, 0.15, 7.8, 3)
    }
    b.box(0, y + 0.45, -6.05, 3.0, 0.9, 0.25, 0)
    b.box(0, y + 0.45, 2.45, 3.0, 0.9, 0.35, 0)
    b.box(0, y + 0.02, -1.9, 2.2, 0.04, 8.0, 2)
    const t = 0.2
    for (const x of [-0.58, 0.58]) {
      b.lathe('z', [x, y + 0.65, -5.6], [[0.46, 0], [0.48, 0.3], [0.48, 5.6], [0.3, 6.8], [0, 7.6]], 1, 10, 1, 1, t, false)
      const z = -5.6 + Math.cos(t) * 0.5, yy = y + 0.65 + Math.sin(t) * 0.5
      b.box(x, yy, z, 1.25, 0.07, 0.7, 2, t); b.box(x, yy, z, 0.07, 1.25, 0.7, 2, t)
    }
    return fin(b)
  },

  // ── Mortar carriers ──
  // M1064 / M1129: M113 with the roof doors folded open and a 120 mm tube in the rear bay
  'mortar.us': (b) => {
    m113Hull(b)
    b.box(0, 1.96, -0.95, 1.9, 0.03, 2.4, 2)
    for (const s of [-1, 1]) b.box(s * 1.2, 2.02, -0.95, 0.45, 0.12, 2.4, 3)
    b.turret = [0, -1.0]
    b.lathe('y', [0, 1.97, -1.0], [[0.55, 0], [0.5, 0.12], [0, 0.13]], 3, 10, 1, 1, 0, false)
    b.lathe('z', [0, 2.05, -1.35], [[0.22, 0], [0.18, 1.9], [0.23, 1.95], [0.23, 2.15], [0, 2.15]], 1, 8, 1, 1, 0.95, false)
    for (const s of [-1, 1]) b.box(s * 0.35, 2.45, -0.35, 0.07, 1.0, 0.07, 2, 0.3)
    b.turret = null
    return fin(b)
  },
  // MT-LB with a 120 mm mortar standing in the open back
  'mortar.ru': (b) => {
    mtlbHull(b)
    b.box(0, 1.62, -1.85, 2.0, 0.04, 2.0, 2)
    for (const s of [-1, 1]) b.box(s * 1.25, 1.95, -1.85, 0.08, 0.55, 2.0, 0, 0)
    b.turret = [0, -2.0]
    b.lathe('y', [0, 1.64, -2.0], [[0.6, 0], [0.55, 0.14], [0, 0.15]], 3, 10, 1, 1, 0, false)
    b.lathe('z', [0, 1.75, -2.35], [[0.2, 0], [0.17, 2.0], [0.22, 2.05], [0.22, 2.2], [0, 2.2]], 2, 8, 1, 1, 0.95, false)
    for (const s of [-1, 1]) b.box(s * 0.35, 2.15, -1.35, 0.07, 1.0, 0.07, 2, 0.3)
    b.turret = null
    return fin(b)
  },
  // 2S9 Nona-S / 2S31 Vena: airborne hull, big rounded turret with a short fat 120 mm gun-mortar
  'mortarTurret.ru': (b) => {
    bmpHull(b, 6.0, 2.95)
    b.turret = [0, -0.5]
    b.lathe('y', [0, 1.54, -0.5], [[1.3, 0], [1.3, 0.4], [1.0, 0.82], [0, 0.9]], 0, 12, 1, 1.15, 0, false)
    b.box(0, 2.0, 0.85, 0.75, 0.55, 0.5, 3)
    b.lathe('z', [0, 2.02, 0.95], [[0.24, 0], [0.24, 0.5], [0.17, 0.55], [0.16, 1.95], [0.22, 2.0], [0.22, 2.2], [0, 2.2]], 2, 10, 1, 1, 0.2, false)
    hatch(b, 0.55, 2.38, -0.6, 0.34, 0.1)
    hatch(b, -0.55, 2.38, -0.6, 0.3, 0.06)
    antenna(b, -0.7, 2.3, -1.4)
    b.turret = null
    return fin(b)
  },
  // 2S4 Tyulpan: big tracked chassis with an enormous 240 mm mortar lying along the top
  'mortarHeavy.ru': (b) => {
    tracks(b, 7.6, 3.3, false)
    b.side([[-3.8, 0.7], [3.3, 0.62], [3.9, 1.05], [2.6, 1.7], [-3.8, 1.75]], -1.45, 1.45)
    for (const s of [-1, 1]) {
      b.box(s * 1.4, 1.1, 0, 0.5, 0.12, 7.4, 0)
      hatch(b, s * 0.85, 1.72, 2.2, 0.32)
    }
    b.side([[-4.6, 0.1], [-4.3, 0.1], [-3.8, 1.2], [-4.1, 1.2]], -1.3, 1.3, 2)
    b.turret = [0, -2.2]
    b.box(0, 2.05, -2.2, 1.6, 0.6, 1.2, 3)
    b.lathe('z', [0, 2.5, -3.2], [[0.42, 0], [0.46, 0.2], [0.46, 1.0], [0.34, 1.1], [0.31, 5.6], [0.4, 5.65], [0.4, 6.0], [0.22, 6.02], [0, 6.02]], 3, 10, 1, 1, 0.22, false)
    b.lathe('z', [0, 2.5 + Math.sin(0.22) * 6.02, -3.2 + Math.cos(0.22) * 6.02], [[0.24, 0], [0.24, 0.04], [0, 0.04]], 2, 10, 1, 1, 0.22, false)
    for (const s of [-1, 1]) b.box(s * 0.62, 2.55, -1.6, 0.18, 0.2, 2.2, 2, 0.22)
    b.turret = null
    return fin(b)
  },

  // ── Self-propelled howitzers ──
  // M109A7 Paladin (PzH 2000, K9): tall slab-sided turret at the back, long 155 mm with a big brake
  'artillery.us': (b) => {
    tracks(b, 6.9, 3.3)
    b.side([[-3.45, 0.62], [2.9, 0.62], [3.45, 0.98], [2.4, 1.45], [-3.4, 1.45], [-3.47, 1.2]], -1.55, 1.55)
    b.box(-0.6, 1.47, 2.0, 1.1, 0.05, 0.9, 2)
    b.turret = [0, -1.3]
    b.plates(1.45, 1.2, [[-1.6, -3.5], [1.6, -3.5], [1.6, 0.25], [1.0, 1.05], [-1.0, 1.05], [-1.6, 0.25]], 0.93)
    b.box(0, 2.0, 1.1, 0.75, 0.7, 0.5, 3)
    gun(b, 0, 2.02, 1.2, 5.4, 0.14, 0.09, 3, 0.55, 1.75)
    b.box(0, 2.0, -3.68, 2.4, 0.75, 0.4, 3)
    hatch(b, 0.75, 2.65, -1.2, 0.42, 0.18)
    mg(b, 0.75, 2.9, -1.1)
    hatch(b, -0.75, 2.65, -1.9, 0.36, 0.06)
    for (const s of [-1, 1]) antenna(b, s * 1.25, 2.65, -3.1)
    b.turret = null
    return fin(b)
  },
  // 2S19 Msta-S (Akatsiya, Koalitsiya): T-80 chassis under a huge rounded turret, very long 152 mm
  'artillery.ru': (b) => {
    tracks(b, 7.0, 3.45)
    b.side([[-3.5, 0.62], [3.0, 0.62], [3.55, 0.9], [2.0, 1.32], [-3.5, 1.35]], -1.6, 1.6)
    b.turret = [0, -0.9]
    b.loft(0, [[-3.1, 2.9, 1.3, 2.05, 0.35], [-2.4, 3.35, 1.55, 2.12, 0.5], [0.1, 3.3, 1.5, 2.1, 0.5], [1.15, 2.0, 0.95, 1.85, 0.5]], 0, 2)
    b.box(0, 2.0, 1.2, 0.8, 0.65, 0.55, 3)
    gun(b, 0, 2.05, 1.3, 6.2, 0.14, 0.07, 2, 0.5, 1.7)
    hatch(b, 0.85, 2.88, -1.0, 0.45, 0.2)
    mg(b, 0.85, 3.15, -0.95)
    hatch(b, -0.85, 2.88, -1.2, 0.38, 0.08)
    b.box(-0.65, 3.0, -0.2, 0.45, 0.28, 0.5, 2)
    for (const s of [-1, 1]) for (let i = 0; i < 3; i++) tube(b, s * 1.5, 2.55 + i * 0.05, -0.1 + i * 0.22, 0.4, 0.08, 2, 0.6, 5)
    b.lathe('z', [0, 2.2, -3.35], [[0, -0.15], [0.55, -0.15], [0.55, 0.2], [0, 0.2]], 3, 10, 1, 1, 0, false)
    b.turret = null
    return fin(b)
  },

  // ── Wheeled howitzers ──
  // Brutus / Hawkeye: medium truck with an open howitzer mount on the rear of the bed
  'wheeledArty.us': (b) => {
    wheels(b, 2.6, 0.64, [2.7, -1.2, -2.65], 0.55)
    chassis(b, -3.9, 3.6, 1.3)
    flatCab(b, 1.85, 3.9, 2.6, 1.2, 1.65)
    b.box(0, 1.42, -1.1, 2.5, 0.22, 5.4, 3)
    for (const s of [-1, 1]) {
      b.box(s * 0.95, 1.75, 0.55, 0.55, 0.45, 1.6, 0)
      b.box(s * 0.95, 0.75, -4.2, 0.18, 0.18, 1.5, 2, 0.6)
      b.box(s * 0.95, 0.15, -4.75, 0.65, 0.3, 0.3, 2)
    }
    b.turret = [0, -2.5]
    b.lathe('y', [0, 1.52, -2.5], [[1.05, 0], [0.95, 0.3], [0, 0.32]], 2, 10, 1, 1, 0, false)
    for (const s of [-1, 1]) b.side([[-3.3, 1.8], [-1.7, 1.8], [-2.2, 3.05], [-2.9, 3.05]], s * 0.28, s * 0.62, 3)
    b.box(0, 2.85, -3.0, 0.55, 0.55, 1.7, 0)
    gun(b, 0, 2.9, -2.3, 5.3, 0.13, 0.24, 2, 0, 1.8)
    tube(b, 0, 3.22, -2.3, 2.0, 0.09, 3, 0.24)
    b.box(1.0, 2.55, -2.6, 0.12, 0.95, 1.1, 0)
    b.turret = null
    return fin(b)
  },
  // 2S43 Malva (A-222 Bereg): 8x8 with a 152 mm mounted openly at the back, barrel over the cab
  'wheeledArty.ru': (b) => {
    const y = heavy8(b, 10.4)
    b.box(0, y + 0.3, 1.9, 2.9, 0.6, 1.9, 0)
    b.box(0, y + 0.3, -0.4, 1.6, 0.6, 1.6, 3)
    for (const s of [-1, 1]) {
      b.box(s * 0.9, 0.9, -5.6, 0.25, 0.25, 1.6, 2, 0.55)
      b.box(s * 0.9, 0.18, -6.2, 0.8, 0.35, 0.35, 2)
    }
    b.turret = [0, -3.5]
    b.lathe('y', [0, y, -3.5], [[1.2, 0], [1.1, 0.35], [0, 0.37]], 2, 12, 1, 1, 0, false)
    for (const s of [-1, 1]) b.side([[-4.6, y + 0.3], [-2.4, y + 0.3], [-3.0, y + 1.65], [-4.1, y + 1.65]], s * 0.35, s * 0.75, 0)
    b.box(0, y + 1.45, -4.0, 0.7, 0.65, 2.4, 3)
    gun(b, 0, y + 1.5, -3.0, 7.0, 0.14, 0.13, 2, 0.45, 1.75)
    tube(b, 0, y + 1.9, -3.1, 2.8, 0.11, 0, 0.13)
    for (const s of [-1, 1]) b.box(s * 1.05, y + 1.0, -3.6, 0.45, 0.65, 0.7, 0)
    b.turret = null
    return fin(b)
  },
}
