// Unit icons for the replay map: the game's unit silhouettes packed into one texture.
// Red = the icon, green = a dark outline around it (so icons read on any ground).
export interface IconAtlas {
  canvas: HTMLCanvasElement
  cols: number
  /** Icon file → cell number */
  cell: Map<string, number>
}

export const CELL = 64

// Map symbols for the 2D map (simplified, by role), drawn in a 46 x 46 box around 0,0. Aircraft, helicopters, infantry
// and mortars are small pictures, nose up; ground vehicles are War Thunder-style class marks (see below)
type Op = ['fill' | 'dark', string] | ['ring', string, number]
const BOX = (w: number, h: number, dy = 0, rr = 6): string => `M${-w / 2 + rr} ${-h / 2 + dy} H${w / 2 - rr} Q${w / 2} ${-h / 2 + dy} ${w / 2} ${-h / 2 + dy + rr} V${h / 2 + dy - rr} Q${w / 2} ${h / 2 + dy} ${w / 2 - rr} ${h / 2 + dy} H${-w / 2 + rr} Q${-w / 2} ${h / 2 + dy} ${-w / 2} ${h / 2 + dy - rr} V${-h / 2 + dy + rr} Q${-w / 2} ${-h / 2 + dy} ${-w / 2 + rr} ${-h / 2 + dy}Z`
const DOT = (x: number, y: number, r: number): string => `M${x - r} ${y} A${r} ${r} 0 1 0 ${x + r} ${y} A${r} ${r} 0 1 0 ${x - r} ${y}Z`
const MORTAR: Op[] = [['fill', DOT(0, 2, 10)], ['dark', 'M-2 -6 H2 V4 H-2Z'], ['ring', 'M-8 -12 Q0 -21 8 -12', 2.5]]
// Ground units, War Thunder's way: the same flat hull bar, plus at most one simple mark on top for the class
const BAR_OPS = (extra: string = ''): Op[] => [['fill', BOX(24, 5, 0, 2.5) + extra]]
const PRONGS = (xs: number[], h: number): string => xs.map((x) => `M${x - 1.5} -1 V${-h} H${x + 1.5} V-1Z`).join(' ')
/** Each symbol: its drawing, how much bigger to draw it (ground marks are small shapes), and a shift to centre it */
export const SYMBOLS: Record<string, { ops: Op[]; k?: number; dy?: number }> = {
  lightTank: { ops: BAR_OPS(), k: 1.45 },
  mbt: { ops: [['fill', 'M-12 2.5 H12 A2.5 2.5 0 0 0 12 -2.5 H5 Q5 -8 0 -8 Q-5 -8 -5 -2.5 H-12 A2.5 2.5 0 0 0 -12 2.5Z']], k: 1.45, dy: 3 },
  ifv: { ops: [['fill', 'M-12 2.5 H12 A2.5 2.5 0 0 0 12 -2.5 H3.5 V-8 H-3.5 V-2.5 H-12 A2.5 2.5 0 0 0 -12 2.5Z']], k: 1.45, dy: 3 },
  apc: { ops: [['fill', BOX(24, 10, 0, 3)]], k: 1.45 },
  car: { ops: [['fill', BOX(16, 5, 0, 2.5)]], k: 1.45 },
  recon: { ops: [['fill', BOX(16, 5, 2, 2.5)], ['fill', DOT(0, -5, 2.6)]], k: 1.45, dy: 1 },
  atgm: { ops: [['fill', 'M-12 3 H12 V-2 L-12 -9Z']], k: 1.45, dy: 3 },
  aa: { ops: [['fill', BOX(24, 5, 0.5, 2.5) + ' ' + PRONGS([-4, 4], 10)]], k: 1.45, dy: 4 },
  sam: { ops: [['fill', BOX(24, 5, 0.5, 2.5) + ' ' + PRONGS([-8, 0, 8], 11)]], k: 1.45, dy: 4 },
  arty: { ops: [['fill', BOX(24, 5, 0.5, 2.5) + ' M-4.5 -1 L5.5 -13.5 L8 -12 L-1 -1Z']], k: 1.45, dy: 5 },
  mlrs: { ops: [['fill', BOX(24, 5, 0.5, 2.5) + ' M-3 -1 L-7 -11 L2 -11 L6 -1Z']], k: 1.45, dy: 4 },
  ballistic: { ops: [['fill', BOX(24, 5, 0.5, 2.5) + ' ' + PRONGS([0], 14)]], k: 1.45, dy: 5 },
  truck: { ops: [['ring', BOX(24, 9, 0, 2.5), 2.4]], k: 1.45 },
  mortar: { ops: MORTAR },
  mortarHeavy: { ops: MORTAR },
  inf: { ops: [['fill', DOT(0, -6, 4.5)], ['fill', DOT(-7, 6, 4.5)], ['fill', DOT(7, 6, 4.5)]] },
  attackHeli: { ops: [['fill', 'M-3.5 1 A3.5 11 0 1 0 3.5 1 A3.5 11 0 1 0 -3.5 1Z M-1 9 H1 V19 H-1Z M-8 0 H8 V3 H-8Z'], ['ring', DOT(0, -2, 13), 1.5]] },
  heli: { ops: [['fill', BOX(8, 27, 0.5, 3.5)], ['ring', DOT(0, -8, 10), 1.5], ['ring', DOT(0, 9, 10), 1.5]] },
  fighter: { ops: [['fill', 'M0 -17 L3 -6 L14 6 L14 9 L3 6 L4 14 L-4 14 L-3 6 L-14 9 L-14 6 L-3 -6Z']] },
  bomber: { ops: [['fill', 'M0 -13 L3 -4 L20 8 L20 11 L3 5 L5 13 L-5 13 L-3 5 L-20 11 L-20 8 L-3 -4Z']] },
  cas: { ops: [['fill', 'M-2 -15 H2 V14 H-2Z M-16 -4 H16 V1 H-16Z M-7 10 H7 V13 H-7Z'], ['fill', DOT(-4.5, 6, 2.5)], ['fill', DOT(4.5, 6, 2.5)]] },
  drone: { ops: [['fill', 'M-1.5 -10 H1.5 V9 H-1.5Z M-17 -3 H17 V-0.5 H-17Z'], ['ring', 'M0 8 L-5 13 M0 8 L5 13', 2]] }
}

/** Draws one map symbol into a cell: red = the symbol, green = its dark outline and inner marks */
function drawSymbol(g: CanvasRenderingContext2D, sym: { ops: Op[]; k?: number; dy?: number }, cx: number, cy: number): void {
  const ops = sym.ops
  const k = (CELL / 46) * (sym.k ?? 1)
  g.save()
  g.translate(cx + CELL / 2, cy + CELL / 2)
  g.scale(k, k)
  g.translate(0, sym.dy ?? 0)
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
