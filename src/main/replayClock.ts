// Reads the replay's clock from a picture of the screen (top left: "01:15 ▮━━━━━ 42:20").
// The green marker shows where the clock is; the digits are then read against small digit shapes.
// Pictures of the screen only: never the game's memory or network.

/** Digit shapes, 12 x 14 cells, row by row (0-2, 4, 5 taken from the game's clock; 3, 6-9 from a close font) */
const DIGITS: Record<string, string> = {
  '0': '001111110000001111111000011110111100111100011100111000011110111000001110111000001110111000001110111000001110111000011110111100011100011111111100001111111000000111110000',
  '1': '000001111000000001111000000111111000000110111000000100011000000000011000000000011000000000011000000000011000000000011000000000011000000000011000000000011000000000011000',
  '2': '000111111000000111111100011110011110011100001110000000001110000000001100000000011100000000111000000001110000000111100000001111000000011111111110011111111110011111111110',
  '3': '000111111000001111111100001110111100000000011100000000011100000001111100000001111000000011111100000000011110000000011110000000011110001111111110001111111100000111110000',
  '4': '000001111000000011111000000011111000000111111000000111111000001110111000011100111000011100111000111100111000111111111110111111111110000000111000000000111000000000111000',
  '5': '001111111100001111111100011110000000011100000000011101110000011111111000011111111100011100011100000000001110000000001110011100011110011111111100001111111000000111110000',
  '6': '000011111000000111111100001111111000001110000000001110000000011111111100011111111100011110011110011100001110011110001110001110011110001111111100000111111100000011110000',
  '7': '011111111100011111111100000000111100000000111000000000111000000001111000000001110000000011110000000011100000000111100000000111100000000111000000001111000000000010000000',
  '8': '000111110000001111111100011110111100011100011100011100011100011111111100001111111000011111111100011100011110111100001110111100011110011111111110011111111100000111110000',
  '9': '000011111000001111111100011111111110011110011110011100001110011100001110011111111110001111111110000111011100000000011100000001111000001111111000001111100000000110000000'
}
const TW = 12
const TH = 14
const SHAPES = Object.entries(DIGITS).map(([d, s]) => [d, Array.from(s, (c) => (c === '1' ? 1 : 0))] as const)

export interface MarkerSpot {
  /** Marker middle, x and y in pixels */
  x: number
  y: number
  /** Track ends in pixels */
  left: number
  right: number
  /** Rough place on the track, 0..1 (a few pixels of error) */
  share: number
}

type Rgb = (x: number, y: number) => [number, number, number]

function rgbOf(bgra: Buffer, w: number): Rgb {
  return (x, y) => {
    const i = (y * w + x) * 4
    return [bgra[i + 2], bgra[i + 1], bgra[i]]
  }
}

/** The green marker on the replay's progress bar (top-left corner), or null if it isn't on screen */
export function findMarker(bgra: Buffer, size: { width: number; height: number }): MarkerSpot | null {
  const { width: w, height: h } = size
  const px = rgbOf(bgra, w)
  const maxX = Math.floor(Math.min(w, h * 0.75))
  const maxY = Math.floor(h * 0.08)
  // The marker is bright green; the played part of the track is a dimmer green
  const marker = (x: number, y: number): boolean => {
    const [r, g, b] = px(x, y)
    return g > 235 && g - r > 120 && g - b > 80
  }
  const green = (x: number, y: number): boolean => {
    const [r, g, b] = px(x, y)
    return g > 140 && g - r > 90 && g - b > 50
  }
  let pts: [number, number][] = []
  for (let y = 0; y < maxY; y++) for (let x = 0; x < maxX; x++) if (marker(x, y)) pts.push([x, y])
  if (pts.length < 4) return null
  // The played part of the track turns as bright as the marker just before it (long played parts):
  // keep only the tallest columns, the marker sticks out above and below the track
  const tall = new Map<number, number>()
  for (const [x] of pts) tall.set(x, (tall.get(x) || 0) + 1)
  const most = Math.max(...tall.values())
  pts = pts.filter(([x]) => (tall.get(x) || 0) >= most * 0.75)
  // Other green things can be on screen: keep the biggest group of green columns (the marker is a short upright bar)
  pts.sort((a, b) => a[0] - b[0])
  const gap = Math.max(2, h * 0.006)
  let best: [number, number][] = []
  let cur: [number, number][] = []
  for (const p of pts) {
    if (cur.length && p[0] - cur[cur.length - 1][0] > gap) cur = []
    cur.push(p)
    if (cur.length > best.length) best = cur.slice()
  }
  const xs = best.map((p) => p[0])
  const ys = best.map((p) => p[1]).sort((a, b) => a - b)
  if (xs.length < 4 || xs[xs.length - 1] - xs[0] > h * 0.01) return null
  const mx = (xs[0] + xs[xs.length - 1]) / 2
  const my = ys[ys.length >> 1]
  // The track is a dark band: darker than the screen a little above and below it
  const k = Math.max(3, Math.round(h * 0.012))
  const lum = (x: number, y: number): number => {
    const [r, g, b] = px(x, Math.max(0, Math.min(h - 1, y)))
    return (r + g + b) / 3
  }
  const band = (x: number): boolean => {
    const mid = lum(x, my)
    return mid < lum(x, my - k) * 0.75 && mid < lum(x, my + k) * 0.75
  }
  const walk = (from: number, step: 1 | -1): number => {
    let x = from
    let end = from
    let gap = 0
    while (x >= 0 && x < w) {
      if (marker(x, my) || green(x, my) || band(x)) {
        end = x
        gap = 0
      } else if (++gap > 3) break
      x += step
    }
    return end
  }
  // Left of the marker only the played part (green) is track; the panel there can look like track too
  let left = xs[0]
  while (left > 0 && (marker(left - 1, my) || green(left - 1, my))) left--
  const right = walk(xs[xs.length - 1], 1)
  if (right - left < h * 0.15) return null
  return { x: mx, y: my, left, right, share: Math.max(0, Math.min(1, (mx - left) / (right - left))) }
}

/** One character on the clock: its best digit guesses (closest first) or a colon */
type Glyph = { colon: true } | { colon: false; guesses: { d: number; miss: number }[] }

function shapeOf(on: (x: number, y: number) => boolean, x0: number, x1: number, y0: number, y1: number): number[] {
  const w = x1 - x0 + 1
  const h = y1 - y0 + 1
  const nw = Math.max(1, Math.round((w * TH) / h))
  const out = new Array<number>(TW * TH).fill(0)
  const shift = Math.floor((nw - TW) / 2)
  for (let i = 0; i < TH; i++) for (let j = 0; j < nw; j++) {
    const col = nw >= TW ? j - shift : j + Math.floor((TW - nw) / 2)
    if (col < 0 || col >= TW) continue
    let s = 0
    for (let u = 0; u < 4; u++) for (let v = 0; v < 4; v++) {
      const y = y0 + Math.floor(((i + (u + 0.5) / 4) * h) / TH)
      const x = x0 + Math.floor(((j + (v + 0.5) / 4) * w) / nw)
      if (on(x, y)) s++
    }
    out[i * TW + col] = s / 16 > 0.5 ? 1 : 0
  }
  return out
}

/** The characters of the clock left of the progress bar */
export function readGlyphs(bgra: Buffer, size: { width: number; height: number }, spot: MarkerSpot): Glyph[] {
  const { width: w, height: h } = size
  const px = rgbOf(bgra, w)
  // Wide enough for "1:02:03"; the clock grows and shrinks as its digits change, so nothing assumes its width
  const x0 = Math.max(0, Math.round(spot.left - h * 0.12))
  const x1 = Math.max(0, Math.round(spot.left - 2))
  const y0 = Math.max(0, Math.round(spot.y - h * 0.016))
  const y1 = Math.min(h - 1, Math.round(spot.y + h * 0.016))
  if (x1 - x0 < 8) return []
  // Bright digits on whatever is behind the clock (dark UI, or a bright sky through it): the cut-off sits halfway
  // between the background (median) and the digits (the brightest few percent)
  const lums: number[] = []
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
    const [r, g, b] = px(x, y)
    lums.push((r + g + b) / 3)
  }
  lums.sort((a, b) => a - b)
  const bg = lums[lums.length >> 1]
  const top = lums[Math.floor(lums.length * 0.97)]
  if (top - bg < 40) return []
  const cut = (bg + top) / 2
  const on = (x: number, y: number): boolean => {
    const [r, g, b] = px(x, y)
    return (r + g + b) / 3 > cut
  }
  // Split into characters by empty columns
  const runs: [number, number][] = []
  let start = -1
  for (let x = x0; x <= x1 + 1; x++) {
    let any = false
    if (x <= x1) for (let y = y0; y <= y1; y++) if (on(x, y)) { any = true; break }
    if (any && start < 0) start = x
    if (!any && start >= 0) {
      runs.push([start, x - 1])
      start = -1
    }
  }
  const boxes = runs.map(([a, b]) => {
    let top = y1
    let bottom = y0
    for (let y = y0; y <= y1; y++) for (let x = a; x <= b; x++) if (on(x, y)) {
      top = Math.min(top, y)
      bottom = Math.max(bottom, y)
    }
    return { a, b, top, bottom }
  })
  const tall = Math.max(0, ...boxes.map((q) => q.bottom - q.top + 1))
  if (tall < 6) return []
  return boxes
    // Ignore specks and parts cut by the box edge
    .filter((q) => q.bottom - q.top + 1 >= tall * 0.5 && (q.a > x0 || x0 === 0))
    .map((q): Glyph => {
      const gh = q.bottom - q.top + 1
      const gw = q.b - q.a + 1
      if (gw < gh * 0.4 && gh < tall * 0.9) return { colon: true }
      const s = shapeOf(on, q.a, q.b, q.top, q.bottom)
      const guesses = SHAPES.map(([d, t]) => {
        let miss = 0
        for (let i = 0; i < t.length; i++) if (t[i] !== s[i]) miss++
        return { d: Number(d), miss: miss / t.length }
      }).sort((p, q2) => p.miss - q2.miss)
      return { colon: false, guesses }
    })
}

/**
 * The clock's seconds. Each digit may be one of its close guesses; the reading closest to "near"
 * (where the marker or the last reading says it should be) wins. null if it can't be read.
 */
export function readClock(glyphs: Glyph[], near: number | null): number | null {
  // Fields like [m, m] [s, s] or [h] [m, m] [s, s]
  const fields: Glyph[][] = [[]]
  for (const g of glyphs) {
    if (g.colon) fields.push([])
    else fields[fields.length - 1].push(g)
  }
  if (fields.length < 2 || fields.length > 3 || fields.some((f) => f.length === 0 || f.length > 2)) return null
  if (fields[fields.length - 1].length !== 2) return null
  const options = (g: Glyph, tens: boolean): { d: number; miss: number }[] => {
    if (g.colon) return []
    const best = g.guesses[0].miss
    if (best > 0.25) return []
    return g.guesses.filter((q) => q.miss <= best + 0.06 && (!tens || q.d <= 5)).slice(0, 3)
  }
  // Every mix of the close guesses; small: at most 3 per digit
  let combos: { t: number; miss: number }[] = [{ t: 0, miss: 0 }]
  fields.forEach((f, fi) => {
    const unit = [1, 60, 3600][fields.length - 1 - fi]
    const last = fi === fields.length - 1
    const middle = fields.length === 3 && fi === 1
    f.forEach((g, gi) => {
      const tens = f.length === 2 && gi === 0 && (last || middle)
      const place = (f.length === 2 && gi === 0 ? 10 : 1) * unit
      const opts = options(g, tens)
      const next: { t: number; miss: number }[] = []
      for (const c of combos) for (const o of opts) next.push({ t: c.t + o.d * place, miss: c.miss + o.miss })
      combos = next
    })
  })
  if (combos.length === 0) return null
  combos.sort((p, q) => (near == null ? p.miss - q.miss : Math.abs(p.t - near) + p.miss * 100 - (Math.abs(q.t - near) + q.miss * 100)))
  return combos[0].t
}
