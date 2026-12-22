// Unit icons for the replay map: the game's unit silhouettes packed into one texture.
// Red = the icon, green = a dark outline around it (so icons read on any ground).
export interface IconAtlas {
  canvas: HTMLCanvasElement
  cols: number
  /** Icon file → cell number */
  cell: Map<string, number>
}

export const CELL = 64

export async function buildAtlas(files: string[]): Promise<IconAtlas> {
  const list = [...new Set(files)]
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
