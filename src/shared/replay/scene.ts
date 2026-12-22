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
  shots: Shot[]
  missiles: Missile[]
  zones: ZoneOwner[]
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
        if (!isUnit && !isMissile) continue
        if (flags & 2) r.varint() // prefab id
        const net = signed(r)
        signed(r) // player
        const about = message(r.take(r.varint()))
        const at = p.byteOffset - stream.byteOffset + r.pos
        r.take(12)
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
      } else if (a === 0xd4 && b === 0x00) {
        const net = int(message(p.subarray(4)), 1)
        const path = net == null ? undefined : live.get(net)
        if (path) {
          path.end = ms
          live.delete(path.net)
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
  return { tracks, shots, missiles, zones }
}
