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
}

export interface MapData {
  slug: string
  meta: MapMeta
  color: ImageBitmap
  /** Ground height in metres, grid[0] x grid[1] */
  ground: Float32Array
  /** Building height above ground in metres, tex[0] x tex[1] (3 m pixels) */
  bld: Uint8Array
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

/** The map folder for a replay's scene name (null when we have no map for it) */
export async function mapSlug(scene: string): Promise<string | null> {
  index ||= fetch('maps/index.json').then((r) => r.json()).catch(() => [])
  const list = await index
  const norm = (s: string): string => s.toLowerCase().replace(/[^a-z]/g, '')
  return list.find((e) => norm(e.scene) === norm(scene))?.slug ?? null
}

async function bitmap(url: string): Promise<ImageBitmap> {
  const blob = await (await fetch(url)).blob()
  return createImageBitmap(blob, { colorSpaceConversion: 'none', premultiplyAlpha: 'none' })
}

function pixels(img: ImageBitmap): Uint8ClampedArray {
  const c = new OffscreenCanvas(img.width, img.height)
  const g = c.getContext('2d', { willReadFrequently: true })!
  g.drawImage(img, 0, 0)
  return g.getImageData(0, 0, img.width, img.height).data
}

export async function loadMap(slug: string): Promise<MapData> {
  const base = `maps/${slug}/`
  const [meta, color, groundImg, bldImg, forestImg] = await Promise.all([
    fetch(base + 'meta.json').then((r) => r.json() as Promise<MapMeta>),
    bitmap(base + 'color.webp'),
    bitmap(base + 'ground.png'),
    bitmap(base + 'bld.png'),
    bitmap(base + 'forest.png')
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
  return { slug, meta, color, ground, bld, forest, forestW: fw, forestH: fh, heightAt, inForest }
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

/** Buildings as boxes: runs of building pixels along each row, merged when their heights are close */
export function buildingMesh(m: MapData): { pos: Float32Array; nrm: Float32Array; shade: Float32Array } {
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
