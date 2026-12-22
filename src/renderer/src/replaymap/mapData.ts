// Map assets made by tools/maps from the game's own files: ground height, buildings, forest cover, our map colours and zones.
// Coordinates are the game's: x across, z down the map image (image row 0 = z 0), y up.

export interface MapZone {
  uid: number
  name: string
  /** 0 = rectangle, 1 = other shape in the game's files (drawn as a rectangle for now) */
  type: number
  x: number
  z: number
  sx: number
  sz: number
  yaw: number
}

export interface MapMeta {
  scene: string
  size: [number, number]
  grid: [number, number]
  tex: [number, number]
  hmin: number
  flat?: boolean
  zones: MapZone[]
  /** Where each side's units come in: team 0 Alpha / 1 Bravo; kind ground, heli or air; yaw = facing */
  spawns?: { team: 0 | 1; kind: 'ground' | 'heli' | 'air'; x: number; z: number; yaw: number }[]
}

export interface MapData {
  slug: string
  meta: MapMeta
  color: ImageBitmap
  /** Ground types as distance fields (R roads, G forest, B water, A paved; 128 = edge, 24 per 3 m) and hill shading */
  mask: ImageBitmap | null
  shade: ImageBitmap | null
  /** Ground height in metres, grid[0] x grid[1] */
  ground: Float32Array
  /** Building height above ground in metres, tex[0] x tex[1] (3 m pixels) */
  bld: Uint8Array
  /** Buildings as rotated boxes, 6 numbers each: centre x, z, width, depth, yaw, height (null: not in the assets) */
  boxes: Float32Array | null
  /** Forest cover 0-255, tex / 2 (6 m pixels) */
  forest: Uint8Array
  forestW: number
  forestH: number
  heightAt(x: number, z: number): number
  /** True where the point is in a forest */
  inForest(x: number, z: number): boolean
}

interface IndexEntry {
  scene: string
  slug: string
}

let index: Promise<IndexEntry[]> | null = null

/** Bytes of a map file (path under maps/): from the app when it runs from files, else over http (dev) */
async function mapFile(path: string): Promise<Uint8Array | null> {
  const ba = (window as unknown as { BA?: { replayMapFile?: (p: string) => Promise<Uint8Array | null> } }).BA
  if (ba?.replayMapFile && location.protocol === 'file:') return ba.replayMapFile(path)
  try {
    const r = await fetch('maps/' + path)
    return r.ok ? new Uint8Array(await r.arrayBuffer()) : null
  } catch {
    return null
  }
}
async function mapJson<T>(path: string): Promise<T> {
  const b = await mapFile(path)
  if (!b) throw new Error('Missing map file ' + path)
  return JSON.parse(new TextDecoder().decode(b)) as T
}

/** The map folder for a replay's scene name (null when we have no map for it) */
export async function mapSlug(scene: string): Promise<string | null> {
  index ||= mapJson<IndexEntry[]>('index.json').catch(() => [])
  const list = await index
  const norm = (s: string): string => s.toLowerCase().replace(/[^a-z]/g, '')
  return list.find((e) => norm(e.scene) === norm(scene))?.slug ?? null
}

async function bitmap(path: string): Promise<ImageBitmap> {
  const b = await mapFile(path)
  if (!b) throw new Error('Missing map file ' + path)
  const blob = new Blob([b.slice().buffer as ArrayBuffer], { type: path.endsWith('.webp') ? 'image/webp' : 'image/png' })
  return createImageBitmap(blob, { colorSpaceConversion: 'none', premultiplyAlpha: 'none' })
}

function pixels(img: ImageBitmap): Uint8ClampedArray {
  const c = new OffscreenCanvas(img.width, img.height)
  const g = c.getContext('2d', { willReadFrequently: true })!
  g.drawImage(img, 0, 0)
  return g.getImageData(0, 0, img.width, img.height).data
}

/** buildings.bin: uint32 count, then 6 floats per box. Null if it is missing or not that format */
async function buildingBoxes(path: string): Promise<Float32Array | null> {
  try {
    const b = await mapFile(path)
    if (!b) return null
    const buf = b.slice().buffer
    if (buf.byteLength < 4) return null
    const n = new DataView(buf).getUint32(0, true)
    return buf.byteLength === 4 + n * 24 ? new Float32Array(buf, 4, n * 6) : null
  } catch {
    return null
  }
}

export async function loadMap(slug: string): Promise<MapData> {
  const base = `${slug}/`
  const [meta, color, groundImg, bldImg, forestImg, boxes, mask, shade] = await Promise.all([
    mapJson<MapMeta>(base + 'meta.json'),
    bitmap(base + 'color.webp'),
    bitmap(base + 'ground.png'),
    bitmap(base + 'bld.png'),
    bitmap(base + 'forest.png'),
    buildingBoxes(base + 'buildings.bin'),
    // Sharp ground types (distance fields) and hill shading; older map folders don't have them
    bitmap(base + 'mask.webp').catch(() => null),
    bitmap(base + 'shade.webp').catch(() => null)
  ])
  const [gw, gh] = meta.grid
  const gp = pixels(groundImg)
  const ground = new Float32Array(gw * gh)
  for (let i = 0; i < gw * gh; i++) ground[i] = meta.hmin + (gp[i * 4] * 256 + gp[i * 4 + 1]) / 100
  const bp = pixels(bldImg)
  const bld = new Uint8Array(bldImg.width * bldImg.height)
  for (let i = 0; i < bld.length; i++) bld[i] = bp[i * 4]
  const fp = pixels(forestImg)
  const forest = new Uint8Array(forestImg.width * forestImg.height)
  for (let i = 0; i < forest.length; i++) forest[i] = fp[i * 4]
  const [sx, sz] = meta.size
  const heightAt = (x: number, z: number): number => {
    const fx = Math.max(0, Math.min(gw - 1.001, (x / sx) * gw - 0.5))
    const fz = Math.max(0, Math.min(gh - 1.001, (z / sz) * gh - 0.5))
    const i = Math.floor(fx), j = Math.floor(fz), u = fx - i, v = fz - j
    const a = ground[j * gw + i], b = ground[j * gw + i + 1], c = ground[(j + 1) * gw + i], d = ground[(j + 1) * gw + i + 1]
    return (a * (1 - u) + b * u) * (1 - v) + (c * (1 - u) + d * u) * v
  }
  const fw = forestImg.width, fh = forestImg.height
  const inForest = (x: number, z: number): boolean => {
    const i = Math.floor((x / sx) * fw), j = Math.floor((z / sz) * fh)
    if (i < 0 || j < 0 || i >= fw || j >= fh) return false
    return forest[j * fw + i] > 100
  }
  return { slug, meta, color, mask, shade, ground, bld, boxes, forest, forestW: fw, forestH: fh, heightAt, inForest }
}

/** Terrain grid: positions (x, y, z) and normals per vertex, triangle indices */
export function terrainMesh(m: MapData): { pos: Float32Array; nrm: Float32Array; idx: Uint32Array } {
  const [gw, gh] = m.meta.grid
  const [sx, sz] = m.meta.size
  const cx = sx / gw, cz = sz / gh
  const pos = new Float32Array(gw * gh * 3)
  const nrm = new Float32Array(gw * gh * 3)
  const H = (i: number, j: number): number => m.ground[Math.min(gh - 1, Math.max(0, j)) * gw + Math.min(gw - 1, Math.max(0, i))]
  for (let j = 0; j < gh; j++)
    for (let i = 0; i < gw; i++) {
      const k = (j * gw + i) * 3
      pos[k] = (i + 0.5) * cx
      pos[k + 1] = H(i, j)
      pos[k + 2] = (j + 0.5) * cz
      const dx = (H(i + 1, j) - H(i - 1, j)) / (2 * cx), dz = (H(i, j + 1) - H(i, j - 1)) / (2 * cz)
      const l = Math.hypot(dx, 1, dz)
      nrm[k] = -dx / l
      nrm[k + 1] = 1 / l
      nrm[k + 2] = -dz / l
    }
  const idx = new Uint32Array((gw - 1) * (gh - 1) * 6)
  let n = 0
  for (let j = 0; j < gh - 1; j++)
    for (let i = 0; i < gw - 1; i++) {
      const a = j * gw + i, b = a + 1, c = a + gw, d = c + 1
      idx[n++] = a; idx[n++] = c; idx[n++] = b
      idx[n++] = b; idx[n++] = c; idx[n++] = d
    }
  return { pos, nrm, idx }
}

type Mesh = { pos: Float32Array; nrm: Float32Array; shade: Float32Array; bid?: Float32Array; along?: Float32Array }

/** Buildings as rotated boxes (top and four walls) */
export function buildingMesh(m: MapData): Mesh {
  const b = m.boxes
  if (!b) return pixelBuildingMesh(m)
  const n = b.length / 6
  // 5 faces of 6 vertices per box
  const pos = new Float32Array(n * 90), nrm = new Float32Array(n * 90), shade = new Float32Array(n * 30)
  // Which building each vertex belongs to, and where it is along the building's long side (0..1), for colouring
  // a building by the players holding it (split in equal stripes when several do)
  const bid = new Float32Array(n * 30), along = new Float32Array(n * 30)
  let v = 0, cur = 0, cw = 1, cd = 1
  const quad = (a: number[], bb: number[], c: number[], d: number[], nx: number, ny: number, nz: number, s: number): void => {
    for (const p of [a, bb, c, a, c, d]) {
      bid[v] = cur
      along[v] = p[3]
      pos.set(p.slice(0, 3), v * 3)
      nrm[v * 3] = nx
      nrm[v * 3 + 1] = ny
      nrm[v * 3 + 2] = nz
      shade[v++] = s
    }
  }
  for (let i = 0; i < n; i++) {
    const [cx, cz, w, d, yaw, h] = b.subarray(i * 6, i * 6 + 6)
    const cos = Math.cos(yaw), sin = Math.sin(yaw)
    const base = m.heightAt(cx, cz) - 1
    const top = base + 1 + h
    const s = 0.85 + ((i * 7) % 11) * 0.015
    cur = i; cw = w; cd = d
    const at = (lx: number, y: number, lz: number): number[] => [cx + lx * cos + lz * sin, y, cz - lx * sin + lz * cos, cw >= cd ? lx / cw + 0.5 : lz / cd + 0.5]
    const x = w / 2, z = d / 2
    quad(at(-x, top, -z), at(-x, top, z), at(x, top, z), at(x, top, -z), 0, 1, 0, s + 0.1)
    quad(at(-x, base, -z), at(-x, top, -z), at(x, top, -z), at(x, base, -z), -sin, 0, -cos, s)
    quad(at(x, base, z), at(x, top, z), at(-x, top, z), at(-x, base, z), sin, 0, cos, s)
    quad(at(-x, base, z), at(-x, top, z), at(-x, top, -z), at(-x, base, -z), -cos, 0, sin, s)
    quad(at(x, base, -z), at(x, top, -z), at(x, top, z), at(x, base, z), cos, 0, -sin, s)
  }
  return { pos, nrm, shade, bid, along }
}

/** For assets without buildings.bin: runs of building pixels along each row, merged when their heights are close */
function pixelBuildingMesh(m: MapData): Mesh {
  const [W, H] = m.meta.tex
  const [sx, sz] = m.meta.size
  const px = sx / W, pz = sz / H
  const pos: number[] = [], nrm: number[] = [], shade: number[] = []
  const quad = (a: number[], b: number[], c: number[], d: number[], n: number[], s: number): void => {
    for (const v of [a, b, c, a, c, d]) {
      pos.push(v[0], v[1], v[2])
      nrm.push(n[0], n[1], n[2])
      shade.push(s)
    }
  }
  for (let j = 0; j < H; j++) {
    let i = 0
    while (i < W) {
      const h0 = m.bld[j * W + i]
      if (h0 < 2) { i++; continue }
      let e = i + 1, sum = h0
      while (e < W && m.bld[j * W + e] >= 2 && Math.abs(m.bld[j * W + e] - h0) <= 2) { sum += m.bld[j * W + e]; e++ }
      const h = sum / (e - i)
      const x0 = i * px, x1 = e * px, z0 = j * pz, z1 = (j + 1) * pz
      const base = m.heightAt((x0 + x1) / 2, (z0 + z1) / 2) - 1
      const top = base + 1 + h
      const s = 0.85 + ((i * 7 + j * 13) % 10) * 0.015
      quad([x0, top, z0], [x0, top, z1], [x1, top, z1], [x1, top, z0], [0, 1, 0], s + 0.1)
      const up = j > 0 ? m.bld[(j - 1) * W + i] : 0, dn = j < H - 1 ? m.bld[(j + 1) * W + i] : 0
      if (up < h - 2) quad([x0, base, z0], [x0, top, z0], [x1, top, z0], [x1, base, z0], [0, 0, -1], s)
      if (dn < h - 2) quad([x1, base, z1], [x1, top, z1], [x0, top, z1], [x0, base, z1], [0, 0, 1], s)
      quad([x0, base, z1], [x0, top, z1], [x0, top, z0], [x0, base, z0], [-1, 0, 0], s)
      quad([x1, base, z0], [x1, top, z0], [x1, top, z1], [x1, base, z1], [1, 0, 0], s)
      i = e
    }
  }
  return { pos: new Float32Array(pos), nrm: new Float32Array(nrm), shade: new Float32Array(shade) }
}

/** One tree per 12 m of forest, jittered: x, ground y, z, size */
export function treeInstances(m: MapData): Float32Array {
  const fw = m.forestW, fh = m.forestH
  const [sx, sz] = m.meta.size
  const cx = sx / fw, cz = sz / fh
  const out: number[] = []
  const hash = (i: number, j: number): number => {
    let h = (i * 374761393 + j * 668265263) | 0
    h = Math.imul(h ^ (h >>> 13), 1274126177)
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296
  }
  for (let j = 0; j < fh; j += 2)
    for (let i = 0; i < fw; i += 2) {
      if (m.forest[j * fw + i] < 128) continue
      const x = (i + 0.5 + (hash(i, j) - 0.5) * 1.6) * cx
      const z = (j + 0.5 + (hash(j, i) - 0.5) * 1.6) * cz
      out.push(x, m.heightAt(x, z), z, 0.8 + hash(i + 7, j + 3) * 0.5)
    }
  return new Float32Array(out)
}
