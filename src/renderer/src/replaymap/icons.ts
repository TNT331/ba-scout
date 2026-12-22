// Unit icons for the replay map: the game's unit silhouettes packed into one texture.
// Red = the icon, green = a dark outline around it (so icons read on any ground).
export interface IconAtlas {
  canvas: HTMLCanvasElement
  cols: number
  /** Icon file → cell number */
  cell: Map<string, number>
}

export const CELL = 64

// Map symbols for the 2D map (simplified, by role): drawn in a 44 x 44 box around 0,0, nose up. Shape families: diamonds
// tanks, rounded boxes armour, triangles anti-tank missiles, chevrons air defence, squares artillery; one bar = the
// "medium" of a family, two bars = the "heavy"; two dots underneath = on wheels
type Op = ['fill' | 'dark', string] | ['ring', string, number]
const DIAMOND = (r: number, dy = 0): string => `M0 ${-r + dy} L${r} ${dy} L0 ${r + dy} L${-r} ${dy}Z`
const BOX = (w: number, h: number, dy = 0, rr = 6): string => `M${-w / 2 + rr} ${-h / 2 + dy} H${w / 2 - rr} Q${w / 2} ${-h / 2 + dy} ${w / 2} ${-h / 2 + dy + rr} V${h / 2 + dy - rr} Q${w / 2} ${h / 2 + dy} ${w / 2 - rr} ${h / 2 + dy} H${-w / 2 + rr} Q${-w / 2} ${h / 2 + dy} ${-w / 2} ${h / 2 + dy - rr} V${-h / 2 + dy + rr} Q${-w / 2} ${-h / 2 + dy} ${-w / 2 + rr} ${-h / 2 + dy}Z`
const BAR = (y: number, w = 16): string => `M${-w / 2} ${y - 1.2} H${w / 2} V${y + 1.2} H${-w / 2}Z`
const DOT = (x: number, y: number, r: number): string => `M${x - r} ${y} A${r} ${r} 0 1 0 ${x + r} ${y} A${r} ${r} 0 1 0 ${x - r} ${y}Z`
const WHEELS: Op[] = [['fill', DOT(-6, 12, 2.8)], ['fill', DOT(6, 12, 2.8)]]
const TRI = (dy = 0): string => `M0 ${-13 + dy} L12 ${9 + dy} L-12 ${9 + dy}Z`
const CHEV = (dy = 0): string => `M-12 ${8 + dy} L0 ${-6 + dy} L12 ${8 + dy} L6 ${8 + dy} L0 ${1 + dy} L-6 ${8 + dy}Z`
const MORTAR: Op[] = [['fill', DOT(0, 2, 10)], ['dark', 'M-2 -6 H2 V4 H-2Z'], ['ring', 'M-8 -12 Q0 -21 8 -12', 2.5]]
export const SYMBOLS: Record<string, Op[]> = {
  lightTank: [['fill', DIAMOND(12)]],
  mbt: [['fill', DIAMOND(14)], ['dark', BAR(0)]],
  car: [['fill', BOX(24, 16)]],
  apc: [['fill', BOX(24, 18)], ['dark', BAR(0)]],
  apcW: [['fill', BOX(24, 16, -3)], ['dark', BAR(-3)], ...WHEELS],
  ifv: [['fill', BOX(24, 20)], ['dark', BAR(-3)], ['dark', BAR(3)]],
  ifvW: [['fill', BOX(24, 18, -3)], ['dark', BAR(-6)], ['dark', BAR(0)], ...WHEELS],
  recon: [['ring', DOT(0, 0, 10), 4], ['fill', DOT(0, 0, 3)]],
  atgmCar: [['fill', TRI()]],
  atgm: [['fill', TRI()], ['dark', BAR(3, 12)]],
  atgmW: [['fill', TRI(-3)], ['dark', BAR(0, 12)], ...WHEELS],
  aaLight: [['fill', CHEV()]],
  aa: [['fill', CHEV(2)], ['dark', BAR(-9, 10)]],
  aaW: [['fill', CHEV(-1)], ...WHEELS],
  sam: [['fill', CHEV(6)], ['fill', CHEV(-7)]],
  arty: [['fill', BOX(22, 22, 0, 2)], ['dark', DOT(0, 0, 3.5)]],
  artyW: [['fill', BOX(22, 18, -3, 2)], ['dark', DOT(0, -3, 3.2)], ...WHEELS],
  mlrs: [['fill', BOX(22, 22, 0, 2)], ...[-5, 0, 5].flatMap((x): Op[] => [['dark', DOT(x, -4, 2)], ['dark', DOT(x, 3, 2)]])],
  ballistic: [['fill', 'M0 -15 L7 -8 L7 12 L-7 12 L-7 -8Z'], ['dark', BAR(4, 14)]],
  truck: [['fill', BOX(22, 16, 0, 1.5)], ['dark', 'M-11 -0.8 H11 V0.8 H-11Z M-0.8 -8 H0.8 V8 H-0.8Z']],
  mortar: MORTAR,
  mortarHeavy: [...MORTAR, ['dark', BAR(6, 12)]],
  inf: [['fill', DOT(0, -6, 4.5)], ['fill', DOT(-7, 6, 4.5)], ['fill', DOT(7, 6, 4.5)]],
  attackHeli: [['fill', 'M-3.5 1 A3.5 11 0 1 0 3.5 1 A3.5 11 0 1 0 -3.5 1Z M-1 9 H1 V19 H-1Z M-8 0 H8 V3 H-8Z'], ['ring', DOT(0, -2, 13), 1.5]],
  heli: [['fill', BOX(8, 27, 0.5, 3.5)], ['ring', DOT(0, -8, 10), 1.5], ['ring', DOT(0, 9, 10), 1.5]],
  fighter: [['fill', 'M0 -17 L3 -6 L14 6 L14 9 L3 6 L4 14 L-4 14 L-3 6 L-14 9 L-14 6 L-3 -6Z']],
  bomber: [['fill', 'M0 -13 L3 -4 L20 8 L20 11 L3 5 L5 13 L-5 13 L-3 5 L-20 11 L-20 8 L-3 -4Z']],
  cas: [['fill', 'M-2 -15 H2 V14 H-2Z M-16 -4 H16 V1 H-16Z M-7 10 H7 V13 H-7Z'], ['fill', DOT(-4.5, 6, 2.5)], ['fill', DOT(4.5, 6, 2.5)]],
  drone: [['fill', 'M-1.5 -10 H1.5 V9 H-1.5Z M-17 -3 H17 V-0.5 H-17Z'], ['ring', 'M0 8 L-5 13 M0 8 L5 13', 2]]
}

/** Draws one map symbol into a cell: red = the symbol, green = its dark outline and inner marks */
function drawSymbol(g: CanvasRenderingContext2D, ops: Op[], cx: number, cy: number): void {
  const k = CELL / 46
  g.save()
  g.translate(cx + CELL / 2, cy + CELL / 2)
  g.scale(k, k)
  g.lineJoin = 'round'
  g.lineCap = 'round'
  // Outline first (green), then the symbol (red) on top, added so it reads yellow = coloured inside
  for (const [kind, d, w] of ops) {
    const p = new Path2D(d)
    g.strokeStyle = '#00ff00'
    if (kind === 'ring') { g.lineWidth = (w ?? 2) + 3; g.stroke(p) } else { g.lineWidth = 3; g.stroke(p); g.fillStyle = '#00ff00'; g.fill(p) }
  }
  g.globalCompositeOperation = 'lighter'
  for (const [kind, d, w] of ops) {
    const p = new Path2D(d)
    g.fillStyle = g.strokeStyle = '#ff0000'
    if (kind === 'fill') g.fill(p)
    else if (kind === 'ring') { g.lineWidth = w ?? 2; g.stroke(p) }
  }
  // Dark marks: back to outline only (green)
  g.globalCompositeOperation = 'source-over'
  for (const [kind, d] of ops) if (kind === 'dark') { g.fillStyle = '#00ff00'; g.fill(new Path2D(d)) }
  g.restore()
}

export async function buildAtlas(files: string[]): Promise<IconAtlas> {
  const syms = Object.keys(SYMBOLS).map((k) => 'sym:' + k)
  const list = [...new Set(files), ...syms]
  const cols = Math.max(1, Math.ceil(Math.sqrt(list.length)))
  const rows = Math.max(1, Math.ceil(list.length / cols))
  const canvas = document.createElement('canvas')
  canvas.width = cols * CELL
  canvas.height = rows * CELL
  const g = canvas.getContext('2d')!
  const cell = new Map<string, number>()
  const tmp = document.createElement('canvas')
  tmp.width = tmp.height = CELL
  const tg = tmp.getContext('2d')!
  await Promise.all(
    list.map(async (f, i) => {
      if (f.startsWith('sym:')) {
        drawSymbol(g, SYMBOLS[f.slice(4)], (i % cols) * CELL, Math.floor(i / cols) * CELL)
        cell.set(f, i)
        return
      }
      try {
        const img = new Image()
        img.src = `unit-icons/${f}.png`
        await img.decode()
        const pad = 6
        const k = Math.min((CELL - pad * 2) / img.width, (CELL - pad * 2) / img.height)
        const w = img.width * k, h = img.height * k
        const ox = (CELL - w) / 2, oy = (CELL - h) / 2
        const cx = (i % cols) * CELL, cy = Math.floor(i / cols) * CELL
        // Outline: the icon drawn around itself, put in the green channel
        tg.clearRect(0, 0, CELL, CELL)
        for (let a = 0; a < 12; a++) tg.drawImage(img, ox + Math.cos((a / 12) * Math.PI * 2) * 2.5, oy + Math.sin((a / 12) * Math.PI * 2) * 2.5, w, h)
        tg.globalCompositeOperation = 'source-in'
        tg.fillStyle = '#00ff00'
        tg.fillRect(0, 0, CELL, CELL)
        tg.globalCompositeOperation = 'source-over'
        g.drawImage(tmp, cx, cy)
        // The icon itself in red, on top (additive so outline + icon = yellow inside)
        tg.clearRect(0, 0, CELL, CELL)
        tg.drawImage(img, ox, oy, w, h)
        tg.globalCompositeOperation = 'source-in'
        tg.fillStyle = '#ff0000'
        tg.fillRect(0, 0, CELL, CELL)
        tg.globalCompositeOperation = 'source-over'
        g.globalCompositeOperation = 'lighter'
        g.drawImage(tmp, cx, cy)
        g.globalCompositeOperation = 'source-over'
        cell.set(f, i)
      } catch {
        /* missing icon: the unit keeps its dot */
      }
    })
  )
  return { canvas, cols, cell }
}
