// Broken Arrow's Label colors export code: base64 of 33 bytes = 11 colours × RGB, in the order of the game's settings screen
import type { PlayerColors } from './ipc'

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'

function fromB64(s: string): number[] | null {
  const clean = s.trim().replace(/[\s"']/g, '').replace(/-/g, '+').replace(/_/g, '/').replace(/=+$/, '')
  if (!clean || /[^A-Za-z0-9+/]/.test(clean)) return null
  const out: number[] = []
  let buf = 0
  let bits = 0
  for (const ch of clean) {
    buf = (buf << 6) | B64.indexOf(ch)
    bits += 6
    if (bits >= 8) {
      bits -= 8
      out.push((buf >> bits) & 0xff)
    }
  }
  return out
}

function toB64(bytes: number[]): string {
  let s = ''
  for (let i = 0; i < bytes.length; i += 3) {
    const [a, b = 0, c = 0] = bytes.slice(i, i + 3)
    const n = (a << 16) | (b << 8) | c
    s += B64[(n >> 18) & 63] + B64[(n >> 12) & 63] + (i + 1 < bytes.length ? B64[(n >> 6) & 63] : '=') + (i + 2 < bytes.length ? B64[n & 63] : '=')
  }
  return s
}

const hex = (b: number[]): string => '#' + b.map((x) => x.toString(16).padStart(2, '0')).join('')

/** The game's colour code → colours, or null if it isn't one */
export function decodeColorCode(code: string): PlayerColors | null {
  const b = fromB64(code)
  if (!b || b.length < 33) return null
  const c = Array.from({ length: 11 }, (_, i) => hex(b.slice(i * 3, i * 3 + 3)))
  return { player: c[0], transferred: c[1], allies: c.slice(2, 6), enemies: c.slice(6, 11) }
}

/** Colours → a code the game can import */
export function encodeColorCode(p: PlayerColors): string {
  const list = [p.player, p.transferred, ...p.allies.slice(0, 4), ...p.enemies.slice(0, 5)]
  const bytes: number[] = []
  for (const h of list) for (const i of [1, 3, 5]) bytes.push(parseInt((h || '#000000').slice(i, i + 2), 16) || 0)
  return toB64(bytes)
}
