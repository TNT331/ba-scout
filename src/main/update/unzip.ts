// Updater: background unpacker. Reads the central directory, then inflates entry by entry with async zlib
// streams (zlib runs on the thread pool), so a ~110 MB zip never blocks the main process.
import { createReadStream, createWriteStream } from 'node:fs'
import { mkdir, open, readFile, rm, stat } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { Transform, type TransformCallback } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import zlib from 'node:zlib'

export class ZipError extends Error {}

let crcTable: Int32Array | null = null
function crcUpdate(crc: number, buf: Buffer): number {
  if (!crcTable) {
    crcTable = new Int32Array(256)
    for (let n = 0; n < 256; n++) {
      let c = n
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
      crcTable[n] = c
    }
  }
  const t = crcTable
  for (let i = 0; i < buf.length; i++) crc = t[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8)
  return crc
}

export interface CentralEntry {
  /** Name as stored, `\` turned into `/` */
  name: string
  method: number
  crc: number
  compSize: number
  size: number
  localOffset: number
  dir: boolean
}

/** Path parts of an entry name, or null if the name is unsafe (absolute, drive letter, `..`, odd characters) */
export function safeParts(name: string): string[] | null {
  const n = name.replace(/\\/g, '/')
  if (!n || n.startsWith('/') || /^[a-zA-Z]:/.test(n) || n.includes('\0')) return null
  const parts = n.split('/').filter((p) => p !== '')
  if (!parts.length) return null
  for (const p of parts) {
    if (p === '.' || p === '..') return null
    // Windows: no drive/stream colons, no reserved characters, no trailing dot/space tricks
    if (/[:<>"|?*\x00-\x1f]/.test(p) || /[. ]$/.test(p)) return null
  }
  return parts
}

/** Read the central directory (zip64 sizes/offsets supported) */
export async function readCentral(file: string): Promise<CentralEntry[]> {
  const fh = await open(file, 'r')
  try {
    const { size } = await fh.stat()
    if (size < 22) throw new ZipError('not a zip (too small)')
    const tailLen = Math.min(size, 22 + 65535 + 20)
    const tail = Buffer.alloc(tailLen)
    await fh.read(tail, 0, tailLen, size - tailLen)
    let eocd = -1
    for (let i = tailLen - 22; i >= 0; i--) {
      if (tail.readUInt32LE(i) === 0x06054b50) {
        eocd = i
        break
      }
    }
    if (eocd < 0) throw new ZipError('not a zip (no end record)')
    let count = tail.readUInt16LE(eocd + 10)
    let cdSize = tail.readUInt32LE(eocd + 12)
    let cdOffset = tail.readUInt32LE(eocd + 16)
    if (count === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) {
      // zip64 end of central directory locator sits right before the classic record
      const loc = eocd - 20
      if (loc < 0 || tail.readUInt32LE(loc) !== 0x07064b50) throw new ZipError('zip64 locator missing')
      const z64At = Number(tail.readBigUInt64LE(loc + 8))
      const z64 = Buffer.alloc(56)
      await fh.read(z64, 0, 56, z64At)
      if (z64.readUInt32LE(0) !== 0x06064b50) throw new ZipError('zip64 record missing')
      count = Number(z64.readBigUInt64LE(32))
      cdSize = Number(z64.readBigUInt64LE(40))
      cdOffset = Number(z64.readBigUInt64LE(48))
    }
    if (cdOffset + cdSize > size || count > 100_000) throw new ZipError('central directory out of range')
    const cd = Buffer.alloc(cdSize)
    await fh.read(cd, 0, cdSize, cdOffset)
    const out: CentralEntry[] = []
    let p = 0
    for (let i = 0; i < count; i++) {
      if (p + 46 > cd.length || cd.readUInt32LE(p) !== 0x02014b50) throw new ZipError('central directory damaged')
      const flags = cd.readUInt16LE(p + 8)
      const method = cd.readUInt16LE(p + 10)
      const crc = cd.readUInt32LE(p + 16)
      let compSize = cd.readUInt32LE(p + 20)
      let usize = cd.readUInt32LE(p + 24)
      const nameLen = cd.readUInt16LE(p + 28)
      const extraLen = cd.readUInt16LE(p + 30)
      const commentLen = cd.readUInt16LE(p + 32)
      let localOffset = cd.readUInt32LE(p + 42)
      const nameBuf = cd.subarray(p + 46, p + 46 + nameLen)
      // Bit 11 = UTF-8 names; otherwise CP437 (our zips' names are ASCII either way)
      const name = (flags & 0x800 ? nameBuf.toString('utf8') : nameBuf.toString('latin1')).replace(/\\/g, '/')
      const extra = cd.subarray(p + 46 + nameLen, p + 46 + nameLen + extraLen)
      if (usize === 0xffffffff || compSize === 0xffffffff || localOffset === 0xffffffff) {
        for (let q = 0; q + 4 <= extra.length; ) {
          const id = extra.readUInt16LE(q)
          const len = extra.readUInt16LE(q + 2)
          if (id === 0x0001) {
            let r = q + 4
            if (usize === 0xffffffff) (usize = Number(extra.readBigUInt64LE(r))), (r += 8)
            if (compSize === 0xffffffff) (compSize = Number(extra.readBigUInt64LE(r))), (r += 8)
            if (localOffset === 0xffffffff) localOffset = Number(extra.readBigUInt64LE(r))
            break
          }
          q += 4 + len
        }
      }
      if (flags & 0x1) throw new ZipError('encrypted entry')
      out.push({ name, method, crc, compSize, size: usize, localOffset, dir: name.endsWith('/') })
      p += 46 + nameLen + extraLen + commentLen
    }
    return out
  } finally {
    await fh.close()
  }
}

/** Checks CRC and size of the inflated bytes as they pass */
class Check extends Transform {
  private crc = 0xffffffff
  private n = 0
  constructor(private want: { crc: number; size: number; name: string }) {
    super()
  }
  _transform(chunk: Buffer, _enc: BufferEncoding, cb: TransformCallback): void {
    this.n += chunk.length
    if (this.n > this.want.size) return cb(new ZipError(`${this.want.name}: bigger than stated`))
    this.crc = crcUpdate(this.crc, chunk)
    cb(null, chunk)
  }
  _flush(cb: TransformCallback): void {
    if (this.n !== this.want.size) return cb(new ZipError(`${this.want.name}: size mismatch`))
    if (((this.crc ^ 0xffffffff) >>> 0) !== this.want.crc >>> 0) return cb(new ZipError(`${this.want.name}: CRC mismatch`))
    cb()
  }
}

/** The app folder inside the zip: `BA Scout\` or `BA Scout <ver>\` (holding BA Scout.exe), or the zip root */
export function appPrefix(entries: CentralEntry[]): string | null {
  const tops = new Set<string>()
  let root = false
  for (const e of entries) {
    const parts = safeParts(e.name)
    if (!parts) continue
    if (parts.length === 1 && parts[0].toLowerCase() === 'ba scout.exe') root = true
    if (parts.length === 2 && parts[1].toLowerCase() === 'ba scout.exe' && /^BA Scout( [0-9.]+)?$/i.test(parts[0])) tops.add(parts[0])
  }
  if (tops.size === 1) return [...tops][0]
  if (!tops.size && root) return ''
  return null
}

export interface UnzipResult {
  files: number
  bytes: number
}

/**
 * Unpack the app folder of an update zip into `dest`: only entries under the app folder (zip-root
 * `BA Scout.cmd` and anything else outside it skipped), never `data\` or `_update\`. Unsafe names
 * abort the whole thing. `dest` is emptied first.
 */
export async function unzipApp(file: string, dest: string, opts: { signal?: AbortSignal; onProgress?: (done: number, total: number) => void } = {}): Promise<UnzipResult> {
  const entries = await readCentral(file)
  for (const e of entries) if (!safeParts(e.name)) throw new ZipError(`unsafe name in zip: ${JSON.stringify(e.name)}`)
  const prefix = appPrefix(entries)
  if (prefix == null) throw new ZipError('no BA Scout folder with BA Scout.exe in the zip')
  const pre = prefix ? prefix.toLowerCase() + '/' : ''
  const picked: { e: CentralEntry; rel: string[] }[] = []
  for (const e of entries) {
    const parts = safeParts(e.name)!
    const lower = parts.join('/').toLowerCase()
    if (pre && !lower.startsWith(pre)) continue
    const rel = pre ? parts.slice(1) : parts
    if (!rel.length) continue
    const top = rel[0].toLowerCase()
    if (top === 'data' || top === '_update') continue
    if (!pre && rel.length === 1 && top === 'ba scout.cmd') continue
    picked.push({ e, rel })
  }
  const total = picked.reduce((n, x) => n + x.e.size, 0)
  await rm(dest, { recursive: true, force: true, maxRetries: 3 })
  await mkdir(dest, { recursive: true })
  const fh = await open(file, 'r')
  let done = 0
  let files = 0
  try {
    for (const { e, rel } of picked) {
      if (opts.signal?.aborted) throw new ZipError('cancelled')
      const target = join(dest, ...rel)
      if (e.dir) {
        await mkdir(target, { recursive: true })
        continue
      }
      if (e.method !== 0 && e.method !== 8) throw new ZipError(`${e.name}: unsupported compression ${e.method}`)
      const lh = Buffer.alloc(30)
      await fh.read(lh, 0, 30, e.localOffset)
      if (lh.readUInt32LE(0) !== 0x04034b50) throw new ZipError(`${e.name}: local header damaged`)
      const start = e.localOffset + 30 + lh.readUInt16LE(26) + lh.readUInt16LE(28)
      await mkdir(dirname(target), { recursive: true })
      const check = new Check({ crc: e.crc, size: e.size, name: e.name })
      const steps: NodeJS.ReadWriteStream[] = e.method === 8 ? [zlib.createInflateRaw(), check] : [check]
      if (e.compSize === 0) {
        // Empty file (createReadStream with end < start would read everything)
        if (e.size !== 0) throw new ZipError(`${e.name}: empty data`)
        await pipeline(createReadStreamEmpty(), ...steps, createWriteStream(target), { signal: opts.signal })
      } else {
        await pipeline(createReadStream(file, { start, end: start + e.compSize - 1, highWaterMark: 256 * 1024 }), ...steps, createWriteStream(target), {
          signal: opts.signal
        })
      }
      files++
      done += e.size
      opts.onProgress?.(done, total)
    }
  } finally {
    await fh.close()
  }
  return { files, bytes: done }
}

function createReadStreamEmpty(): NodeJS.ReadableStream {
  const t = new Transform()
  t.end()
  return t
}

/** The unpacked folder looks like the expected version: BA Scout.exe + resources\app\package.json version */
export async function checkUnpacked(dir: string, version: string): Promise<string | null> {
  try {
    const exe = await stat(join(dir, 'BA Scout.exe'))
    if (!exe.isFile() || exe.size < 1024) return 'BA Scout.exe missing'
  } catch {
    return 'BA Scout.exe missing'
  }
  try {
    const pkg = JSON.parse(await readFile(join(dir, 'resources', 'app', 'package.json'), 'utf8')) as { version?: string }
    // A nightly (3.33.0.14) may carry only its base version (3.33.0) in package.json; the zip's fingerprint was checked already
    const base = version.split('.').slice(0, 3).join('.')
    if (pkg.version !== version && !(version.split('.').length > 3 && pkg.version === base)) return `package.json says ${pkg.version}, expected ${version}`
  } catch {
    return 'resources\\app\\package.json missing'
  }
  return null
}
