// Reads the replay's clock from a picture of the screen (top left: "01:15 ▮━━━━━ 42:20").
// The green marker shows where the clock is; the digits are then read against small digit shapes.
// Pictures of the screen only: never the game's memory or network.

/** Digit shapes, 12 x 14 cells, row by row (all taken from the game's clock) */
const DIGITS: Record<string, string> = {
  '0': '001111110000001111111000011110111100111100011100111000011110111000001110111000001110111000001110111000001110111000011110111100011100011111111100001111111000000111110000',
  '1': '000001111000000001111000000111111000000110111000000100011000000000011000000000011000000000011000000000011000000000011000000000011000000000011000000000011000000000011000',
  '2': '000111111000000111111100011110011110011100001110000000001110000000001100000000011100000000111000000001110000000111100000001111000000011111111110011111111110011111111110',
  '3': '000111110000001111111100011110011100111100011110000000011110000011111100000011111000000011111100000000011110000000011110111100011110011111111110011111111100000111111000',
  // The game draws 3 two ways (anti-aliasing at a different spot on the screen)
  '3b': '001111111000001111111000011110111100111100011100000000011100000011111000000011110000000011111000000000111100000000011110111100011110011111111100011111111000000111110000',
  '4': '000001111000000011111000000011111000000111111000000111111000001110111000011100111000011100111000111100111000111111111110111111111110000000111000000000111000000000111000',
  '5': '001111111100001111111100011110000000011100000000011101110000011111111000011111111100011100011100000000001110000000001110011100011110011111111100001111111000000111110000',
  '6': '000011110000001111111100011110011110011100001110111100000000111101111100111111111100111100011110111100001110011100001110011100001110011111111110001111111100000011110000',
  '7': '011111111110011111111110000000011110000000011100000000011100000000111000000000111000000001110000000001110000000011100000000111100000000111000000001111000000001110000000',
  '8': '000111111000001111111000011110111100011100011100011100011100001111111000000111110000001111111000011100011100111000001110111100001110011111111100001111111000000111110000',
  '8b': '000111110000001111111100011100011100011100011110011100011110001111111100000111111000001111111100011100011110111100001110111100001110011111111110001111111100000111110000',
  '9': '000111110000001111111000011100011100111100001110111100001110111100011110011100011110011111111110001111101110000000001110011100011110011111111100001111111000000111110000'
}
const TW = 12
const TH = 14
const SHAPES = Object.entries(DIGITS).map(([d, s]) => [d[0], Array.from(s, (c) => (c === '1' ? 1 : 0))] as const)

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
      })
        .sort((p, q2) => p.miss - q2.miss)
        // One guess per digit (some digits have two shapes)
        .filter((g2, i, all) => all.findIndex((o) => o.d === g2.d) === i)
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

const GW = 40
const GH = 10
/** Darkness of a box of the screen, as a GW x GH grid (each cell the average of 4 x 4 samples) */
export function textGrid(dark: (x: number, y: number) => number, x0: number, x1: number, y0: number, y1: number): number[] {
  const w = x1 - x0 + 1
  const h = y1 - y0 + 1
  const out: number[] = []
  for (let i = 0; i < GH; i++) for (let j = 0; j < GW; j++) {
    let s = 0
    for (let u = 0; u < 4; u++) for (let v = 0; v < 4; v++) {
      const y = y0 + Math.min(h - 1, Math.floor(((i + (u + 0.5) / 4) * h) / GH))
      const x = x0 + Math.min(w - 1, Math.floor(((j + (v + 0.5) / 4) * w) / GW))
      s += dark(x, y)
    }
    out.push(s / 16)
  }
  return out
}

/** The speed badges' text as grids (from the game at 1440p), and how long each text is against its height */
const BADGES: { speed: 0.25 | 0.5 | 1 | 2 | 4; span: number; grid: string }[] = [
  { speed: 0.25, span: 4.0, grid: '0000000003999973100000026999951015899998000000002982247630000016742249301663222252113421395102674100001342013940176212116523642149300148710000011001393017645762484663114930014871000000001366201654467627675101493001487100000001366200123212491677410149300159610000001466310011110139384762013851126740011002477311102442114966246410169335762005501478633330178434698312563002599862000660168888885002479863' },
  { speed: 0.5, span: 3.11, grid: '0000000000013689997621000000002599999975000000000013695313695310000000267322222254301254212586310147851000000026732121104662348420368410003596200000003672457532367356731036841000249620000000356344676513678731003684100025962000000022321115780258973100268510003696200000001111000369257477521015873212588410112100344211147846723594101259542479420034631036853338769730137631012489997411003594101247999632' },
  { speed: 1, span: 1.22, grid: '0000000000000000000000000111144459999999000000000000000000000000024447776333899955543331000111355543330002444333333379995556888311144468884332000111100013337999333599943337777666211100000000001333799911137777777999633310000000000000133379991112555788899962221000000000000013337999333499954448886555211000000000001333799955569993222444799942210000000000133379998887444100022259996444111000000013337888' },
  { speed: 2, span: 1.56, grid: '0000000000000000000011255699999999999533000000000000000000003349984421122257789955433200111355433111333444331000114558995568861123368843310011111111000111566777335997335777773110000000000001123378854411277777899633100000000000112445666662111125568889962210000000011133566666322000334998446886552110001124458876642211111144699722344799422100334999996444333333338874430012259965521133488888888888888888' },
  { speed: 4, span: 1.67, grid: '0000000000000000000000000014489999844100000000000000000000000000224996559984410055422000223553220000011144577433998441008874421166655211000002338874422299844100666774338874410000011566775222229984410022499766776220000013389933311222998442112238888866511000001558994443344499855322556885338873310000166777777777779998854499855211776552110013333333333333998443339972210033488433000000000000022288744100' }
]

/** What the replay's speed button says: its speed badge (x0.25 to x4) and whether it plays (the ‖ icon) */
export interface SpeedRead {
  speed: 0.25 | 0.5 | 1 | 2 | 4
  playing: boolean
}

/**
 * Reads the yellow speed badge on the replay's play button, below the time bar (screen picture only).
 * Behind the badge the button shows ‖ while it plays and ▶ while paused (the user confirmed which is which).
 */
export function readSpeed(bgra: Buffer, size: { width: number; height: number }, spot: MarkerSpot): SpeedRead | null {
  const { height: h } = size
  return readBadge(bgra, size, {
    x0: Math.max(0, Math.round(spot.left)),
    x1: Math.min(size.width - 1, Math.round(spot.left + h * 0.4)),
    y0: Math.min(h - 1, Math.round(spot.y + h * 0.015)),
    y1: Math.min(h - 1, Math.round(spot.y + h * 0.08))
  })
}

export function readBadge(bgra: Buffer, size: { width: number; height: number }, r: { x0: number; x1: number; y0: number; y1: number }): SpeedRead | null {
  const { width: w } = size
  const px = rgbOf(bgra, w)
  const yellow = (x: number, y: number): boolean => {
    const [R, G, B] = px(x, y)
    return R > 200 && G > 170 && B < 90
  }
  // The badge: the box around the yellow pixels (it's the only yellow there)
  let bx0 = Infinity
  let bx1 = -1
  let by0 = Infinity
  let by1 = -1
  let n = 0
  for (let y = r.y0; y <= r.y1; y++) for (let x = r.x0; x <= r.x1; x++) if (yellow(x, y)) {
    n++
    bx0 = Math.min(bx0, x)
    bx1 = Math.max(bx1, x)
    by0 = Math.min(by0, y)
    by1 = Math.max(by1, y)
  }
  const bw = bx1 - bx0 + 1
  const bh = by1 - by0 + 1
  // 42 x 16 at 1440p: about 2.6 times as wide as tall, mostly yellow
  if (n < 40 || bh < 6 || bw / bh < 2 || bw / bh > 3.4 || n < bw * bh * 0.45) return null
  // Dark text on the badge: the cut-off sits halfway between the badge's yellow and its darkest pixels
  const lum = (x: number, y: number): number => {
    const [R, G, B] = px(x, y)
    return (R + G + B) / 3
  }
  const ls: number[] = []
  for (let y = by0; y <= by1; y++) for (let x = bx0; x <= bx1; x++) ls.push(lum(x, y))
  ls.sort((p, q) => p - q)
  const cut = (ls[Math.floor(ls.length * 0.02)] + ls[ls.length >> 1]) / 2
  const dark = (x: number, y: number): boolean => lum(x, y) < cut
  const cols: boolean[] = []
  let top = by1
  let bottom = by0
  for (let x = bx0; x <= bx1; x++) {
    let any = false
    for (let y = by0; y <= by1; y++) if (dark(x, y)) {
      any = true
      top = Math.min(top, y)
      bottom = Math.max(bottom, y)
    }
    cols.push(any)
  }
  const first = cols.indexOf(true)
  const last = cols.lastIndexOf(true)
  if (first < 0 || bottom - top < 3) return null
  // The text, squeezed into a 40 x 10 grid of darkness (0..1), against the five badges' own grids
  const hi = ls[ls.length >> 1]
  const lo = ls[Math.floor(ls.length * 0.02)]
  const grid = textGrid((x, y) => Math.max(0, Math.min(1, (hi - lum(x, y)) / Math.max(1, hi - lo))), bx0 + first, bx0 + last, top, bottom)
  const span = (last - first + 1) / (bottom - top + 1)
  let best: { speed: SpeedRead['speed']; d: number } | null = null
  for (const t of BADGES) {
    let d = 0
    for (let i = 0; i < grid.length; i++) d += (grid[i] - Number(t.grid[i]) / 9) ** 2
    d = d / grid.length + 0.05 * (span - t.span) ** 2
    if (!best || d < best.d) best = { speed: t.speed, d }
  }
  if (!best || best.d > 0.2) return null
  const speed = best.speed
  // The icon behind the badge sticks out above it: two bars (playing) or one triangle (paused)
  const grey = (x: number, y: number): boolean => {
    const [R, G, B] = px(x, y)
    return Math.min(R, G, B) > 120 && Math.max(R, G, B) - Math.min(R, G, B) < 40
  }
  // Several rows above and below the badge vote (one row can be cut by a highlight or the map behind)
  const off = Math.max(2, Math.round(bh * 0.15))
  let two = 0
  let one = 0
  for (const y of [by0 - off, by0 - off - 1, by1 + off, by1 + off + 1]) {
    if (y < 0 || y >= size.height) continue
    let runs = 0
    let inRun = false
    for (let x = bx0; x <= bx1; x++) {
      const g = grey(x, y)
      if (g && !inRun) runs++
      inRun = g
    }
    if (runs >= 2) two++
    else if (runs === 1) one++
  }
  if (two === 0 && one === 0) return null
  return { speed, playing: two > one }
}
