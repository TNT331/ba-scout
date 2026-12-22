// The battle inside a replay's recording (stream/session.bin): unit and missile movement, shots and zone owners.
// Packets (first two bytes of a record's payload): d2 00 spawn, d6 position update, d4 00 removal,
// 02 64 component message (101 = weapon fire), 00 51 game state (3 = zone owner). Everything else is skipped.
// Coordinates are Unity's own: x, y (height), z. Times are seconds on the ReplayView clock.
import type { ReplayView } from './model'
import { Reader } from './stream'

export interface UnitTrack {
  net: number
  /** Sample times; a still stretch keeps only its first and last sample */
  t: Float32Array
  x: Float32Array
  y: Float32Array
  z: Float32Array
  /** When the game took it off the map (death, refund, missile impact); null if still there at the end */
  end: number | null
}
export interface Shot {
  t: number
  shooter: number
  ammo: number
  /** Net id of the unit or missile aimed at */
  target: number | null
  /** Point aimed at, when the recording gives one */
  x?: number
  y?: number
  z?: number
}
export interface Missile {
  net: number
  ammo: number
  source: number | null
  target: number | null
  track: UnitTrack
}
/** A pile of supplies on the ground (unloaded or air-dropped) */
export interface Supply {
  net: number
  /** Player who dropped it */
  player: number
  x: number
  y: number
  z: number
  /** On the ground from `born` until `end` (used up, picked up or destroyed); null if still there */
  born: number
  end: number | null
  /** Supply left over time: [time, kg] */
  stock: [number, number][]
  /** Times it was being drawn from (the game's 1 s use animation, joined up): [start, end] */
  used: [number, number][]
  /** Blown up (not used up or picked up) */
  destroyed: boolean
}
export interface ZoneOwner {
  t: number
  /** Mission zone uid */
  zone: number
  /** 0 = Alpha, 1 = Bravo, null = nobody */
  side: 0 | 1 | null
}
export interface ReplayScene {
  /**
   * Units by net id. A unit reports no position while inside a vehicle: it looks parked where it got in,
   * then jumps to where it got out within a fraction of a second. Don't draw such a jump as movement.
   * A dead unit stays in the game for about 30 s more, so hide or wreck it at ReplayUnit.death, not `end`.
   */
  tracks: Map<number, UnitTrack>
  /** Health over time per unit: [time, hit points] (the game's own number; full health is the first value) */
  health?: Map<number, [number, number][]>
  /** A unit popped its smoke screen (ability ammo 268): [time, net]. Vehicles only */
  unitSmoke?: [number, number][]
  shots: Shot[]
  missiles: Missile[]
  zones: ZoneOwner[]
  supplies: Supply[]
}

/** Movement smaller than this (metres) counts as standing still */
const STILL = 0.05
/** The game's side numbers in zone messages */
const SIDE_ALPHA = 1
const SIDE_BRAVO = 4

/** One unit or missile while its samples are being collected. Times are stream milliseconds */
class Path {
  t: number[] = []
  x: number[] = []
  y: number[] = []
  z: number[] = []
  end: number | null = null
  constructor(readonly net: number) {}

  add(t: number, x: number, y: number, z: number): void {
    const n = this.t.length
    let at = n
    if (n && this.t[n - 1] === t) at = n - 1
    // Third sample of a still stretch: move the second one forward instead of adding
    else if (n > 1 && this.near(n - 2, x, y, z) && this.near(n - 1, x, y, z)) at = n - 1
    this.t[at] = t
    this.x[at] = x
    this.y[at] = y
    this.z[at] = z
  }
  private near(i: number, x: number, y: number, z: number): boolean {
    return Math.abs(this.x[i]! - x) < STILL && Math.abs(this.y[i]! - y) < STILL && Math.abs(this.z[i]! - z) < STILL
  }
  finish(offset: number): UnitTrack {
    const t = new Float32Array(this.t.length)
    for (let i = 0; i < t.length; i++) t[i] = this.t[i]! / 1000 + offset
    return {
      net: this.net,
      t,
      x: Float32Array.from(this.x),
      y: Float32Array.from(this.y),
      z: Float32Array.from(this.z),
      end: this.end == null ? null : this.end / 1000 + offset
    }
  }
}

interface Pile {
  net: number
  player: number
  x: number
  y: number
  z: number
  born: number
  end: number | null
  /** Air-dropped and still falling: the landing message gives its spot */
  falling: boolean
  points: number | null
  stock: [number, number][]
  used: [number, number][]
  destroyed: boolean
}
function stockAt(pile: Pile, ms: number, points: number): void {
  if (!isFinite(points)) return
  if (pile.points != null && points < pile.points) {
    const last = pile.used[pile.used.length - 1]
    if (last && ms <= last[1]) last[1] = ms + 1000
    else pile.used.push([ms, ms + 1000])
  }
  pile.points = points
  const kg = Math.max(0, Math.round(points))
  if (pile.stock[pile.stock.length - 1]?.[1] !== kg) pile.stock.push([ms, kg])
}

interface Flying {
  ammo: number
  source: number | null
  target: number | null
  path: Path
}

type Msg = Map<number, number | Uint8Array>
const message = (b: Uint8Array): Msg => new Map(new Reader(b).fields())
const sub = (m: Msg, n: number): Msg => {
  const v = m.get(n)
  if (!(v instanceof Uint8Array)) throw new Error('missing part of a message')
  return message(v)
}
const int = (m: Msg, n: number): number | null => {
  const v = m.get(n)
  return typeof v === 'number' ? v : null
}
const float = (m: Msg, n: number): number => {
  const v = m.get(n)
  return v instanceof Uint8Array && v.length === 4 ? new DataView(v.buffer, v.byteOffset, 4).getFloat32(0, true) : 0
}
/** Zigzag-coded signed number */
const signed = (r: Reader): number => {
  const v = r.varint()
  return v % 2 ? -(v + 1) / 2 : v / 2
}

export function readScene(stream: Uint8Array, view: ReplayView): ReplayScene {
  const data = new DataView(stream.buffer, stream.byteOffset, stream.byteLength)
  const units = new Map<number, Path>()
  const flying: Flying[] = []
  /** What each net id means right now (ids can be used again) */
  const live = new Map<number, Path>()
  const shots: Shot[] = []
  const zones: ZoneOwner[] = []
  const owners = new Map<number, 0 | 1 | null>()
  const piles = new Map<number, Pile>()
  const health = new Map<number, [number, number][]>()
  const unitSmoke: [number, number][] = []
  const lastSmoke = new Map<number, number>()
  const allPiles: Pile[] = []
  const spawnOf = new Map(view.units.map((u) => [u.net, u.spawn]))
  let low = Infinity
  let high = -Infinity

  const top = new Reader(stream)
  while (top.pos < stream.length) {
    let msg: Uint8Array
    try {
      const tag = top.varint()
      const wire = tag % 8
      if (wire !== 2) {
        if (wire === 0) top.varint()
        else if (wire === 1) top.take(8)
        else if (wire === 5) top.take(4)
        else break
        continue
      }
      msg = top.take(top.varint())
      if (Math.floor(tag / 8) !== 1) continue
    } catch {
      break // cut short: keep what was read
    }
    try {
      // The record: { 2: ms, 3: payload }
      const env = new Reader(msg)
      let ms = 0
      let p: Uint8Array | null = null
      while (env.pos < msg.length) {
        const tag = env.varint()
        if (tag === 16) ms = env.varint()
        else if (tag === 26) p = env.take(env.varint())
        else if (tag % 8 === 0) env.varint()
        else if (tag % 8 === 2) env.take(env.varint())
        else break
      }
      if (!p || p.length < 3) continue
      const a = p[0]
      const b = p[1]

      if (a === 0xd6) {
        // Positions: size(2), frame, server clock, count, then per entity: id, mask, floats
        const r = new Reader(p)
        r.pos = 3
        r.varint()
        r.varint()
        const count = r.varint()
        const base = p.byteOffset - stream.byteOffset
        for (let k = 0; k < count; k++) {
          const net = signed(r)
          let mask = r.take(1)[0]!
          if (mask === 0) {
            const kind = r.take(1)[0]!
            if (kind === 1 || kind === 2) {
              mask = 255
              signed(r) // parent entity
            } else if (kind) throw new Error('unknown position update')
          }
          const path = live.get(net)
          const n = path ? path.t.length - 1 : 0
          let x = path ? path.x[n]! : 0
          let y = path ? path.y[n]! : 0
          let z = path ? path.z[n]! : 0
          if (mask & 1) x = data.getFloat32(base + (r.pos += 4) - 4, true)
          if (mask & 2) y = data.getFloat32(base + (r.pos += 4) - 4, true)
          if (mask & 4) z = data.getFloat32(base + (r.pos += 4) - 4, true)
          // Skip rotation and scale (bit 7 covers the last three values)
          for (let c = 3; c < 10; c++) if (mask & (1 << Math.min(c, 7))) r.pos += 4
          if (path && mask & 7) path.add(ms, x, y, z)
        }
        continue
      }

      // The other packets: two type bytes, two size bytes, body
      if (p.length < 4) continue
      if (a === 0xd2 && b === 0x00) {
        const r = new Reader(p)
        r.pos = 4
        const flags = r.varint()
        const len = r.varint()
        const first = r.take(len)[0]
        const isUnit = len === 4 && first === 0x55 // "Unit"
        const isMissile = len === 7 && first === 0x4d // "Missile"
        const isSupply = len === 6 && first === 0x53 // "Supply"
        if (!isUnit && !isMissile && !isSupply) continue
        if (flags & 2) r.varint() // prefab id
        const net = signed(r)
        const player = signed(r)
        const about = message(r.take(r.varint()))
        const at = p.byteOffset - stream.byteOffset + r.pos
        r.take(12)
        if (isSupply) {
          // Field 1: supply points (float); field 7: air-dropped (still falling)
          const pile: Pile = { net, player, x: data.getFloat32(at, true), y: data.getFloat32(at + 4, true), z: data.getFloat32(at + 8, true), born: ms, end: null, falling: !!int(about, 7), points: null, stock: [], used: [], destroyed: false }
          const pts = about.get(1)
          if (pts instanceof Uint8Array && pts.length === 4) stockAt(pile, ms, float(about, 1))
          piles.set(net, pile)
          allPiles.push(pile)
          continue
        }
        const path = new Path(net)
        path.add(ms, data.getFloat32(at, true), data.getFloat32(at + 4, true), data.getFloat32(at + 8, true))
        live.set(net, path)
        if (isUnit) {
          units.set(net, path)
          const spawn = spawnOf.get(net)
          if (spawn != null) {
            const d = spawn - ms / 1000
            if (d < low) low = d
            if (d > high) high = d
          }
        } else {
          const shot = sub(sub(about, 3), 1)
          flying.push({ ammo: int(shot, 3) ?? 0, source: int(about, 4), target: int(shot, 6) || null, path })
        }
      } else if (a === 0x02 && b === 0x05) {
        // An air-dropped pile landed: its full position and rotation
        const r = new Reader(p)
        r.pos = 4
        const pile = piles.get(signed(r))
        if (pile?.falling) {
          r.varint()
          if (r.varint() === 33 && p.length - r.pos === 32) {
            const at = p.byteOffset - stream.byteOffset + r.pos
            pile.x = data.getFloat32(at, true); pile.y = data.getFloat32(at + 4, true); pile.z = data.getFloat32(at + 8, true)
            pile.born = ms
            pile.falling = false
          }
        }
      } else if (a === 0xdd && b === 0x00) {
        // Live values frame: a unit's health is value 1, supply left on a pile value 3
        const r = new Reader(p)
        r.pos = 4
        if (r.take(1)[0] !== 1) continue
        const flags = r.take(1)[0]!
        if (!(flags & 4) || flags & ~15) continue
        if (flags & 1) r.take(r.varint())
        if (flags & 2) for (let i = r.varint(); i > 0; i--) { signed(r); r.take(r.varint()) }
        for (let i = r.varint(); i > 0; i--) {
          const id = signed(r)
          const pile = piles.get(id), unit = units.has(id)
          const raw = r.take(r.varint())
          if ((!pile && !unit) || raw[0] !== 0xa2) continue
          const v = new Reader(raw)
          v.pos = 1
          while (v.pos < raw.length) {
            const key = v.take(1)[0]
            const bytes = v.take(v.varint())
            if (bytes.length !== 4) continue
            const val = new DataView(bytes.buffer, bytes.byteOffset, 4).getFloat32(0, true)
            if (key === 3 && pile) stockAt(pile, ms, val)
            if (key === 1 && unit && isFinite(val)) {
              const h = health.get(id) ?? []
              if (h[h.length - 1]?.[1] !== val) h.push([ms / 1000, val])
              health.set(id, h)
            }
          }
        }
      } else if (a === 0xd4 && b === 0x00) {
        const removal = message(p.subarray(4))
        const net = int(removal, 1)
        const pile = net == null ? undefined : piles.get(net)
        if (pile && pile.end == null) {
          // Removal reason 0x14: destroyed
          const why = removal.get(2)
          pile.destroyed = why instanceof Uint8Array && why.length === 5 && why[0] === 0x14
          pile.end = ms
          piles.delete(net!)
          continue
        }
        const path = net == null ? undefined : live.get(net)
        if (path) {
          path.end = ms
          live.delete(path.net)
        }
      } else if (a === 0x02 && b === 0xaa) {
        // Unit abilities (method from BA-Briefing, MIT): the smoke screen is a one-shot ability; an update without
        // field 2 holding an entry whose field 1 is 1 means it was just used
        const r = new Reader(p)
        r.pos = 4
        const id = signed(r)
        if (!units.has(id) || lastSmoke.get(id) === ms) continue
        r.varint() // component address
        const bytes = r.varint() - 1
        if (bytes <= 0 || bytes !== p.length - r.pos) continue
        const fields = [...new Reader(r.take(bytes)).fields()]
        if (fields.some(([tag, v]) => tag === 2 && typeof v === 'number' && v !== 0)) continue
        if (fields.some(([tag, v]) => tag === 1 && v instanceof Uint8Array && int(message(v), 1) === 1)) {
          unitSmoke.push([ms, id])
          lastSmoke.set(id, ms)
        }
      } else if (a === 0x02 && b === 0x64) {
        const r = new Reader(p)
        r.pos = 4
        const shooter = signed(r)
        r.varint() // component address
        const body = message(r.take(Math.max(0, r.varint() - 1)))
        if (int(body, 1) !== 101) continue
        const shot = sub(sub(body, 3), 1)
        const ammo = int(shot, 3)
        if (ammo == null || !units.has(shooter)) continue
        const out: Shot = { t: ms / 1000, shooter, ammo, target: int(shot, 6) || null }
        const point = shot.get(5)
        if (point instanceof Uint8Array && point.length) {
          const v = message(point)
          out.x = float(v, 1)
          out.y = float(v, 2)
          out.z = float(v, 3)
        }
        shots.push(out)
      } else if (a === 0x00 && b === 0x51) {
        const body = message(p.subarray(4))
        if (body.get(1) !== 3) continue
        const update = sub(body, 2)
        const zone = sub(update, 1)
        const id = int(zone, 1)
        if (id == null) continue
        const raw = int(zone, 2)
        // Field 2 of the update says whether the zone was taken; if not, it has no owner
        const side = !int(update, 2) ? null : raw === SIDE_ALPHA ? 0 : raw === SIDE_BRAVO ? 1 : null
        if (owners.has(id) && owners.get(id) === side) continue
        owners.set(id, side)
        zones.push({ t: ms / 1000, zone: id, side })
      }
    } catch {
      /* skip a record we can't read */
    }
  }

  // Line the stream clock up with the replay clock. Spawn times in the summary are whole seconds
  // (rounded down), so the true offset sits half a second above the middle of the differences.
  const offset = isFinite(low) ? (low + high + 1) / 2 : 0
  const tracks = new Map<number, UnitTrack>()
  for (const [net, path] of units) tracks.set(net, path.finish(offset))
  for (const s of shots) s.t += offset
  for (const z of zones) z.t += offset
  const missiles = flying.map((m) => ({
    net: m.path.net,
    ammo: m.ammo,
    source: m.source,
    target: m.target,
    track: m.path.finish(offset)
  }))
  const sec = (ms: number): number => ms / 1000 + offset
  const supplies: Supply[] = allPiles
    .filter((q) => !q.falling)
    .map((q) => ({ net: q.net, player: q.player, x: q.x, y: q.y, z: q.z, born: sec(q.born), end: q.end == null ? null : sec(q.end), stock: q.stock.map(([t, kg]) => [sec(t), kg] as [number, number]), used: q.used.map(([a2, b2]) => [sec(a2), sec(b2)] as [number, number]), destroyed: q.destroyed }))
  for (const h of health.values()) for (const x of h) x[0] += offset
  return { tracks, shots, missiles, zones, supplies, health, unitSmoke: unitSmoke.map(([ms, id]) => [sec(ms), id] as [number, number]) }
}
