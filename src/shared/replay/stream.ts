// The scoreboard inside a replay's recording (stream/session.bin): the zone bars every second,
// the score at each phase end and every zone capture. Everything else in the recording is skipped.
// Wire format: protobuf-style fields; each outer field 1 is { 2: ms, 3: payload }, and game-state
// payloads start 0x00 0x51 with a 2-byte length, then { 1: type, 2: body }.

export class Reader {
  pos = 0
  constructor(readonly b: Uint8Array) {}
  varint(): number {
    let v = 0
    for (let shift = 0; shift < 70; shift += 7) {
      const x = this.b[this.pos++]
      if (x === undefined) throw new Error('recording cut short')
      if (shift < 49) v += (x & 127) * 2 ** shift
      if (x < 128) return v
    }
    throw new Error('bad number in the recording')
  }
  take(n: number): Uint8Array {
    if (n < 0 || this.pos + n > this.b.length) throw new Error('recording cut short')
    const out = this.b.subarray(this.pos, this.pos + n)
    this.pos += n
    return out
  }
  /** Every field: [number, value]. Varints are numbers, the rest bytes */
  fields(): [number, number | Uint8Array][] {
    const out: [number, number | Uint8Array][] = []
    while (this.pos < this.b.length) {
      const tag = this.varint()
      const n = Math.floor(tag / 8)
      const wire = tag % 8
      if (wire === 0) out.push([n, this.varint()])
      else if (wire === 2) out.push([n, this.take(this.varint())])
      else if (wire === 1) out.push([n, this.take(8)])
      else if (wire === 5) out.push([n, this.take(4)])
      else throw new Error('unknown field type in the recording')
    }
    return out
  }
}

const fields = (b: Uint8Array): Map<number, number | Uint8Array> => new Map(new Reader(b).fields())
const i32 = (b: Uint8Array, at: number): number => new DataView(b.buffer, b.byteOffset, b.byteLength).getInt32(at, true)

export interface Scoreboard {
  /** Zone bars, one sample per second: [seconds on the replay clock, Alpha, Bravo]. 200 = one step, 600 = all three */
  zones: [number, number, number][]
  /** Total score after each phase end: [seconds, Alpha, Bravo] */
  phaseScores: [number, number, number][]
  /** Zone owner changes: seconds, zone id and the raw owner value (its meaning isn't confirmed yet) */
  captures: { t: number; zone: number; side: number | null }[]
}

export const ZONE_STEP = 200

export function readScoreboard(stream: Uint8Array): Scoreboard {
  const out: Scoreboard = { zones: [], phaseScores: [], captures: [] }
  const top = new Reader(stream)
  while (top.pos < stream.length) {
    let tag: number
    try {
      tag = top.varint()
    } catch {
      break
    }
    const n = Math.floor(tag / 8)
    const wire = tag % 8
    if (wire !== 2) {
      // Not a message: skip its value and go on
      if (wire === 0) top.varint()
      else if (wire === 1) top.take(8)
      else if (wire === 5) top.take(4)
      else break
      continue
    }
    const msg = top.take(top.varint())
    if (n !== 1) continue
    // Cheap check before decoding: only game-state messages are needed
    const env = fields(msg)
    const payload = env.get(3)
    if (!(payload instanceof Uint8Array) || payload.length < 4 || payload[0] !== 0x00 || payload[1] !== 0x51) continue
    const t = (Number(env.get(2)) || 0) / 1000
    let body: Map<number, number | Uint8Array>
    try {
      body = fields(payload.subarray(4))
    } catch {
      continue
    }
    const type = body.get(1)
    const data = body.get(2)
    if (!(data instanceof Uint8Array)) continue
    if (type === 12 && data.length >= 8) out.zones.push([t, i32(data, 0), i32(data, 4)])
    else if (type === 13 && data.length >= 8) out.phaseScores.push([t, i32(data, 0), i32(data, 4)])
    else if (type === 3) {
      try {
        const upd = fields(data)
        const z = upd.get(1)
        if (!(z instanceof Uint8Array)) continue
        const zone = fields(z)
        const id = zone.get(1)
        const side = zone.get(2)
        if (typeof id === 'number') out.captures.push({ t, zone: id, side: typeof side === 'number' ? side : null })
      } catch {
        /* skip a capture we can't read */
      }
    }
  }
  return out
}
