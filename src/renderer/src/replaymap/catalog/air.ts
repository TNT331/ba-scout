import type { Builder, Mesh } from '../builder'

/*
 * Aircraft, helicopters and drones. Metres, +Z nose, +Y up. Paints: 0 player colour, 1 bright, 2 dark, 3 darker
 * player colour, 8 light player colour, 9 spinning blade (turns round the model origin), 10 rotor blur disc.
 */

type Pt = number[]
/** Wing station: [x from the centre line, leading edge z, trailing edge z] */
type Station = number[]

/** Finish an aircraft: `len` is the real nose-to-tail length, when the rotors or an off-centre hub would skew it */
const done = (b: Builder, len?: number): Mesh => {
  const m = b.done(true)
  if (len) m.length = len
  return m
}
/** Flat surface pair (wings, tailplanes) through stations from root to tip, mirrored left and right */
function surf(b: Builder, st: Station[], y: number, t: number, p = 0, dz = 0): void {
  for (const s of [-1, 1])
    for (let i = 0; i < st.length - 1; i++) {
      const [x0, l0, t0] = st[i], [x1, l1, t1] = st[i + 1]
      b.plates(y - t / 2, t, [[s * x0, l0 + dz], [s * x1, l1 + dz], [s * x1, t1 + dz], [s * x0, t0 + dz]], 1, p)
    }
}
/** A convex flat plate, outline in (x, z) */
const slab = (b: Builder, pts: Pt[], y: number, t: number, p = 0): void => b.plates(y - t / 2, t, pts, 1, p)
/** A fin standing on (x, y), `h` tall, leaning out by `cant`; base and top chords as [leading z, trailing z].
 *  Drawn upright and then sheared into place (plates can't tell inside from outside when the roof is far off the floor) */
function fin(b: Builder, x: number, y: number, h: number, base: Pt, top: Pt, cant = 0, t = 0.16, p = 0): void {
  const back = (top[0] + top[1] - base[0] - base[1]) / 2
  const o = (c: Pt, dz: number): Pt[] => [[x - t / 2, c[1] - dz], [x + t / 2, c[1] - dz], [x + t / 2, c[0] - dz], [x - t / 2, c[0] - dz]]
  const start = b.pos.length
  b.plates(y, h, o(base, 0), o(top, back), p)
  const k = cant / h, m = back / h
  for (let i = start; i < b.pos.length; i += 3) {
    const up = b.pos[i + 1] - y
    b.pos[i] += k * up
    b.pos[i + 2] += m * up
    const nx = b.nrm[i], nz = b.nrm[i + 2], ny = b.nrm[i + 1] - k * nx - m * nz
    const l = Math.hypot(nx, ny, nz) || 1
    b.nrm[i] = nx / l; b.nrm[i + 1] = ny / l; b.nrm[i + 2] = nz / l
  }
}
/** Body of revolution along Z from [z, radius] points */
const tube = (b: Builder, x: number, y: number, prof: Pt[], p = 0, sides = 8, sa = 1, sb = 1): void =>
  b.lathe('z', [x, y, 0], prof.map(([z, r]) => [r, z]), p, sides, sa, sb)
/** Jet nozzle: a dark ring facing aft, ending at z */
const nozzle = (b: Builder, x: number, y: number, z: number, r: number): void =>
  tube(b, x, y, [[z, r * 0.8], [z + r * 1.3, r]], 2, 10)
/** A store on a pylon (missile, bomb, tank) centred at z */
const store = (b: Builder, x: number, y: number, z: number, len: number, r: number, p = 1): void =>
  tube(b, x, y, [[z - len / 2, 0], [z - len * 0.42, r], [z + len * 0.3, r], [z + len / 2, 0]], p, 6)
/** Blur disc of a rotor (axis y) or a propeller (axis z) / tail rotor (axis x) */
const disc = (b: Builder, axis: 'x' | 'y' | 'z', c: Pt, r: number): void =>
  b.lathe(axis, c, [[0, 0], [r, 0], [r, 0.01], [0, 0.01]], 10, axis === 'y' ? 24 : 14, 1, 1, 0, false)
/** Main rotor: blades and disc. Paint 9 blades spin round the origin; rotors elsewhere pass paint 2 (still) */
function rotor(b: Builder, y: number, r: number, n: number, chord: number, z = 0, p = 9, phase = 0.4): void {
  for (let i = 0; i < n; i++) {
    const a = phase + (i / n) * Math.PI * 2
    b.box((Math.sin(a) * r) / 2, y, z + (Math.cos(a) * r) / 2, chord, 0.05, r, p, 0, a)
  }
  disc(b, 'y', [0, y - 0.02, z], r)
}
const mast = (b: Builder, y: number, h: number, r: number, z = 0): void =>
  b.lathe('y', [0, y, z], [[r, 0], [r, h], [r * 1.6, h + 0.05], [0, h + 0.2]], 2, 8, 1, 1, 0, false)
/** Tail rotor on the side of a fin */
function tailRotor(b: Builder, x: number, y: number, z: number, r: number): void {
  disc(b, 'x', [x, y, z], r)
  for (const a of [0.6, 2.17]) b.box(x, y, z, 0.05, r * 2, r * 0.14, 2, a)
}
/** Propeller facing along Z: blur disc, crossed blades */
function prop(b: Builder, x: number, y: number, z: number, r: number, p = 2): void {
  disc(b, 'z', [x, y, z], r)
  b.box(x, y, z, r * 2, r * 0.09, 0.05, p)
  b.box(x, y, z, r * 0.09, r * 2, 0.05, p)
}
/** Landing wheel on a strut reaching up to `top` */
function wheel(b: Builder, x: number, y: number, z: number, r: number, top: number): void {
  b.box(x * 0.93, (y + top) / 2, z, 0.1, top - y, 0.1, 2)
  b.lathe('x', [x, y, z], [[0, -r * 0.4], [r, -r * 0.4], [r, r * 0.4], [0, r * 0.4]], 2, 8, 1, 1, 0, false)
}

/* ───────────── Attack and gunship helicopters ───────────── */

/** AH-64 Apache: narrow body, stepped tandem canopy, shoulder engines, stub wings, chin gun, radome on the mast */
function apache(b: Builder): Mesh {
  b.loft(0, [[-2.6, 0.7, 1.0, 0.1, 0.5], [-1.4, 1.2, 1.6, 0, 0.45], [1.8, 1.05, 1.5, -0.05, 0.45], [3.8, 0.8, 1.0, -0.3, 0.5], [4.9, 0.45, 0.55, -0.4, 0.6]])
  b.loft(0, [[0.4, 0.8, 0.75, 0.95, 0.4], [1.7, 0.78, 0.7, 0.9, 0.4], [2.0, 0.7, 0.3, 0.65, 0.4]], 2) // pilot
  b.loft(0, [[2.05, 0.76, 0.6, 0.6, 0.4], [3.1, 0.66, 0.55, 0.4, 0.4], [3.9, 0.4, 0.15, 0.05, 0.5]], 2) // gunner
  b.box(0, -0.3, 5.0, 0.7, 0.55, 0.5, 2) // nose sensors
  b.box(0, 0.12, 4.85, 0.35, 0.3, 0.4, 3)
  for (const s of [-1, 1]) {
    b.loft(s * 0.98, [[-2.0, 0.5, 0.55, 0.6, 0.6], [0.2, 0.75, 0.75, 0.6, 0.5], [0.7, 0.55, 0.55, 0.6, 0.6]], 3)
    b.box(s * 0.98, 0.6, 0.72, 0.4, 0.4, 0.1, 2)
    b.box(s * 1.05, 0.6, -2.15, 0.5, 0.35, 0.4, 2)
    b.box(s * 0.7, -0.2, 0.3, 0.45, 0.7, 2.6, 0) // cheek fairings
    tube(b, s * 1.75, -0.45, [[-0.7, 0.28], [1.0, 0.28], [1.15, 0.18]], 2, 8) // rocket pod
    for (const dx of [-0.17, 0.17]) for (const dy of [0, -0.3]) store(b, s * 2.45 + dx, -0.35 + dy, 0.3, 1.6, 0.1) // Hellfires
  }
  surf(b, [[0.5, 0.8, -0.4], [2.75, 0.6, -0.25]], 0.02, 0.14, 3)
  b.lathe('y', [0, -1.05, 3.1], [[0, 0], [0.25, 0.1], [0.22, 0.4], [0, 0.5]], 2, 8, 1, 1, 0, false)
  b.box(0, -0.95, 3.9, 0.1, 0.1, 1.5, 2) // M230 chain gun
  b.loft(0, [[-9.0, 0.28, 0.45, 0.45, 0.5], [-2.4, 0.65, 0.8, 0.25, 0.5]])
  fin(b, 0, 0.5, 2.1, [-7.8, -9.2], [-9.1, -9.9], 0, 0.14)
  surf(b, [[0.1, -8.5, -9.5], [1.8, -8.8, -9.5]], 0.25, 0.08, 0)
  tailRotor(b, -0.3, 1.9, -9.3, 1.4)
  for (const s of [-1, 1]) wheel(b, s * 1.05, -1.4, 1.5, 0.3, -0.4)
  wheel(b, 0, -0.7, -8.4, 0.18, 0.1)
  mast(b, 0.8, 1.15, 0.14)
  rotor(b, 1.95, 7.3, 4, 0.45)
  b.lathe('y', [0, 2.15, 0], [[0, 0], [0.55, 0.1], [0.65, 0.3], [0.45, 0.55], [0, 0.62]], 3, 10) // Longbow radome
  return done(b, 15.2)
}

/** Ka-52 Alligator: coaxial twin rotors, wide side-by-side cockpit, long wings, twin end fins, no tail rotor */
function ka52(b: Builder): Mesh {
  b.loft(0, [[-3.0, 0.9, 1.2, 0.1, 0.5], [-1.2, 1.7, 1.8, 0, 0.4], [1.6, 1.9, 1.6, -0.1, 0.4], [3.6, 1.7, 1.1, -0.3, 0.5], [5.0, 1.0, 0.6, -0.45, 0.6], [5.6, 0.3, 0.25, -0.5, 0.7]])
  b.loft(0, [[1.2, 1.75, 0.6, 0.85, 0.5], [2.6, 1.7, 0.85, 0.7, 0.5], [3.7, 1.35, 0.55, 0.3, 0.5], [4.3, 0.7, 0.2, 0.0, 0.5]], 2)
  b.box(0, 0.95, 2.6, 0.09, 0.4, 1.9, 0) // canopy centre frame
  b.box(0, -0.95, 4.2, 0.55, 0.45, 0.55, 2)
  for (const s of [-1, 1]) {
    b.loft(s * 1.2, [[-2.3, 0.55, 0.65, 0.65, 0.6], [0.2, 0.85, 0.85, 0.65, 0.5], [0.7, 0.6, 0.6, 0.65, 0.6]], 3)
    b.box(s * 1.2, 0.65, 0.72, 0.45, 0.45, 0.1, 2)
    for (const x of [1.9, 2.8]) store(b, s * x, -0.45, 0.1, 2.0, 0.22, x > 2 ? 1 : 2)
    tube(b, s * 3.65, -0.1, [[-0.8, 0], [-0.6, 0.18], [0.7, 0.18], [1.0, 0]], 2) // wingtip pod
  }
  surf(b, [[0.6, 0.75, -0.65], [3.65, 0.4, -0.5]], -0.1, 0.16, 0)
  barrel2(b, 1.05, -0.55, 1.5, 4.3)
  b.loft(0, [[-8.6, 0.35, 0.45, 0.3, 0.5], [-2.8, 0.9, 1.1, 0.15, 0.5]])
  surf(b, [[0.1, -6.9, -8.1], [2.1, -7.1, -8.1]], 0.3, 0.12, 0)
  for (const s of [-1, 1]) fin(b, s * 2.1, -0.4, 2.2, [-6.9, -8.4], [-7.8, -8.7], 0, 0.14, 3)
  fin(b, 0, 0.4, 1.8, [-7.0, -8.6], [-8.5, -9.3], 0, 0.14)
  for (const s of [-1, 1]) wheel(b, s * 1.25, -1.45, 0.2, 0.33, -0.4)
  wheel(b, 0, -1.35, 3.6, 0.25, -0.5)
  mast(b, 0.8, 2.6, 0.2)
  rotor(b, 1.85, 7.2, 3, 0.48)
  rotor(b, 3.3, 7.2, 3, 0.48, 0, 9, 1.45)
  return done(b, 15.5)
}
/** Side-mounted autocannon (Ka-52) */
function barrel2(b: Builder, x: number, y: number, z0: number, z1: number): void {
  b.box(x, y, z0 + 0.4, 0.3, 0.35, 0.9, 2)
  b.box(x, y, (z0 + z1) / 2 + 0.4, 0.1, 0.1, z1 - z0 - 0.8, 2)
}

/** Mi-24 Hind: two stepped bubble canopies, troop cabin, big drooping wings with end plates, five blades.
 *  The NATO one is the training target: clean wings and bright recognition bands */
function hind(b: Builder, target: boolean): Mesh {
  b.loft(0, [[-3.4, 1.0, 1.5, 0.1, 0.5], [-1.8, 1.7, 2.0, 0, 0.45], [2.4, 1.6, 1.9, -0.05, 0.45], [4.6, 1.15, 1.2, -0.35, 0.5], [6.0, 0.7, 0.75, -0.5, 0.6], [6.5, 0.2, 0.3, -0.55, 0.8]])
  // The two bubbles, rear one higher
  b.loft(0, [[2.3, 0.9, 0.5, 0.95, 0.9], [2.9, 1.15, 1.1, 0.95, 1], [3.6, 1.05, 1.0, 0.8, 1], [4.1, 0.55, 0.4, 0.45, 0.9]], 2, 2, true)
  b.loft(0, [[4.2, 0.7, 0.4, 0.2, 0.9], [4.8, 0.95, 0.95, 0.2, 1], [5.5, 0.8, 0.8, 0.0, 1], [6.1, 0.3, 0.3, -0.3, 0.9]], 2, 2, true)
  b.loft(0, [[-2.2, 1.0, 0.7, 1.2, 0.5], [0.2, 1.4, 1.0, 1.35, 0.5], [2.0, 1.2, 0.8, 1.3, 0.6]], 3)
  for (const s of [-1, 1]) {
    b.box(s * 0.42, 1.35, 2.05, 0.42, 0.42, 0.15, 2) // intakes over the cockpit
    for (const z of [-1.0, 0.1, 1.1]) b.box(s * 0.85, 0.2, z, 0.04, 0.45, 0.5, 2)
    slab(b, [[s * 0.7, 0.7], [s * 2.2, 0.4], [s * 2.2, -0.7], [s * 0.7, -0.9]], -0.05, 0.18)
    slab(b, [[s * 2.2, 0.4], [s * 3.3, 0.2], [s * 3.3, -0.7], [s * 2.2, -0.7]], -0.4, 0.18)
    b.box(s * 3.3, -0.65, -0.25, 0.14, 0.8, 0.95, 3)
    if (!target) {
      for (const x of [1.45, 2.45]) tube(b, s * x, x > 2 ? -0.8 : -0.5, [[-0.8, 0.27], [0.9, 0.27], [1.05, 0.15]], 2)
      for (const dx of [-0.16, 0.16]) store(b, s * 3.3 + dx, -1.15, -0.1, 1.5, 0.1)
    } else {
      slab(b, [[s * 2.5, 0.3], [s * 3.0, 0.25], [s * 3.0, -0.65], [s * 2.5, -0.65]], -0.29, 0.08, 1)
    }
  }
  b.loft(0, [[-10.2, 0.35, 0.55, 0.65, 0.5], [-3.2, 1.0, 1.4, 0.15, 0.5]])
  if (target) for (const z of [-5.0, -6.6]) b.loft(0, [[z - 0.6, 0.86 + (z + 5) * 0.08, 1.2 + (z + 5) * 0.11, 0.33 - (z + 5) * 0.07, 0.5], [z, 0.9 + (z + 5) * 0.08, 1.26 + (z + 5) * 0.11, 0.32 - (z + 5) * 0.07, 0.5]], 1)
  fin(b, 0, 0.6, 2.6, [-9.2, -10.7], [-10.6, -11.4], 0, 0.2)
  surf(b, [[0.1, -8.5, -9.3], [1.7, -8.8, -9.3]], 0.5, 0.1, 0)
  tailRotor(b, -0.4, 2.8, -10.9, 1.85)
  for (const s of [-1, 1]) wheel(b, s * 1.35, -1.55, -0.6, 0.35, -0.6)
  wheel(b, 0, -1.55, 4.3, 0.25, -0.7)
  mast(b, 1.6, 0.65, 0.22)
  rotor(b, 2.4, 8.6, 5, 0.55)
  return done(b, 17.5)
}

/* ───────────── Transport and light helicopters ───────────── */

/** UH-60 Black Hawk: low boxy cabin, engines high on the sides, slim boom, tall swept fin, wide stabilator */
function blackHawk(b: Builder): Mesh {
  b.loft(0, [[-2.8, 1.6, 1.3, 0.1, 0.35], [-1.4, 2.3, 1.75, -0.05, 0.25], [2.6, 2.3, 1.75, -0.05, 0.25], [4.0, 1.9, 1.35, -0.2, 0.4], [5.0, 0.9, 0.7, -0.45, 0.7]])
  b.loft(0, [[2.75, 2.1, 0.65, 0.55, 0.3], [3.75, 1.75, 0.65, 0.3, 0.4], [4.5, 1.2, 0.3, -0.05, 0.5]], 2)
  for (const s of [-1, 1]) {
    for (const z of [-0.6, 1.0]) b.box(s * 1.16, 0.15, z, 0.04, 0.65, 0.95, 2)
    b.loft(s * 0.85, [[-2.1, 0.55, 0.55, 1.1, 0.5], [0.6, 0.8, 0.7, 1.15, 0.4], [1.1, 0.6, 0.55, 1.15, 0.5]], 3)
    b.box(s * 0.85, 1.15, 1.13, 0.42, 0.4, 0.08, 2)
    b.box(s * 0.95, 1.1, -2.25, 0.45, 0.35, 0.4, 2)
    wheel(b, s * 1.4, -1.45, 2.0, 0.36, -0.5)
  }
  b.loft(0, [[-1.8, 1.0, 0.5, 1.15, 0.5], [1.6, 1.0, 0.55, 1.15, 0.5]], 0)
  b.loft(0, [[-9.0, 0.35, 0.5, 0.55, 0.5], [-2.6, 1.3, 1.1, 0.2, 0.5]])
  fin(b, 0, 0.6, 2.5, [-8.0, -9.5], [-9.6, -10.6], 0, 0.22)
  surf(b, [[0.1, -8.6, -9.8], [2.2, -8.8, -9.8]], 0.4, 0.1, 0)
  tailRotor(b, 0.4, 2.7, -10.1, 1.65)
  wheel(b, 0, -0.9, -6.4, 0.24, 0.1)
  mast(b, 1.3, 0.7, 0.2)
  rotor(b, 2.15, 8.2, 4, 0.52)
  return done(b, 15.5)
}

/** Mi-8: long round cabin with round windows, glazed nose, long engine hump, side tanks, clamshell rear */
function mi8(b: Builder): Mesh {
  b.loft(0, [[-5.0, 1.0, 0.8, 0.4, 0.8], [-3.6, 2.4, 2.1, -0.1, 0.7], [-2.0, 2.5, 2.5, -0.3, 0.7], [4.0, 2.5, 2.5, -0.3, 0.7], [5.6, 2.1, 2.0, -0.45, 0.85], [6.6, 1.0, 0.9, -0.65, 1]], 0, 2)
  b.loft(0, [[4.55, 2.3, 0.95, 0.4, 0.8], [5.6, 2.0, 1.05, -0.05, 0.9], [6.45, 1.05, 0.55, -0.45, 1]], 2, 2)
  b.box(0, 0.3, 5.7, 0.08, 0.1, 1.5, 0)
  for (const s of [-1, 1]) {
    for (const z of [-2.2, -0.9, 0.4, 1.7, 3.0]) b.lathe('x', [s * 1.24, 0.1, z], [[0, -0.03], [0.24, -0.03], [0.24, 0.03], [0, 0.03]], 2, 8, 1, 1, 0, false)
    tube(b, s * 1.6, -1.0, [[-2.6, 0], [-2.2, 0.45], [2.4, 0.45], [2.8, 0]], 3) // external tanks
    slab(b, [[s * 1.2, -0.2], [s * 3.0, -0.4], [s * 3.0, -1.0], [s * 1.2, -1.2]], -0.45, 0.12, 3)
    tube(b, s * 2.7, -0.8, [[-1.5, 0.25], [0.2, 0.25], [0.35, 0.12]], 2)
    b.box(s * 0.42, 1.4, 3.65, 0.55, 0.55, 0.15, 2)
    wheel(b, s * 2.0, -2.15, -1.0, 0.45, -1.0)
  }
  // Clamshell doors seam
  b.box(0, 0.3, -4.55, 0.08, 1.0, 0.1, 2, 0.8)
  b.loft(0, [[-3.0, 1.4, 0.9, 1.35, 0.6], [1.0, 1.9, 1.25, 1.55, 0.5], [3.6, 1.6, 1.0, 1.4, 0.6]], 3)
  b.loft(0, [[-12.0, 0.45, 0.6, 0.85, 0.7], [-3.8, 1.2, 1.3, 0.8, 0.7]])
  fin(b, 0, 0.8, 2.9, [-10.9, -12.4], [-12.3, -13.2], 0, 0.25)
  surf(b, [[0.2, -9.6, -10.4], [1.6, -9.8, -10.4]], 0.75, 0.1, 0)
  tailRotor(b, -0.45, 3.3, -12.7, 1.95)
  wheel(b, 0, -2.15, 4.6, 0.33, -1.3)
  mast(b, 1.9, 0.6, 0.28)
  rotor(b, 2.65, 10.3, 5, 0.55)
  return done(b, 19.5)
}

/** MH-6 Little Bird: egg-shaped body, glass bubble, skids, troopers on side benches, thin boom with T tail */
function littleBird(b: Builder): Mesh {
  b.loft(0, [[-1.7, 0.4, 0.5, 0.25, 1], [-0.9, 1.35, 1.45, 0.05, 1], [0.5, 1.55, 1.6, 0, 1], [1.6, 1.3, 1.35, -0.1, 1], [2.2, 0.6, 0.6, -0.25, 1]], 0, 3, true)
  b.loft(0, [[0.7, 1.5, 0.95, 0.38, 1], [1.6, 1.34, 1.05, 0.1, 1], [2.24, 0.62, 0.45, -0.18, 1]], 2, 3, true)
  for (const s of [-1, 1]) {
    b.box(s * 0.95, -0.55, -0.1, 0.45, 0.1, 1.9, 3) // bench
    for (const z of [-0.55, 0.3]) {
      b.box(s * 0.98, -0.18, z, 0.34, 0.6, 0.36, 3)
      b.box(s * 0.98, 0.25, z, 0.26, 0.26, 0.26, 2)
    }
    b.box(s * 0.95, -1.35, 0.2, 0.1, 0.1, 3.0, 2)
    for (const z of [-0.5, 0.9]) b.box(s * 0.8, -1.0, z, 0.08, 0.75, 0.08, 2)
    tube(b, s * 1.5, -0.6, [[-0.3, 0.17], [0.9, 0.17], [1.0, 0.1]], 2)
  }
  b.box(0, -0.6, 0.3, 2.9, 0.08, 0.2, 2)
  tube(b, 0, 0.35, [[-5.6, 0.13], [-1.3, 0.3]], 0, 7)
  fin(b, 0, 0.35, 1.2, [-5.0, -5.8], [-5.5, -6.0], 0, 0.1)
  fin(b, 0, -0.3, 0.6, [-5.3, -5.7], [-5.1, -5.8], 0, 0.1)
  surf(b, [[0.05, -5.35, -5.9], [1.1, -5.5, -5.9]], 1.5, 0.08, 3)
  for (const s of [-1, 1]) b.box(s * 1.1, 1.5, -5.7, 0.07, 0.6, 0.4, 0)
  tailRotor(b, -0.22, 0.45, -5.75, 0.75)
  mast(b, 0.75, 0.65, 0.14)
  rotor(b, 1.55, 4.2, 5, 0.22)
  return done(b, 8.4)
}

/** Small unmanned helicopter (MDP-01 Termit): slim pod with no cockpit, a sensor ball under the nose, skids, a thin
 *  tail boom with a small fin and tail rotor, two-bladed main rotor */
function heliDrone(b: Builder): Mesh {
  b.loft(0, [[-1.1, 0.35, 0.45, 0.15, 1], [-0.4, 0.8, 0.9, 0.05, 1], [0.9, 0.85, 0.95, 0, 1], [1.6, 0.55, 0.6, -0.08, 1], [1.95, 0.2, 0.2, -0.12, 1]], 0, 3, true)
  b.loft(0, [[0.0, 0.55, 0.35, 0.5, 1], [0.9, 0.5, 0.3, 0.45, 1]], 3, 3, true)
  b.lathe('y', [0, -0.55, 1.35], [[0, -0.2], [0.17, -0.12], [0.2, 0.05], [0.12, 0.2], [0, 0.25]], 2, 10)
  for (const s of [-1, 1]) {
    b.box(s * 0.5, -0.85, 0.2, 0.06, 0.06, 2.1, 2)
    for (const z of [-0.3, 0.7]) b.box(s * 0.42, -0.62, z, 0.05, 0.45, 0.05, 2, s * 0.35)
  }
  tube(b, 0, 0.2, [[-3.4, 0.07], [-0.9, 0.18]], 0, 7)
  fin(b, 0, 0.2, 0.6, [-3.0, -3.5], [-3.25, -3.6], 0, 0.06)
  tailRotor(b, -0.12, 0.35, -3.35, 0.45)
  mast(b, 0.45, 0.4, 0.08)
  rotor(b, 0.95, 3.0, 2, 0.16)
  return done(b, 5.4)
}

/** Ka-226: coaxial rotors over a boxy pod, two tail booms with a broad H tail, four wheels */
function ka226(b: Builder): Mesh {
  b.loft(0, [[-1.8, 1.5, 1.5, -0.2, 0.3], [1.2, 1.7, 1.7, -0.2, 0.4], [2.4, 1.5, 1.35, -0.35, 0.7], [3.1, 0.7, 0.7, -0.55, 1]], 0, 2)
  b.loft(0, [[1.35, 1.72, 0.85, 0.25, 0.6], [2.45, 1.5, 0.8, -0.02, 0.8], [3.05, 0.75, 0.4, -0.38, 1]], 2, 2)
  for (const s of [-1, 1]) b.box(s * 0.84, 0.0, 0.0, 0.04, 0.55, 1.5, 2)
  b.loft(0, [[-1.6, 1.0, 0.65, 0.85, 0.6], [0.9, 1.2, 0.75, 0.85, 0.6]], 3)
  for (const s of [-1, 1]) {
    tube(b, s * 0.75, 0.65, [[-4.6, 0.14], [-1.2, 0.24]], 3)
    fin(b, s * 1.55, 0.0, 1.7, [-3.8, -5.0], [-4.3, -5.1], 0, 0.12)
    wheel(b, s * 1.15, -1.4, -0.8, 0.33, -0.7)
    wheel(b, s * 0.8, -1.45, 1.8, 0.28, -0.8)
  }
  surf(b, [[0, -3.95, -4.8], [1.6, -3.95, -4.8]], 0.65, 0.1, 0)
  mast(b, 0.9, 2.1, 0.15)
  rotor(b, 1.75, 5.5, 3, 0.34)
  rotor(b, 2.8, 5.5, 3, 0.34, 0, 9, 1.45)
  return done(b, 8.4)
}

/** CH-47 Chinook: long square body, two three-bladed rotors end to end, tall rear pylon, side sponsons.
 *  The front hub is the origin (it spins); the rear one is still blades in a blur disc */
function chinook(b: Builder): Mesh {
  b.loft(0, [[-12.6, 2.4, 1.3, 0.1, 0.25], [-10.6, 3.1, 2.5, -0.5, 0.2], [0.8, 3.1, 2.5, -0.5, 0.2], [2.4, 2.7, 2.1, -0.6, 0.6], [3.2, 1.4, 1.1, -0.9, 0.9]], 0, 2)
  b.loft(0, [[1.2, 3.0, 0.8, 0.3, 0.3], [2.45, 2.65, 0.85, 0.1, 0.6], [3.15, 1.45, 0.45, -0.45, 0.9]], 2, 2)
  for (const s of [-1, 1]) {
    for (const z of [-8, -6, -4, -2, -0.2]) b.box(s * 1.56, -0.15, z, 0.04, 0.45, 0.5, 2)
    b.loft(s * 1.8, [[-9.6, 0.5, 0.7, -1.35, 0.6], [-8.8, 0.75, 0.95, -1.35, 0.5], [-0.8, 0.75, 0.95, -1.35, 0.5], [0, 0.5, 0.6, -1.35, 0.6]], 3)
    tube(b, s * 2.05, 1.0, [[-12.9, 0.35], [-12.3, 0.6], [-10.4, 0.55], [-9.9, 0.4]], 3) // engines
    b.box(s * 2.05, 1.0, -9.88, 0.55, 0.55, 0.06, 2)
    b.box(s * 1.6, 1.0, -11.3, 0.7, 0.2, 0.8, 0)
    for (const z of [-9.0, -0.6]) wheel(b, s * 1.8, -2.45, z, 0.45, -1.5)
  }
  b.loft(0, [[-1.4, 1.0, 0.6, 0.9, 0.5], [0, 1.4, 1.2, 1.2, 0.5], [1.4, 0.8, 0.6, 0.9, 0.6]]) // front pylon
  b.side([[-12.8, 0.6], [-9.4, 0.6], [-11.2, 3.1], [-12.9, 3.1]], -0.55, 0.55) // rear pylon
  b.loft(0, [[-10.6, 0.6, 0.35, 0.85, 0.5], [-1.0, 0.6, 0.35, 0.85, 0.5]], 3) // drive-shaft tunnel
  mast(b, 1.6, 0.6, 0.25)
  rotor(b, 2.4, 9.0, 3, 0.75)
  mast(b, 3.0, 0.6, 0.25, -11.9)
  rotor(b, 3.8, 9.0, 3, 0.75, -11.9, 2, 1.45)
  return done(b, 16)
}

/** Mi-26: enormous round fuselage, eight blades, big engine hump, tall fin */
function mi26(b: Builder): Mesh {
  b.loft(0, [[-9.0, 2.0, 1.6, 0.6, 0.8], [-5.5, 4.2, 4.0, -0.4, 0.7], [7.0, 4.2, 4.0, -0.4, 0.7], [10.0, 3.4, 3.2, -0.6, 0.9], [11.8, 1.6, 1.5, -1.0, 1]], 0, 2)
  b.loft(0, [[8.2, 3.9, 1.3, 0.55, 0.8], [10.1, 3.2, 1.6, -0.1, 0.9], [11.6, 1.7, 0.9, -0.75, 1]], 2, 2)
  b.loft(0, [[-5.0, 2.0, 1.2, 2.0, 0.7], [0, 2.9, 1.9, 2.4, 0.5], [6.0, 2.5, 1.6, 2.2, 0.6]], 3)
  for (const s of [-1, 1]) {
    for (const z of [-4, -1.5, 1, 3.5, 6]) b.lathe('x', [s * 2.08, 0.1, z], [[0, -0.04], [0.33, -0.04], [0.33, 0.04], [0, 0.04]], 2, 8, 1, 1, 0, false)
    b.box(s * 0.65, 2.3, 6.05, 0.85, 0.85, 0.2, 2)
    b.loft(s * 2.0, [[-4.5, 0.6, 1.0, -1.9, 0.6], [3.5, 0.9, 1.3, -1.9, 0.6], [4.5, 0.5, 0.7, -1.9, 0.8]], 3)
    wheel(b, s * 2.9, -3.4, -2.0, 0.65, -1.8)
  }
  b.loft(0, [[-20.0, 0.7, 1.0, 1.4, 0.7], [-8.0, 2.2, 2.3, 0.7, 0.7]])
  fin(b, 0, 1.4, 5.0, [-17.8, -20.4], [-20.6, -22.0], 0, 0.45)
  surf(b, [[0.4, -15.6, -17.2], [3.6, -16.1, -17.2]], 1.3, 0.16, 0)
  tailRotor(b, 0.75, 5.6, -20.9, 3.6)
  wheel(b, 0, -3.4, 8.5, 0.5, -2.2)
  mast(b, 3.1, 1.0, 0.5)
  rotor(b, 4.2, 16, 8, 0.7)
  return done(b, 34)
}

/** MV-22 Osprey: high wing with tilting nacelles (upright) and huge proprotors, H tail */
function osprey(b: Builder): Mesh {
  b.loft(0, [[-8.4, 0.8, 0.8, 0.5, 0.5], [-4.5, 2.4, 2.1, 0.1, 0.4], [-2.0, 2.6, 2.5, -0.1, 0.35], [5.0, 2.6, 2.5, -0.1, 0.35], [7.4, 2.0, 1.8, -0.35, 0.6], [8.7, 0.6, 0.6, -0.65, 0.9]], 0, 2)
  b.loft(0, [[5.4, 2.4, 0.8, 0.8, 0.5], [7.2, 2.0, 0.95, 0.35, 0.6], [8.3, 0.9, 0.45, -0.2, 0.8]], 2, 2)
  surf(b, [[0, 2.0, -0.6], [7.0, 2.2, 0.1]], 1.4, 0.4, 0)
  for (const s of [-1, 1]) {
    b.loft(s * 1.45, [[-2.5, 0.6, 0.9, -0.9, 0.6], [2.5, 0.8, 1.0, -0.9, 0.6], [3.2, 0.3, 0.4, -0.9, 0.8]], 3)
    b.lathe('y', [s * 7.3, 0.4, 1.0], [[0.35, 0], [0.62, 0.5], [0.72, 2.0], [0.55, 2.8], [0.28, 3.1], [0, 3.6]], 3, 10)
    for (let i = 0; i < 3; i++) {
      const a = 0.5 + (i / 3) * Math.PI * 2
      b.box(s * 7.3 + Math.sin(a) * 2.75, 3.75, 1.0 + Math.cos(a) * 2.75, 0.55, 0.06, 5.5, 2, 0, a)
    }
    disc(b, 'y', [s * 7.3, 3.7, 1.0], 5.6)
    fin(b, s * 2.75, 0.1, 3.0, [-6.7, -8.7], [-7.8, -8.9], 0, 0.2, 3)
    wheel(b, s * 1.6, -2.1, -1.5, 0.4, -1.2)
  }
  surf(b, [[0, -6.8, -8.4], [2.75, -6.8, -8.4]], 0.85, 0.2, 0)
  wheel(b, 0, -2.1, 5.8, 0.35, -1.2)
  return done(b, 17.5)
}

/* ───────────── Drones ───────────── */

/** MQ-9 Reaper: humped nose, long straight wing with Hellfires, upright V tail over a ventral fin, pusher prop */
function reaper(b: Builder): Mesh {
  b.loft(0, [[-4.9, 0.5, 0.55, 0, 0.8], [-2.5, 0.85, 0.85, 0, 0.7], [2.5, 0.75, 0.8, 0, 0.8], [3.6, 1.0, 1.15, 0.15, 1], [4.8, 0.85, 0.85, 0.1, 1], [5.5, 0.2, 0.2, 0, 1]], 0, 2, true)
  surf(b, [[0.3, 0.7, -0.6], [10, 0.1, -0.5]], -0.1, 0.14, 0)
  for (const s of [-1, 1]) {
    fin(b, s * 0.25, 0.15, 2.0, [-3.3, -4.7], [-4.5, -5.3], s * 1.9, 0.14, 3)
    for (const x of [2.0, 3.3]) store(b, s * x, -0.45, 0.2, 1.7, 0.12)
  }
  fin(b, 0, -1.4, 1.2, [-4.3, -5.0], [-3.5, -4.8], 0, 0.1, 3)
  b.lathe('y', [0, -0.85, 3.9], [[0, 0], [0.3, 0.12], [0.3, 0.38], [0, 0.5]], 2, 8)
  b.loft(0, [[-3.0, 0.45, 0.35, 0.55, 0.7], [-1.0, 0.45, 0.35, 0.55, 0.7]], 2) // intake
  prop(b, 0, 0, -5.45, 1.35)
  return done(b, 11)
}

/** Orion: slimmer, rounded nose, mid wing with a slight kink, wide V tail, pusher prop */
function orion(b: Builder): Mesh {
  b.loft(0, [[-3.6, 0.35, 0.4, 0, 1], [-1.5, 0.75, 0.75, 0, 0.9], [2.0, 0.85, 0.95, 0.05, 0.9], [3.4, 0.7, 0.75, 0, 1], [4.0, 0.15, 0.15, -0.05, 1]], 0, 3, true)
  surf(b, [[0.3, 0.6, -0.5], [2.6, 0.4, -0.5], [8, -0.5, -0.95]], 0.15, 0.13, 0)
  surf(b, [[6.6, -0.3, -0.85], [8, -0.5, -0.95]], 0.16, 0.16, 1)
  for (const s of [-1, 1]) {
    fin(b, s * 0.15, 0.05, 1.7, [-2.5, -3.6], [-3.3, -3.9], s * 2.0, 0.12, 3)
    store(b, s * 1.8, -0.3, 0.1, 1.3, 0.17, 3)
  }
  b.lathe('y', [0, -0.8, 2.6], [[0, 0], [0.25, 0.1], [0.25, 0.3], [0, 0.4]], 2, 8)
  prop(b, 0, 0, -3.95, 0.95)
  return done(b, 8)
}

/** RQ-4 Global Hawk: swollen whale nose, very long thin wing, engine pod on the back, V tail */
function globalHawk(b: Builder): Mesh {
  b.loft(0, [[-7.2, 0.3, 0.4, 0, 0.8], [-3.0, 1.2, 1.3, 0, 0.8], [2.0, 1.3, 1.4, 0, 0.8], [3.8, 1.8, 2.1, 0.3, 1], [5.8, 1.6, 1.8, 0.3, 1], [7.0, 0.7, 0.8, 0.05, 1], [7.3, 0.1, 0.1, 0, 1]], 0, 3, true)
  surf(b, [[0.6, 0.9, -1.0], [19.9, -2.2, -3.0]], -0.35, 0.24, 0)
  tube(b, 0, 1.1, [[-5.2, 0.45], [-3.5, 0.72], [-1.6, 0.68], [-1.3, 0.6]], 3, 10)
  tube(b, 0, 1.1, [[-1.32, 0.48], [-1.25, 0.48]], 2, 10)
  nozzle(b, 0, 1.1, -5.6, 0.42)
  for (const s of [-1, 1]) fin(b, s * 0.3, 0.2, 2.5, [-4.6, -6.6], [-6.4, -7.3], s * 2.6, 0.18, 0)
  return done(b, 14.6)
}

/** RQ-170 Sentinel: small thick flying wing, clipped tips, humped middle with two sensor fairings */
function rq170(b: Builder): Mesh {
  surf(b, [[0, 2.3, -1.9], [1.6, 1.3, -1.25], [6.0, -0.9, -1.8]], 0, 0.22, 0)
  b.loft(0, [[-2.0, 0.6, 0.15, 0.05, 0.8], [-0.6, 1.9, 0.65, 0.2, 0.9], [1.0, 1.7, 0.75, 0.22, 0.9], [2.4, 0.3, 0.12, 0, 0.9]], 0, 2, true)
  b.box(0, 0.55, 0.9, 0.8, 0.12, 0.5, 2)
  b.box(0, 0.25, -1.7, 0.9, 0.18, 0.3, 2)
  for (const s of [-1, 1]) b.loft(s * 2.3, [[-1.0, 0.2, 0.15, 0.15, 1], [-0.2, 0.55, 0.35, 0.15, 1], [0.6, 0.2, 0.15, 0.12, 1]], 3)
  return done(b, 4.5)
}

/** S-70 Okhotnik: big flat flying wing, W trailing edge, round jet nozzle sticking out the back */
function okhotnik(b: Builder): Mesh {
  surf(b, [[0, 7.0, -4.4], [2.6, 3.6, -5.6], [4.6, 1.0, -3.6], [9.5, -3.6, -5.2]], 0, 0.3, 0)
  b.loft(0, [[-5.6, 1.5, 0.6, 0.2, 0.7], [-1.0, 3.6, 1.4, 0.2, 0.7], [2.8, 3.0, 1.5, 0.25, 0.7], [6.6, 0.4, 0.2, 0, 0.8]], 0, 2)
  b.box(0, 0.95, 3.1, 1.5, 0.3, 0.5, 2) // intake
  nozzle(b, 0, 0.15, -7.0, 0.8)
  for (const s of [-1, 1]) slab(b, [[s * 3.0, -1.5], [s * 7.0, -3.6], [s * 7.0, -4.0], [s * 3.0, -2.2]], 0.17, 0.05, 3)
  return done(b, 14)
}

/** RQ-7 Shadow: pod body, high straight wing, twin booms joined by an upside-down V tail, pusher prop */
function shadow7(b: Builder): Mesh {
  b.loft(0, [[-0.7, 0.3, 0.35, 0, 0.6], [0, 0.55, 0.55, 0, 0.6], [1.4, 0.45, 0.45, 0, 0.8], [1.8, 0.1, 0.1, -0.05, 1]], 0, 2)
  surf(b, [[0, 0.55, -0.1], [2.15, 0.45, 0.0]], 0.32, 0.09, 0)
  for (const s of [-1, 1]) {
    b.box(s * 0.75, 0.25, -0.75, 0.09, 0.09, 2.0, 3)
    fin(b, s * 0.75, 0.25, 0.65, [-1.3, -1.85], [-1.55, -1.85], -s * 0.75, 0.07, 3)
  }
  b.lathe('y', [0, -0.45, 1.05], [[0, 0], [0.18, 0.08], [0.18, 0.2], [0, 0.28]], 2, 8)
  prop(b, 0, 0, -0.8, 0.42)
  return done(b, 3.5)
}

/** Korsar: swept wing set far back with tip fins, small canards on the nose, pusher prop */
function korsar(b: Builder): Mesh {
  b.loft(0, [[-1.6, 0.35, 0.35, 0, 0.6], [-0.5, 0.55, 0.5, 0, 0.6], [1.4, 0.4, 0.4, 0, 0.8], [2.1, 0.08, 0.08, 0, 1]], 0, 2)
  surf(b, [[0.15, 0.45, -1.2], [2.8, -1.15, -1.65]], 0.05, 0.1, 0)
  surf(b, [[0.1, 1.55, 1.15], [1.0, 1.35, 1.1]], 0.05, 0.06, 3)
  for (const s of [-1, 1]) fin(b, s * 2.8, 0.0, 0.7, [-1.1, -1.7], [-1.55, -1.85], 0, 0.07, 3)
  b.box(0, 0.3, 0.6, 0.25, 0.14, 0.5, 2)
  prop(b, 0, 0, -1.75, 0.55)
  return done(b, 4)
}

/* ───────────── Fighters and strike jets ───────────── */

/** F-16 Viper: one tail, one engine, chin intake, bubble canopy, cropped delta with strakes, tip missiles */
function f16(b: Builder): Mesh {
  b.loft(0, [[-6.6, 1.3, 1.2, 0.05, 0.8], [-3.0, 1.7, 1.4, 0, 0.6], [2.2, 1.4, 1.2, 0.05, 0.6], [5.0, 1.0, 0.9, 0.05, 0.7], [7.0, 0.4, 0.4, 0, 0.9], [7.7, 0.05, 0.05, 0, 1]], 0, 2)
  b.loft(0, [[-1.0, 1.0, 0.7, -0.75, 0.6], [3.2, 1.15, 0.75, -0.75, 0.7]], 3) // intake trunk
  b.box(0, -0.75, 3.22, 0.9, 0.5, 0.06, 2)
  b.loft(0, [[1.4, 0.5, 0.3, 0.65, 1], [2.4, 0.85, 0.85, 0.75, 1], [3.8, 0.8, 0.8, 0.65, 1], [5.0, 0.3, 0.25, 0.4, 1]], 2, 3, true)
  surf(b, [[0.6, 4.2, 0], [1.2, 1.6, -1.0]], 0.05, 0.14, 0)
  surf(b, [[0.7, 2.0, -2.6], [4.8, -1.2, -2.4]], 0, 0.16, 0)
  surf(b, [[0.6, -4.3, -6.2], [2.8, -5.8, -6.8]], -0.05, 0.12, 0)
  fin(b, 0, 0.55, 2.9, [-2.4, -6.2], [-5.8, -7.0], 0, 0.18, 0)
  for (const s of [-1, 1]) {
    store(b, s * 4.92, 0, -1.6, 2.9, 0.1)
    store(b, s * 2.6, -0.45, -1.2, 3.2, 0.2)
    fin(b, s * 0.6, -1.1, 0.55, [-4.8, -5.7], [-4.0, -5.4], -s * 0.2, 0.08, 3)
  }
  nozzle(b, 0, 0.05, -7.5, 0.68)
  return done(b, 15)
}

/** Su-27 family: drooped long nose, big leading-edge extensions, two widely spaced engines with a tunnel
 *  between, tail stinger, twin upright fins outboard */
function flanker(b: Builder): Mesh {
  b.loft(0, [[-5.0, 1.3, 0.5, 0.25, 0.5], [0, 2.0, 0.9, 0.3, 0.6], [4.5, 1.5, 1.3, 0.3, 0.8], [8.0, 0.95, 0.95, 0.05, 1], [10.4, 0.3, 0.3, -0.25, 1], [11, 0.04, 0.04, -0.3, 1]], 0, 2)
  b.loft(0, [[3.4, 0.6, 0.4, 0.95, 1], [4.8, 0.95, 0.95, 1.05, 1], [6.2, 0.85, 0.8, 0.9, 1], [7.4, 0.3, 0.2, 0.5, 1]], 2, 3, true)
  surf(b, [[0.6, 6.4, -1], [1.7, 2.8, -3.0]], 0.3, 0.18, 0)
  surf(b, [[1.6, 2.9, -3.8], [7.3, -2.0, -3.8]], 0.25, 0.18, 0)
  for (const s of [-1, 1]) {
    b.loft(s * 1.6, [[-7.6, 1.15, 1.15, -0.1, 1], [-4.0, 1.4, 1.4, -0.15, 0.8], [1.4, 1.25, 1.3, -0.35, 0.3]], 3, 2)
    b.box(s * 1.6, -0.35, 1.42, 1.05, 1.05, 0.06, 2)
    nozzle(b, s * 1.6, -0.1, -8.5, 0.6)
    fin(b, s * 2.3, 0.2, 3.3, [-4.2, -7.4], [-7.0, -8.3], 0, 0.18, 0)
    surf1(b, s, [[2.2, -5.6, -8.0], [4.9, -8.0, -9.1]], 0.05, 0.12)
    store(b, s * 7.35, 0.25, -3.0, 2.8, 0.11)
    for (const x of [3.4, 5.0]) store(b, s * x, -0.15, -1.6, 3.4, 0.14)
  }
  tube(b, 0, 0.15, [[-11, 0.08], [-9.5, 0.25], [-5, 0.45]], 0)
  return done(b, 22)
}
/** One side of a surface pair */
function surf1(b: Builder, s: number, st: Station[], y: number, t: number, p = 0): void {
  const [[x0, l0, t0], [x1, l1, t1]] = st
  b.plates(y - t / 2, t, [[s * x0, l0], [s * x1, l1], [s * x1, t1], [s * x0, t0]], 1, p)
}

/** F-22 Raptor: chined nose, diamond wings, caret intakes, two nozzles side by side, big canted tails */
function f22(b: Builder): Mesh {
  b.loft(0, [[-6.8, 2.2, 0.7, 0, 0.1], [-2.0, 3.6, 1.3, 0, 0.1], [2.5, 3.0, 1.35, 0.05, 0.15], [5.5, 1.6, 1.1, 0.1, 0.2], [8.0, 0.8, 0.55, 0.05, 0.2], [9.5, 0.04, 0.04, 0, 0]])
  b.loft(0, [[2.0, 0.6, 0.3, 0.75, 1], [3.6, 1.05, 0.9, 0.82, 1], [5.2, 0.9, 0.75, 0.72, 1], [6.4, 0.3, 0.15, 0.55, 1]], 2, 2)
  surf(b, [[1.3, 4.2, -5.2], [6.8, -1.9, -3.3]], 0, 0.2, 0)
  surf(b, [[1.3, -4.3, -8.3], [4.4, -7.3, -9.4], [4.5, -7.4, -8.9]], -0.05, 0.14, 0)
  for (const s of [-1, 1]) {
    b.box(s * 1.45, -0.15, 3.0, 0.75, 0.95, 0.1, 2)
    fin(b, s * 1.5, 0.5, 2.8, [-2.8, -6.6], [-5.8, -7.2], s * 1.45, 0.18, 3)
    b.box(s * 0.62, 0, -7.4, 1.05, 0.55, 1.2, 2)
  }
  return done(b, 19)
}

/** Su-57: flat wide lifting body, engines far apart, movable leading-edge strakes, small canted tails, long stinger */
function su57(b: Builder): Mesh {
  surf(b, [[0, 6.6, -5.0], [1.5, 4.6, -5.0]], 0.15, 0.4, 0)
  b.loft(0, [[1.0, 1.9, 0.8, 0.25, 0.5], [4.5, 1.6, 1.15, 0.3, 0.5], [8.0, 1.0, 0.8, 0.1, 0.5], [10.3, 0.05, 0.05, -0.05, 0]], 0, 2)
  b.loft(0, [[4.0, 0.6, 0.3, 0.85, 1], [5.4, 1.0, 0.85, 0.92, 1], [6.8, 0.85, 0.7, 0.82, 1], [7.9, 0.25, 0.15, 0.55, 1]], 2, 3, true)
  surf(b, [[1.4, 5.6, 2.4], [2.5, 2.9, 2.0]], 0.17, 0.14, 3) // LEVCONs
  surf(b, [[1.5, 3.2, -4.4], [7.1, -2.4, -3.8]], 0.1, 0.2, 0)
  surf(b, [[2.0, -4.6, -7.2], [4.5, -7.0, -8.3]], 0, 0.12, 0)
  for (const s of [-1, 1]) {
    b.loft(s * 1.7, [[-7.2, 1.0, 0.95, -0.1, 1], [-4.0, 1.35, 1.15, -0.15, 0.5], [2.4, 1.2, 1.1, -0.35, 0.15]], 3)
    b.box(s * 1.7, -0.35, 2.43, 1.0, 0.85, 0.06, 2)
    nozzle(b, s * 1.7, -0.1, -8.1, 0.55)
    fin(b, s * 2.2, 0.35, 2.0, [-4.3, -6.9], [-6.4, -7.5], s * 0.9, 0.16, 3)
  }
  tube(b, 0, 0.1, [[-9.8, 0.08], [-7, 0.35], [-4, 0.5]], 0)
  return done(b, 20)
}

/** MiG-31: long heavy interceptor, big square intakes, tandem cockpit, two huge nozzles, twin fins */
function mig31(b: Builder): Mesh {
  b.loft(0, [[2.0, 2.0, 1.5, 0.15, 0.3], [6.0, 1.45, 1.5, 0.15, 0.6], [9.0, 1.0, 1.05, 0.05, 1], [11.4, 0.05, 0.05, -0.05, 1]], 0, 2)
  b.loft(0, [[3.2, 0.5, 0.25, 0.95, 1], [4.4, 0.85, 0.65, 1.0, 1], [6.8, 0.75, 0.6, 0.92, 1], [7.8, 0.3, 0.2, 0.75, 1]], 2, 2)
  b.box(0, 1.2, 5.2, 0.9, 0.2, 0.25, 0)
  b.loft(0, [[-8.6, 2.6, 0.6, 0.45, 0.2], [2.0, 2.0, 0.9, 0.55, 0.3]]) // spine deck
  for (const s of [-1, 1]) {
    b.loft(s * 1.45, [[-9.2, 1.45, 1.45, 0, 1], [-5.0, 1.5, 1.7, -0.05, 0.4], [4.6, 1.15, 1.75, -0.05, 0.05]], 3, 2)
    b.box(s * 1.45, -0.05, 4.63, 0.98, 1.55, 0.06, 2)
    nozzle(b, s * 1.45, 0, -10.6, 0.75)
    fin(b, s * 1.9, 0.6, 3.1, [-4.6, -8.6], [-7.8, -9.6], s * 0.5, 0.2, 0)
    for (const z of [0.5, -3.5]) store(b, s * 0.55, -0.85, z, 3.6, 0.2)
  }
  surf(b, [[2.0, 1.8, -4.6], [6.7, -3.2, -5.0]], 0.45, 0.2, 0)
  surf(b, [[1.9, -6.6, -9.4], [4.4, -9.7, -10.9]], 0.1, 0.16, 0)
  return done(b, 22.7)
}

/** Su-24: broad flat-sided body, side-by-side cockpit, swing wing on wide gloves, one tall fin */
function su24(b: Builder): Mesh {
  b.loft(0, [[-9.6, 2.2, 1.0, 0, 0.3], [-5.0, 3.0, 1.7, 0, 0.2], [3.5, 2.8, 1.7, 0, 0.2], [6.5, 1.8, 1.5, 0, 0.5], [9.0, 1.1, 1.0, -0.1, 0.9], [11, 0.06, 0.06, -0.15, 1]], 0, 2)
  b.loft(0, [[3.6, 1.1, 0.3, 0.9, 0.6], [4.8, 1.75, 0.85, 0.95, 0.7], [6.3, 1.45, 0.75, 0.75, 0.7], [7.3, 0.7, 0.2, 0.45, 0.8]], 2, 2)
  b.box(0, 1.3, 5.1, 0.1, 0.2, 1.8, 0)
  surf(b, [[1.3, 3.8, -4.0], [2.9, 0.2, -3.6]], 0.45, 0.22, 3) // fixed gloves
  surf(b, [[2.6, 0.5, -2.8], [8.2, -4.4, -5.9]], 0.45, 0.16, 0) // swinging panels, part swept
  surf(b, [[1.3, -6.2, -9.0], [4.2, -9.2, -10.5]], -0.1, 0.14, 0)
  fin(b, 0, 0.8, 3.5, [-4.2, -9.0], [-8.6, -10.2], 0, 0.24, 0)
  for (const s of [-1, 1]) {
    b.box(s * 1.8, -0.1, 3.0, 0.7, 1.3, 2.0, 3)
    b.box(s * 1.8, -0.1, 4.03, 0.52, 1.1, 0.06, 2)
    nozzle(b, s * 0.7, -0.05, -10.8, 0.68)
    store(b, s * 2.3, -0.9, -0.8, 4.0, 0.25)
    fin(b, s * 1.0, -1.3, 0.6, [-6.0, -8.0], [-7.0, -7.8], s * 0.25, 0.1, 3)
  }
  return done(b, 22)
}

/** L-39 Albatros: slim trainer, straight tapered wing with tip tanks, side intakes, tandem canopy */
function l39(b: Builder): Mesh {
  b.loft(0, [[-5.4, 0.5, 0.6, 0.1, 0.9], [-1.0, 1.15, 1.2, 0, 0.8], [2.5, 1.0, 1.15, 0, 0.8], [4.8, 0.6, 0.6, -0.05, 1], [6.1, 0.05, 0.05, -0.1, 1]], 0, 2)
  b.loft(0, [[0.4, 0.5, 0.3, 0.6, 1], [1.4, 0.75, 0.75, 0.7, 1], [3.0, 0.7, 0.7, 0.62, 1], [4.1, 0.3, 0.2, 0.35, 1]], 2, 3, true)
  surf(b, [[0.4, 0.9, -1.4], [4.5, 0.15, -1.1]], -0.3, 0.18, 0)
  for (const s of [-1, 1]) {
    tube(b, s * 4.65, -0.3, [[-1.7, 0], [-1.2, 0.3], [0.2, 0.3], [0.9, 0]], 1, 8) // tip tanks
    b.loft(s * 0.7, [[-2.6, 0.3, 0.5, 0.25, 0.8], [0.4, 0.55, 0.6, 0.25, 0.8]], 3)
    b.box(s * 0.7, 0.25, 0.43, 0.4, 0.42, 0.06, 2)
  }
  surf(b, [[0.2, -4.0, -5.5], [2.2, -4.7, -5.5]], 0.45, 0.1, 0)
  fin(b, 0, 0.35, 2.4, [-3.0, -5.3], [-5.0, -6.0], 0, 0.14, 0)
  nozzle(b, 0, 0.1, -5.9, 0.32)
  return done(b, 12)
}

/** Yak-130: swept wing with strakes, two engines under the wing roots, big stepped canopy */
function yak130(b: Builder): Mesh {
  b.loft(0, [[-5.0, 0.6, 0.6, 0.15, 0.8], [-1.0, 1.1, 1.2, 0.1, 0.7], [2.5, 1.05, 1.2, 0.1, 0.8], [4.6, 0.75, 0.75, -0.05, 1], [5.8, 0.06, 0.06, -0.15, 1]], 0, 2)
  b.loft(0, [[0.6, 0.55, 0.35, 0.72, 1], [1.7, 0.85, 0.95, 0.85, 1], [3.2, 0.8, 0.85, 0.75, 1], [4.5, 0.3, 0.2, 0.35, 1]], 2, 3, true)
  surf(b, [[0.45, 3.4, -0.5], [1.3, 1.2, -1.2]], 0, 0.12, 0)
  surf(b, [[1.2, 1.3, -1.7], [4.9, -1.1, -2.1]], 0, 0.16, 0)
  for (const s of [-1, 1]) {
    b.loft(s * 0.85, [[-3.4, 0.6, 0.6, -0.35, 1], [1.6, 0.8, 0.8, -0.4, 0.6]], 3)
    b.box(s * 0.85, -0.4, 1.63, 0.6, 0.6, 0.06, 2)
    nozzle(b, s * 0.85, -0.35, -3.9, 0.32)
    store(b, s * 5.0, 0, -1.5, 2.0, 0.09)
  }
  surf(b, [[0.3, -3.5, -5.3], [2.4, -4.9, -5.7]], 0, 0.11, 0)
  fin(b, 0, 0.4, 2.3, [-2.4, -4.9], [-4.7, -5.6], 0, 0.14, 0)
  return done(b, 11.5)
}

/* ───────────── Close air support ───────────── */

/** A-10 Thunderbolt: straight low wing, two fat engine pods high on the rear, twin fins on the tailplane ends */
function a10(b: Builder): Mesh {
  b.loft(0, [[-8.0, 0.4, 0.5, 0.3, 0.8], [-3.0, 1.2, 1.4, 0.05, 0.6], [4.0, 1.35, 1.6, 0, 0.6], [6.8, 1.0, 1.1, -0.15, 0.8], [8.1, 0.35, 0.4, -0.35, 1]], 0, 2)
  b.loft(0, [[3.6, 0.6, 0.3, 0.8, 1], [4.6, 0.95, 0.85, 0.9, 1], [5.8, 0.85, 0.75, 0.75, 1], [6.8, 0.3, 0.15, 0.4, 1]], 2, 3, true)
  b.box(0.1, -0.55, 8.2, 0.28, 0.28, 0.9, 2) // GAU-8
  surf(b, [[0.5, 1.6, -1.4], [3.0, 1.6, -1.4], [8.7, 0.9, -0.95]], -0.55, 0.28, 0)
  for (const s of [-1, 1]) {
    tube(b, s * 1.65, 1.05, [[-5.3, 0.45], [-3.8, 0.8], [-1.6, 0.85], [-1.3, 0.7]], 3, 12)
    tube(b, s * 1.65, 1.05, [[-1.32, 0.55], [-1.24, 0.55]], 2, 12)
    nozzle(b, s * 1.65, 1.05, -5.7, 0.45)
    b.box(s * 0.85, 0.7, -3.2, 0.9, 0.2, 1.2, 0)
    b.loft(s * 2.7, [[-1.6, 0.35, 0.35, -0.75, 1], [1.8, 0.45, 0.45, -0.75, 1], [2.4, 0.1, 0.1, -0.75, 1]], 3) // gear pods
    for (const x of [3.9, 5.2, 6.5]) store(b, s * x, -0.95, -0.1, 2.2, 0.17)
    fin(b, s * 2.9, -0.2, 2.6, [-6.0, -8.2], [-6.9, -8.3], 0, 0.18, 0)
  }
  surf(b, [[0, -6.2, -7.9], [2.9, -6.2, -7.9]], 0.3, 0.16, 0)
  return done(b, 16.2)
}

/** Su-25: shoulder wing with a slight sweep, long engine tubes hugging the body, single fin, tip brake pods */
function su25(b: Builder): Mesh {
  b.loft(0, [[-7.6, 0.35, 0.45, 0.4, 0.8], [-3.0, 0.9, 1.1, 0.2, 0.6], [3.0, 1.15, 1.4, 0, 0.6], [6.0, 0.85, 0.95, -0.15, 0.8], [7.8, 0.3, 0.3, -0.3, 0.9]], 0, 2)
  b.loft(0, [[2.6, 0.5, 0.3, 0.7, 1], [3.5, 0.8, 0.7, 0.8, 1], [4.6, 0.7, 0.6, 0.65, 1], [5.6, 0.25, 0.15, 0.35, 1]], 2, 3, true)
  surf(b, [[0.5, 1.8, -1.6], [7.0, -0.55, -2.1]], 0.45, 0.2, 0)
  for (const s of [-1, 1]) {
    b.loft(s * 1.1, [[-4.6, 0.85, 0.85, -0.15, 1], [-2.0, 1.1, 1.15, -0.2, 0.8], [2.2, 0.95, 1.0, -0.2, 0.7]], 3, 2)
    b.box(s * 1.1, -0.2, 2.23, 0.68, 0.72, 0.06, 2)
    nozzle(b, s * 1.1, -0.15, -5.2, 0.42)
    tube(b, s * 7.15, 0.45, [[-2.4, 0.08], [-1.6, 0.25], [-0.2, 0.25], [0.4, 0]], 2)
    for (const x of [2.5, 3.7, 4.9, 6.0]) store(b, s * x, 0.05, -0.6 - x * 0.12, 2.0, 0.15, x > 5 ? 1 : 3)
  }
  surf(b, [[0.2, -5.5, -7.1], [2.5, -6.6, -7.4]], 0.6, 0.12, 0)
  fin(b, 0, 0.6, 2.7, [-4.0, -7.2], [-6.8, -8.0], 0, 0.18, 0)
  return done(b, 15.5)
}

/* ───────────── Bombers ───────────── */

/** B-52: long slab-sided body, huge high swept wing, eight engines in four twin pods, tall fin */
function b52(b: Builder): Mesh {
  b.loft(0, [[-24, 0.8, 1.2, 0.6, 0.5], [-17, 2.2, 3.0, 0.2, 0.4], [14, 2.9, 3.8, 0, 0.4], [20, 2.8, 3.2, -0.1, 0.6], [23.6, 1.4, 1.5, -0.4, 1]], 0, 2)
  b.loft(0, [[18.6, 2.6, 0.8, 1.35, 0.5], [21.0, 2.2, 1.0, 0.85, 0.7], [22.4, 1.2, 0.5, 0.3, 0.8]], 2, 2)
  surf(b, [[1.2, 10, -1], [28, -9.0, -13]], 1.7, 0.6, 0)
  for (const s of [-1, 1]) {
    for (const [x, z] of [[9.4, 6.0], [17.6, 0.2]]) {
      slab(b, [[s * x - 0.15, z + 0.5], [s * x + 0.15, z + 0.5], [s * x + 0.15, z - 3], [s * x - 0.15, z - 3]], 0.7, 1.4, 3)
      for (const dx of [-0.85, 0.85]) {
        tube(b, s * x + dx, -0.2, [[z - 2.2, 0.45], [z - 1, 0.8], [z + 2.2, 0.85], [z + 2.5, 0.65]], 3, 10)
        tube(b, s * x + dx, -0.2, [[z + 2.48, 0.52], [z + 2.56, 0.52]], 2, 10)
      }
    }
    tube(b, s * 22.5, 1.2, [[-11, 0], [-9.5, 0.55], [-6, 0.55], [-4.5, 0]], 3) // outer tanks
  }
  surf(b, [[0.8, -16.5, -22.5], [8.6, -22.0, -24.0]], 0.8, 0.3, 0)
  fin(b, 0, 1.4, 7.8, [-13.5, -21.5], [-21.0, -24.0], 0, 0.45, 0)
  return done(b, 48)
}

/** Tu-95: slender round body, swept wing, four long turboprop nacelles with contra-rotating props */
function tu95(b: Builder): Mesh {
  tube(b, 0, 0, [[-23, 0.3], [-19, 1.0], [-9, 1.5], [15, 1.5], [20, 1.35], [22.5, 0.7], [23, 0]], 0, 12)
  tube(b, 0, 0, [[20.4, 1.34], [22.0, 0.9]], 2, 12) // glazed nose
  b.box(0, 1.35, 17.5, 1.6, 0.4, 1.8, 2)
  b.box(0, 0.6, 24.2, 0.14, 0.14, 3.4, 3) // refuelling probe
  surf(b, [[1.0, 6.5, -2.5], [9, 1.0, -5.0], [25, -10.5, -13.5]], 0.3, 0.55, 0)
  for (const s of [-1, 1]) {
    for (const [x, z] of [[6.4, 6.2], [12.6, 2.0]]) {
      tube(b, s * x, -0.1, [[z - 7, 0.3], [z - 4, 0.8], [z + 1.5, 0.85], [z + 2.6, 0.55]], 3, 10)
      tube(b, s * x, -0.1, [[z + 2.6, 0.55], [z + 3.1, 0.38], [z + 3.9, 0]], 1, 8)
      prop(b, s * x, -0.1, z + 2.75, 2.8)
      disc(b, 'z', [s * x, -0.1, z + 3.25], 2.8)
      for (const a of [-1, 1]) b.box(s * x, -0.1, z + 3.25, 5.6, 0.25, 0.05, 2, 0, 0)
    }
  }
  surf(b, [[0.6, -16.5, -21], [7.8, -21.5, -23]], 0.4, 0.3, 0)
  fin(b, 0, 1.0, 7.5, [-13.5, -20.5], [-20.5, -23.5], 0, 0.4, 0)
  return done(b, 48)
}

/** B-1B Lancer: blended body, swing wings, engines in two twin boxes under the roots, nose vanes, mid tailplane */
function b1(b: Builder): Mesh {
  b.loft(0, [[-21, 0.8, 0.7, 0.3, 0.6], [-13, 2.8, 2.0, 0, 0.6], [8, 3.0, 2.4, 0, 0.6], [16, 2.2, 2.0, 0, 0.8], [22.5, 0.1, 0.1, -0.2, 1]], 0, 2)
  b.loft(0, [[13.6, 1.0, 0.4, 1.0, 0.8], [15.6, 1.8, 0.8, 0.95, 0.8], [17.6, 1.1, 0.35, 0.65, 0.8]], 2, 2)
  surf(b, [[1.2, 14, -9], [3.0, 5, -10], [6.0, 1.5, -9.5]], 0.1, 0.55, 0) // gloves
  surf(b, [[5.6, 1.2, -5.4], [18.5, -11.0, -13.5]], 0.1, 0.35, 0) // swinging panels
  for (const s of [-1, 1]) {
    b.box(s * 3.4, -1.3, -6.0, 3.0, 1.4, 9.0, 3)
    b.box(s * 3.4, -1.3, -1.45, 2.7, 1.15, 0.1, 2)
    for (const dx of [-0.7, 0.7]) nozzle(b, s * 3.4 + dx, -1.3, -12, 0.65)
    surf1(b, s, [[0.8, 15.4, 13.8], [2.9, 13.6, 12.8]], -0.6, 0.12, 3) // ride-control vanes
  }
  surf(b, [[0.5, -14, -19], [7.0, -20, -21.8]], 1.8, 0.28, 0)
  fin(b, 0, 0.6, 7.2, [-11, -19.5], [-19, -22.3], 0, 0.45, 0)
  return done(b, 44.5)
}

/** Tu-160: white, long sharp nose, smooth blended body, swing wings, two widely spaced twin-engine nacelles */
function tu160(b: Builder): Mesh {
  b.loft(0, [[-27, 0.3, 0.3, 0.8, 0.8], [-18, 2.2, 1.8, 0.4, 0.8], [6, 3.0, 2.8, 0.2, 0.8], [17, 2.4, 2.5, 0.1, 0.9], [23, 1.5, 1.5, -0.1, 1], [28, 0.05, 0.05, -0.4, 1]], 8, 3, true)
  b.loft(0, [[17.4, 1.2, 0.4, 1.25, 0.8], [19.4, 1.7, 0.7, 1.1, 0.8], [21.2, 1.0, 0.35, 0.8, 0.8]], 2, 2)
  surf(b, [[1.0, 16, -12], [3.6, 6, -14], [7.5, 0, -12]], 0.1, 0.6, 8)
  surf(b, [[7.0, -0.3, -7.5], [23, -15.5, -18]], 0.1, 0.35, 8)
  for (const s of [-1, 1]) {
    b.loft(s * 4.3, [[-15, 2.6, 1.5, -1.3, 0.8], [-9, 3.2, 1.9, -1.4, 0.3], [-1, 3.0, 1.8, -1.3, 0.15]], 8)
    b.box(s * 4.3, -1.3, -0.97, 2.7, 1.5, 0.1, 2)
    for (const dx of [-0.72, 0.72]) nozzle(b, s * 4.3 + dx, -1.3, -17, 0.7)
  }
  surf(b, [[0.4, -18, -23.5], [8.0, -25, -27]], 2.6, 0.3, 8)
  fin(b, 0, 1.0, 4.0, [-14, -24], [-19, -25], 0, 0.6, 8)
  fin(b, 0, 5.0, 4.6, [-19.4, -24.6], [-24, -26.5], 0, 0.3, 8)
  return done(b, 54)
}

/** B-2 Spirit: pure flying wing with a sawtooth trailing edge */
function b2(b: Builder): Mesh {
  surf(b, [[0, 10.5, -10.5], [4.3, 7.2, -6.0], [9.5, 3.2, -9.6], [15, -1.0, -5.8], [26, -9.4, -10.4]], 0, 0.5, 0)
  b.loft(0, [[-8.5, 1.2, 0.2, 0.2, 0.8], [-1, 5.0, 1.8, 0.4, 0.9], [4.5, 4.6, 2.3, 0.45, 0.9], [8.0, 2.6, 1.4, 0.3, 0.9], [10.4, 0.2, 0.1, 0, 0.9]], 0, 2, true)
  b.loft(0, [[5.8, 1.4, 0.3, 1.45, 0.8], [7.2, 2.0, 0.55, 1.2, 0.8], [8.4, 1.0, 0.25, 0.85, 0.8]], 2, 2)
  for (const s of [-1, 1]) {
    b.loft(s * 4.4, [[-5.0, 2.0, 0.2, 0.25, 0.5], [0, 2.8, 1.1, 0.5, 0.7], [3.4, 2.4, 1.2, 0.55, 0.6]], 3)
    b.box(s * 4.4, 0.75, 3.45, 2.0, 0.6, 0.1, 2) // intakes
    b.box(s * 4.4, 0.35, -3.8, 1.7, 0.12, 1.8, 2) // exhaust troughs
  }
  return done(b, 21)
}

/* ───────────── Cargo ───────────── */

/** Fat transport fuselage with an upswept tail ramp */
function hull(b: Builder, L: number, w: number): void {
  const h = L / 2
  b.loft(0, [[-h, w * 0.15, w * 0.2, w * 0.45, 0.8], [-h * 0.5, w * 0.8, w * 0.75, w * 0.13, 0.8], [-h * 0.25, w, w, 0, 0.8], [h * 0.6, w, w, 0, 0.8], [h * 0.85, w * 0.8, w * 0.8, -w * 0.05, 0.9], [h, w * 0.15, w * 0.2, -w * 0.15, 1]], 0, 2)
}

/** C-130 Hercules: straight high wing, four turboprops, side gear fairings, upright tail */
function c130(b: Builder): Mesh {
  hull(b, 30, 4.2)
  b.loft(0, [[10.6, 3.8, 1.0, 1.55, 0.6], [12.6, 3.2, 1.1, 1.15, 0.7], [13.8, 2.0, 0.6, 0.55, 0.8]], 2, 2)
  surf(b, [[0, 4.4, -0.6], [7, 4.4, -0.6], [20.2, 3.2, 0.4]], 2.2, 0.55, 0)
  for (const s of [-1, 1]) {
    for (const x of [5.2, 10.2]) {
      tube(b, s * x, 1.7, [[0.5, 0.3], [2.5, 0.65], [6.0, 0.6], [6.6, 0.45]], 3, 10)
      tube(b, s * x, 1.7, [[6.6, 0.3], [7.4, 0]], 2)
      prop(b, s * x, 1.7, 6.75, 2.2)
    }
    b.loft(s * 2.1, [[-4, 0.6, 0.8, -1.5, 0.7], [-2.5, 1.2, 1.6, -1.5, 0.6], [3, 1.2, 1.6, -1.5, 0.6], [4.5, 0.6, 0.8, -1.5, 0.7]], 3)
  }
  surf(b, [[0.4, -10.5, -14.6], [8.0, -12.4, -14.8]], 1.6, 0.3, 0)
  fin(b, 0, 1.8, 6.8, [-7.8, -14.0], [-13.0, -15.6], 0, 0.45, 0)
  return done(b, 30)
}

/** Il-76: swept high wing, four jet pods slung under it, glazed nose, T tail */
function il76(b: Builder): Mesh {
  hull(b, 46, 4.8)
  b.loft(0, [[17.5, 4.3, 1.1, 1.75, 0.7], [20, 3.6, 1.1, 1.3, 0.8], [21.4, 2.2, 0.6, 0.7, 0.8]], 2, 2)
  tube(b, 0, -1.4, [[18.8, 1.0], [20.5, 1.25], [21.6, 0.85]], 2, 10) // navigator's glazed chin
  surf(b, [[0, 8, -1], [25, -5.5, -9]], 2.5, 0.55, 0)
  for (const s of [-1, 1]) {
    for (const [x, z] of [[7.2, 4.6], [13.4, 1.2]]) {
      tube(b, s * x, 0.7, [[z - 2, 0.55], [z, 0.95], [z + 2.6, 1.0], [z + 2.9, 0.8]], 3, 10)
      tube(b, s * x, 0.7, [[z + 2.88, 0.66], [z + 2.96, 0.66]], 2, 10)
      b.box(s * x, 1.8, z - 0.5, 0.25, 1.0, 2.8, 0)
    }
    b.loft(s * 2.4, [[-5, 0.7, 1.0, -1.8, 0.7], [-3, 1.5, 2.0, -1.7, 0.6], [4, 1.5, 2.0, -1.7, 0.6], [6, 0.7, 1.0, -1.8, 0.7]], 3)
  }
  fin(b, 0, 2.0, 8.6, [-13, -21.0], [-21.5, -24.6], 0, 0.55, 0)
  surf(b, [[0, -20.5, -24.5], [8.6, -25.0, -26.5]], 10.6, 0.35, 0)
  return done(b, 46.5)
}

export const AIR: Record<string, (b: Builder) => Mesh> = {
  'attackHeli.us': apache, // AH-64D Apache Longbow
  'attackHeli.ru': ka52, // Ka-52 Alligator
  'gunshipHeli.us': (b) => hind(b, true), // Mi-24 training target
  'gunshipHeli.ru': (b) => hind(b, false), // Mi-24P Hind
  'mediumHeli.us': blackHawk, // UH-60 Black Hawk
  'mediumHeli.ru': mi8, // Mi-8MTV
  'smallHeli.us': littleBird, // MH-6 Little Bird
  'smallHeli.ru': ka226, // Ka-226
  'heavyHeli.us': chinook, // CH-47 Chinook
  'heavyHeli.ru': mi26, // Mi-26
  'tiltrotor.us': osprey, // MV-22B Osprey
  'droneMale.us': reaper, // MQ-9 Reaper
  'droneMale.ru': orion, // Orion (Inokhodets)
  'droneHale.us': globalHawk, // RQ-4 Global Hawk
  'droneStealth.us': rq170, // RQ-170 Sentinel
  'droneStealth.ru': okhotnik, // S-70 Okhotnik
  'droneSmall.us': shadow7, // RQ-7 Shadow
  'droneSmall.ru': korsar, // Korsar
  'droneHeli.ru': heliDrone, // MDP-01 Termit (unmanned helicopter)
  'fighter.us': f16, // F-16C
  'fighter.ru': flanker, // Su-27 / Su-35S
  'stealthFighter.us': f22, // F-22 Raptor
  'stealthFighter.ru': su57, // Su-57
  'interceptor.ru': mig31, // MiG-31BM
  'strikeFighter.ru': su24, // Su-24M
  'trainerJet.us': l39, // L-39 Albatros
  'trainerJet.ru': yak130, // Yak-130
  'casPlane.us': a10, // A-10C
  'casPlane.ru': su25, // Su-25SM
  'bomber.us': b52, // B-52H
  'bomber.ru': tu95, // Tu-95
  'swingBomber.us': b1, // B-1B Lancer
  'swingBomber.ru': tu160, // Tu-160
  'stealthBomber.us': b2, // B-2 Spirit (F-117 shares it)
  'cargoPlane.us': c130, // C-130J
  'cargoPlane.ru': il76, // Il-76MD
}
