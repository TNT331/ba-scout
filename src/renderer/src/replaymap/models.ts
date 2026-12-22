// Low-poly 3D models for the replay map, built from boxes, cylinders and cones (our own, no model files).
// Model space: +Z is the front, +Y up, X right. Sizes are in metres for a typical vehicle; the renderer
// scales each instance to the unit's real length (game data) and keeps it readable when zoomed out.
// Each vertex has a paint: 0 = player colour, 3 = darker player colour, 1 = bright, 2 = dark, 4/5 = ground shadow (centre/rim).
import raw from '@shared/game/combat.json'

import { Builder, type Mesh, mv, rect, tracks, tyres, truckFront, barrel, hatch, WEDGE, ammoBox, soldier } from './builder'
import { CATALOG } from './catalog'
import { CATEGORIES, type Category } from './categories'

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
  /** A unit category in one nation's look, e.g. 'mbt.ru' (see categories.ts) */
  | `${Category}.${'us' | 'ru'}`
  /** Supply pile, size tier 1-4 */
  | `sup${number}`

export type { Mesh } from './builder'

function make(kind: ModelKind): Mesh {
  const b = new Builder()
  if (kind.includes('.')) {
    // A category in one nation's look, from the catalog; old single model until it has one
    const draw = CATALOG[kind]
    if (draw) return draw(b)
    return make(LEGACY[kind.split('.')[0] as Category] ?? 'apc')
  }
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
    // Unguided rounds in real-looking paint (11 steel, 12 olive drab, 13 brass): shells are short and stubby with a
    // pointed nose and a brass driving band; rockets long and thin with tail fins. Missiles are white (below)
    case 'shell':
      b.lathe('z', [0, 0, 0], [[0.09, -0.42], [0.1, -0.36], [0.1, 0.08], [0.085, 0.2], [0.05, 0.3]], 12, 10, 1, 1, 0, false)
      b.lathe('z', [0, 0, 0], [[0.104, -0.3], [0.104, -0.2]], 13, 10, 1, 1, 0, false)
      b.lathe('z', [0, 0, 0], [[0.05, 0.3], [0.03, 0.37], [0, 0.42]], 11, 10, 1, 1, 0, false)
      b.lathe('z', [0, 0, 0], [[0, -0.42], [0.09, -0.42]], 11, 10, 1, 1, 0, false)
      return b.done(true)
    case 'rocket':
      b.lathe('z', [0, 0, 0], [[0.07, -1.25], [0.08, -1.15], [0.08, 0.95], [0.05, 1.2], [0, 1.35]], 12, 8, 1, 1, 0, false)
      b.lathe('z', [0, 0, 0], [[0.081, 0.6], [0.081, 0.75]], 13, 8, 1, 1, 0, false)
      b.box(0, 0, -1.05, 0.42, 0.025, 0.3, 11); b.box(0, 0, -1.05, 0.025, 0.42, 0.3, 11)
      return b.done(true)
    case 'missile':
      b.lathe('z', [0, 0, 0], [[0.12, -1.65], [0.15, -1.5], [0.15, 1.1], [0.1, 1.5], [0, 1.75]], 1, 10)
      b.box(0, 0, -1.4, 0.9, 0.04, 0.4, 1); b.box(0, 0, -1.4, 0.04, 0.9, 0.4, 1)
      b.box(0, 0, 0.4, 0.5, 0.03, 0.3, 1); b.box(0, 0, 0.4, 0.03, 0.5, 0.3, 1)
      return b.done(true)
    // Missiles: bodies in their class colour (paint 0: amber anti-tank, cyan SAM, blue long-range SAM, magenta air-to-air,
    // red air-to-ground), white nose and fins, each with its own shape
    case 'mAtgm':
      // Short, fat body with a big cruciform wing in the middle and a tracker flare at the tail
      b.lathe('z', [0, 0, 0], [[0.06, -0.6], [0.11, -0.5], [0.11, 0.35], [0.09, 0.5], [0, 0.6]], 0, 8, 1, 1, 0, false)
      b.lathe('z', [0, 0, 0], [[0.1, 0.3], [0.1, 0.5], [0, 0.62]], 1, 8, 1, 1, 0, false)
      b.box(0, 0, -0.05, 0.75, 0.025, 0.22, 1); b.box(0, 0, -0.05, 0.025, 0.75, 0.22, 1)
      return b.done(true)
    case 'mSam':
      // Shoulder / short-range SAM: thin and long, small canards at the nose, fins at the tail
      b.lathe('z', [0, 0, 0], [[0.05, -0.8], [0.06, -0.7], [0.06, 0.6], [0, 0.85]], 0, 8, 1, 1, 0, false)
      b.lathe('z', [0, 0, 0], [[0.06, 0.45], [0.06, 0.62], [0, 0.85]], 1, 8, 1, 1, 0, false)
      b.box(0, 0, 0.45, 0.28, 0.02, 0.1, 1); b.box(0, 0, 0.45, 0.02, 0.28, 0.1, 1)
      b.box(0, 0, -0.68, 0.36, 0.02, 0.14, 1); b.box(0, 0, -0.68, 0.02, 0.36, 0.14, 1)
      return b.done(true)
    case 'mSamBig':
      // Long-range SAM: big, long body with a sharp nose and large tail fins
      b.lathe('z', [0, 0, 0], [[0.16, -2.6], [0.2, -2.4], [0.2, 1.6], [0.1, 2.3], [0, 2.6]], 0, 10, 1, 1, 0, false)
      b.lathe('z', [0, 0, 0], [[0.18, 1.5], [0.18, 1.8], [0.1, 2.3], [0, 2.6]], 1, 10, 1, 1, 0, false)
      b.box(0, 0, -2.2, 1.0, 0.04, 0.5, 1); b.box(0, 0, -2.2, 0.04, 1.0, 0.5, 1)
      return b.done(true)
    case 'mAam':
      // Air-to-air: slender, long strakes along the body, delta fins at the tail
      b.lathe('z', [0, 0, 0], [[0.07, -1.5], [0.08, -1.4], [0.08, 1.1], [0, 1.5]], 0, 8, 1, 1, 0, false)
      b.lathe('z', [0, 0, 0], [[0.08, 0.9], [0.08, 1.15], [0, 1.5]], 1, 8, 1, 1, 0, false)
      b.box(0, 0, 0.1, 0.3, 0.02, 1.4, 1); b.box(0, 0, 0.1, 0.02, 0.3, 1.4, 1)
      b.box(0, 0, -1.3, 0.55, 0.02, 0.3, 1); b.box(0, 0, -1.3, 0.02, 0.55, 0.3, 1)
      return b.done(true)
    case 'mAsm':
      // Air-to-ground: heavy body with flat pop-out wings
      b.lathe('z', [0, 0, 0], [[0.14, -1.6], [0.18, -1.45], [0.18, 1.0], [0.12, 1.45], [0, 1.6]], 0, 8, 1, 1, 0, false)
      b.lathe('z', [0, 0, 0], [[0.17, 0.9], [0.17, 1.1], [0.12, 1.45], [0, 1.6]], 1, 8, 1, 1, 0, false)
      b.box(0, 0, -0.1, 1.5, 0.04, 0.4, 1)
      b.box(0, 0, -1.4, 0.6, 0.03, 0.25, 1); b.box(0, 0, -1.4, 0.03, 0.6, 0.25, 1)
      return b.done(true)
    case 'bomb':
      // Fat olive bomb, yellow nose band, box tail
      b.lathe('z', [0, 0, 0], [[0.12, -1.2], [0.27, -0.8], [0.33, 0.2], [0.25, 1.0], [0, 1.4]], 12, 12, 1, 1, 0, false)
      b.lathe('z', [0, 0, 0], [[0.31, 0.45], [0.29, 0.65]], 13, 12, 1, 1, 0, false)
      b.box(0, 0, -1.2, 1.0, 0.05, 0.5, 11); b.box(0, 0, -1.2, 0.05, 1.0, 0.5, 11)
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
/** Unit → model: infantry squads by size; everything else by its category (categories.ts) in its nation's look */
export function modelOf(unitId: number): { kind: ModelKind; length: number } {
  const u = DB.units[String(unitId)]
  if (!u) return { kind: 'apc', length: 6 }
  const cat = Number(u[7]), role = Number(u[8]), len = Number(u[2]) || 6
  if (cat === 1 || (cat === 0 && role >= 30 && role < 40) || (cat === 4 && role === 30)) return { kind: `inf${squadSize(unitId)}` as ModelKind, length: 4 }
  const c = categoryOf(String(u[0]), cat, role)
  return { kind: `${c}.${Number(u[9]) === 1 ? 'ru' : 'us'}` as ModelKind, length: len }
}

/** The model category of a unit from its deck tab, role and name (game data). Grouped so units that look alike
 *  share a model; nation decides the look (Russian or NATO). */
export function categoryOf(name: string, cat: number, role: number): Category {
  const n = name
  const has = (re: RegExp): boolean => re.test(n)
  if (cat === 5) {
    if (has(/Osprey/)) return 'tiltrotor'
    if (has(/Little Bird|Killer Egg|Kiowa|KA-226|Dauphin|AS-365/i)) return 'smallHeli'
    if (has(/Mi-24|Mi-35/)) return 'gunshipHeli'
    if (role === 70 || role === 73) return has(/DAP/) ? 'mediumHeli' : 'attackHeli'
    if (has(/Chinook|CH-53|CH-47|MH-47|Mi-26|Mi-38/)) return 'heavyHeli'
    return 'mediumHeli'
  }
  if (cat === 6) {
    if (role === 163 || has(/AC-130/)) return 'cargoPlane'
    if (has(/B-2 |B-2$|F-117/)) return 'stealthBomber'
    if (role === 162) return has(/B-1|Tu-160|Tu-22/) ? 'swingBomber' : 'bomber'
    if (has(/F-22|F-35|Su-57/)) return 'stealthFighter'
    if (has(/MiG-31/)) return 'interceptor'
    if (has(/Su-24/)) return 'strikeFighter'
    if (has(/L-39|Yak-130/i)) return 'trainerJet'
    if (role === 160 || has(/EA-6B|YaK-38/i)) return 'casPlane'
    return 'fighter'
  }
  if (role === 100 || (cat === 0 && role === 70) || (cat === 4 && role === 100)) {
    if (has(/Global Hawk/)) return 'droneHale'
    if (has(/RQ-170|Okhotnik/)) return 'droneStealth'
    if (has(/Termit/)) return 'droneHeli'
    if (has(/Shadow|Korsar|Balloon/)) return 'droneSmall'
    return 'droneMale'
  }
  if (role === 11) return has(/Sprut|PT-76|Sheridan|M8 AGS|Booker|Scimitar|Uran/) ? 'lightTank' : 'mbt'
  if (role === 10) return has(/ACV|Bumerang|BTR-90|Vilkas|K16/) ? 'wheeledIfv' : 'ifv'
  if (role === 13 && cat === 2) {
    if (has(/Humvee|Tigr|G-Wagen|BRDM/)) return 'atgmCar'
    if (has(/M901|Shturm|Kornet-T|M985|BMOP|Toros/)) return 'atgmTracked'
    return 'atgmWheeled'
  }
  if (cat === 0 && role === 13) {
    if (has(/BRM|BFIST|FISTV|1V1|Scimitar|Spartan/)) return 'reconTracked'
    if (has(/Sarmat|Chaborz|IFAV|RSOV|Wolf|UAZ|TGB/)) return 'buggy'
    if (has(/Stryker|LAV/)) return 'apc'
    return 'armoredCar'
  }
  if (role === 12) {
    if (has(/Humvee|HMMWV|Tigr|M1301|ISV|Typhoon VDV|GMV|BPM-97|War Pig/)) return 'armoredCar'
    if (has(/M113|MT-LB|BTR-D|BTR-MDM|BTR-RD|BTR-ZD|AAVP|BMO-T|BTO|AMPV/)) return 'trackedApc'
    return 'apc'
  }
  if (role === 133 && cat === 2) return 'trackedApc'
  if (role === 14) {
    if (has(/MT-LB|M548|Vityaz|MT-SM/)) return 'trackedTruck'
    if (has(/LAV-L/)) return 'apc'
    return 'truck'
  }
  if (role === 15) return has(/Buk|Tor/) ? 'samMedium' : 'samLong'
  if (role === 16) {
    if (has(/Avenger|Gibka|Unimog|ZU-23/)) return 'shoradLight'
    if (has(/Pantsir|M-SHORAD|LAV-AD|Osa|Centurion|SLAMRAAM|MML|NASAMS|DT-30/)) return 'shoradWheeled'
    return 'shoradTracked'
  }
  if (role === 130) return has(/M270|TOS/) ? 'mlrsTracked' : 'mlrs'
  if (role === 132) return 'ballistic'
  if (role === 131) {
    if (has(/Tulpan|Magnolia/)) return 'mortarHeavy'
    if (has(/Nona|Vena|Floks|Drok/)) return 'mortarTurret'
    if (has(/MICLIC/)) return 'trackedApc'
    return 'mortar'
  }
  if (role === 133) return has(/Bereg|Malva|Brutus|Stryker SPH|Giatsint-K|Hawkeye/) ? 'wheeledArty' : 'artillery'
  return 'truck'
}

/** Old single models, used for a category that has no model of its own yet */
const LEGACY: Record<Category, ModelKind> = {
  mbt: 'tank', lightTank: 'tank', ifv: 'ifv', wheeledIfv: 'apc', apc: 'apc', trackedApc: 'ifv', armoredCar: 'recon', buggy: 'recon',
  reconTracked: 'ifv', atgmCar: 'atgm', atgmWheeled: 'apc', atgmTracked: 'ifv', truck: 'truck', trackedTruck: 'truck',
  samLong: 'sam', samMedium: 'shorad', shoradTracked: 'shorad', shoradWheeled: 'shorad', shoradLight: 'atgm', mlrs: 'mlrs', mlrsTracked: 'mlrs',
  ballistic: 'sam', mortar: 'mortar', mortarTurret: 'mortar', mortarHeavy: 'mortar', artillery: 'arty', wheeledArty: 'arty',
  attackHeli: 'attackHeli', gunshipHeli: 'attackHeli', mediumHeli: 'heli', smallHeli: 'heli', heavyHeli: 'heli', tiltrotor: 'heli',
  droneMale: 'drone', droneHale: 'drone', droneStealth: 'drone', droneSmall: 'drone', droneHeli: 'heli',
  fighter: 'jet', stealthFighter: 'jet', interceptor: 'jet', strikeFighter: 'jet', trainerJet: 'jet', casPlane: 'jet',
  bomber: 'bomber', swingBomber: 'bomber', stealthBomber: 'bomber', cargoPlane: 'cargoPlane',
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
  return { tur: m.tur, air: m.air, body: m.air || !foot ? m.length : foot, pos: m.pos, nrm: m.nrm, accent: m.paint.map((p) => (p === 1 ? 1 : p === 2 ? -1 : p === 3 ? -0.25 : p === 4 ? -2 : p === 5 ? -3 : p === 6 ? 2 : p === 7 ? 3 : p === 8 ? 0.35 : p === 9 ? 5 : p === 10 ? 6 : p === 11 ? 1.2 : p === 12 ? 1.3 : p === 13 ? 1.4 : 0)), length: m.length }
}
/** The vehicle, aircraft and shell models (squads are made when first needed) */
export const MODELS = Object.fromEntries(ALL.map((k) => [k, renderMesh(k)])) as Record<string, RenderMesh>

const ROTOR = new Set(['heli', 'attackHeli', 'gunshipHeli', 'mediumHeli', 'smallHeli', 'heavyHeli', 'tiltrotor', 'droneHeli'])
const FIXED = new Set(['jet', 'bomber', 'cargoPlane', 'drone', 'droneMale', 'droneHale', 'droneStealth', 'droneSmall', 'fighter', 'stealthFighter', 'interceptor', 'strikeFighter', 'trainerJet', 'casPlane', 'swingBomber', 'stealthBomber'])
const catOf = (kind: string): string => kind.split('.')[0]
/** Helicopter / tiltrotor model kind. */
export const isRotor = (kind: string): boolean => ROTOR.has(catOf(kind))
/** Fixed-wing aircraft (incl. drones). */
export const isFixedWing = (kind: string): boolean => FIXED.has(catOf(kind))
/** Big fast fixed-wing (jets, bombers, cargo): long trails, bigger missiles. */
export const isJet = (kind: string): boolean => isFixedWing(kind) && !catOf(kind).startsWith('drone')
/** Long/medium-range SAM launcher. */
export const isBigSam = (kind: string): boolean => ['sam', 'samLong', 'samMedium'].includes(catOf(kind))

/** The 2D map symbol for a model kind (see SYMBOLS in icons.ts) */
const SYMBOL_OF: Record<string, string> = {
  mbt: 'mbt', lightTank: 'lightTank', tank: 'mbt',
  ifv: 'ifv', wheeledIfv: 'ifvW', apc: 'apcW', trackedApc: 'apc', armoredCar: 'car', buggy: 'car',
  reconTracked: 'recon', recon: 'recon',
  atgmCar: 'atgmCar', atgmWheeled: 'atgmW', atgmTracked: 'atgm', atgm: 'atgm',
  truck: 'truck', trackedTruck: 'truck',
  samLong: 'sam', samMedium: 'sam', sam: 'sam', shoradTracked: 'aa', shoradWheeled: 'aaW', shoradLight: 'aaLight', shorad: 'aa',
  mlrs: 'mlrs', mlrsTracked: 'mlrs', ballistic: 'ballistic',
  mortar: 'mortar', mortarTurret: 'mortarHeavy', mortarHeavy: 'mortarHeavy',
  artillery: 'arty', wheeledArty: 'artyW', arty: 'arty',
  attackHeli: 'attackHeli', gunshipHeli: 'attackHeli', smallHeli: 'attackHeli', droneHeli: 'attackHeli',
  heli: 'heli', mediumHeli: 'heli', heavyHeli: 'heli', tiltrotor: 'heli',
  fighter: 'fighter', stealthFighter: 'fighter', interceptor: 'fighter', strikeFighter: 'fighter', trainerJet: 'fighter', jet: 'fighter',
  casPlane: 'cas', bomber: 'bomber', swingBomber: 'bomber', stealthBomber: 'bomber', cargoPlane: 'bomber',
  drone: 'drone', droneMale: 'drone', droneHale: 'drone', droneStealth: 'drone', droneSmall: 'drone'
}
export const symbolOf = (kind: string): string => (kind.startsWith('inf') ? 'inf' : SYMBOL_OF[catOf(kind)] ?? 'car')
