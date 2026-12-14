// Updater: check update.json, download + verify the zip, unpack it in the background, hand over to swap.ps1.
// No Electron import here (index.ts passes net.fetch, shell, spawn, quit), so the logic runs in plain Node tests.
import { createHash } from 'node:crypto'
import { createReadStream, createWriteStream } from 'node:fs'
import { mkdir, readdir, rename, rm, statfs, writeFile } from 'node:fs/promises'
import { once } from 'node:events'
import { join, resolve, sep } from 'node:path'
import { accessSync, constants as fsConst, unlinkSync, writeFileSync } from 'node:fs'
import type { UpdateError, UpdateNote, UpdateState } from '@shared/ipc'
import { MANIFEST_URL, NIGHTLY_MANIFEST_URL, RELEASES_PAGE, belowMin, compareVersions, levelFor, notesFor, notesOf, parseManifest, zipUrl, type Manifest, type UpdateSource } from './version'
import { ZipError, checkUnpacked, unzipApp } from './unzip'
import { checkIncoming, itemsToMoveOut, swapScript } from './swapScript'
import { cleanup, helperLog, readyUsable, updateDir, verifiedUsable, writeOk, type Boot, type ReadyInfo, type VerifiedInfo } from './startup'

const FIRST_CHECK_MS = 60 * 1000
const EVERY_MS = 6 * 3600 * 1000
const BUSY_RETRY_MS = 5 * 60 * 1000
const MATCH_POLL_MS = 5000
const HEALTHY_MS = 15 * 1000
const PROGRESS_MS = 500
const CHECK_TIMEOUT_MS = 10 * 1000
const STALL_MS = 60 * 1000
const MANIFEST_MAX = 256 * 1024
/** Zip + unpacked copy + slack, on the app's drive */
const SPACE_FACTOR = 4
const META_LAST = 'updateLast'

type Level = 'INFO' | 'WARN' | 'ERROR'

export interface UpdaterDeps {
  current: string
  appDir: string
  packaged: boolean
  platform: string
  /** Windows temp folders (exe opened inside a zip runs from there) */
  tempDirs: string[]
  /** Program Files folders */
  programDirs: string[]
  fetch: (url: string, init: { signal: AbortSignal }) => Promise<Response>
  /** Settings.updateCheck */
  autoCheck: () => boolean
  getSkip: () => string | null
  /** Settings.updateChannel: nightly also checks the nightly test builds (dev mode) */
  getChannel: () => 'official' | 'nightly'
  setSkip: (v: string | null) => void
  meta: { get: (k: string) => string | null; set: (k: string, v: string) => void }
  inMatch: () => boolean
  scoutBusy: () => boolean
  push: (s: UpdateState) => void
  openExternal: (url: string) => void
  /** Start swap.ps1 hidden (it outlives BA Scout) with these extra env vars; resolves once it's started */
  spawnHelper: (script: string, cwd: string, env: Record<string, string>) => Promise<void>
  quit: () => void
  log: (level: Level, msg: string, data?: unknown) => void
  boot: Boot | null
  /** Free bytes on the app's drive (null: unknown) */
  freeBytes?: (dir: string) => Promise<number | null>
}

export class UpdErr extends Error {
  constructor(
    public code: UpdateError['code'],
    detail?: string,
    public needMb?: number
  ) {
    super(detail || code)
  }
}

const under = (dir: string, roots: string[]): boolean => {
  const d = resolve(dir).toLowerCase() + sep
  return roots.filter(Boolean).some((r) => d.startsWith(resolve(r).toLowerCase().replace(/[\\/]+$/, '') + sep))
}

/** fs / network error -> code */
export function errorCode(e: unknown, fallback: UpdateError['code']): UpdateError['code'] {
  if (e instanceof UpdErr) return e.code
  if (e instanceof ZipError) return 'badFile'
  const code = (e as NodeJS.ErrnoException)?.code
  if (code === 'ENOSPC' || code === 'EDQUOT') return 'disk'
  if (code === 'EACCES' || code === 'EPERM') return 'blocked'
  if (code === 'EBUSY') return 'locked'
  return fallback
}

export async function sha256File(file: string): Promise<{ sha: string; size: number }> {
  const h = createHash('sha256')
  let size = 0
  for await (const chunk of createReadStream(file, { highWaterMark: 1024 * 1024 })) {
    h.update(chunk as Buffer)
    size += (chunk as Buffer).length
  }
  return { sha: h.digest('hex'), size }
}

export class Updater {
  private s: UpdateState
  private m: Manifest | null = null
  private ready: ReadyInfo | null = null
  private timer: NodeJS.Timeout | null = null
  private matchTimer: NodeJS.Timeout | null = null
  private healthyTimer: NodeJS.Timeout | null = null
  private pushTimer: NodeJS.Timeout | null = null
  private lastPush = 0
  private ac: AbortController | null = null
  private cancelled = false
  private checking: Promise<UpdateState> | null = null
  private writableCache: boolean | null = null
  private spaceShort = false
  private crashed = false
  private healthyDone = false
  private lastInMatch = false
  /** The current download was a forced "Try again" */
  private forced = false

  constructor(private d: UpdaterDeps) {
    this.s = {
      phase: 'idle',
      current: d.current,
      latest: null,
      level: null,
      notes: [],
      size: null,
      progress: null,
      canInstall: false,
      why: null,
      error: null,
      checkedAt: null,
      inMatch: false,
      queued: false,
      channel: d.getChannel(),
      currentNotes: null,
      last: null
    }
    const boot = d.boot
    if (boot?.from) {
      // Started by the helper as the new version: "Updated to x" once (this session)
      const notes = (boot.installed?.notes || []).filter((n) => compareVersions(n.version, d.current) <= 0)
      this.s.last = { kind: 'updated', from: boot.from, to: d.current, ...(notes.length ? { notes } : {}) }
      d.meta.set(META_LAST, '')
      d.log('INFO', `updated from ${boot.from} to ${d.current}`)
    } else if (boot?.failed) {
      // The helper put this version back: "Update undone" until OK
      const { reason, to } = boot.failed
      this.s.last = { kind: 'rolledBack', from: d.current, to, reason }
      d.meta.set(META_LAST, JSON.stringify(this.s.last))
      // Didn't start fine: don't offer that version again by itself ("Try again" in Settings)
      if (reason === 'start' && to) d.setSkip(to)
      d.log('WARN', `update to ${to || '?'} undone (${reason}), still on ${d.current}`)
    } else {
      try {
        const saved = d.meta.get(META_LAST)
        if (saved) this.s.last = JSON.parse(saved) as UpdateState['last']
      } catch {
        /* ignore */
      }
    }
    // Unpacked earlier but not restarted: "Restart now" again, no new download (not after an undo)
    if (d.packaged && !boot?.failed && !boot?.from) {
      const r = readyUsable(d.appDir, d.current)
      if (r) this.setReady(r)
    }
  }

  // ---------- state ----------

  private why(): UpdateState['why'] {
    const d = this.d
    if (!d.packaged || d.platform !== 'win32') return 'dev'
    if (under(d.appDir, d.tempDirs)) return 'temp'
    if (under(d.appDir, d.programDirs) || !this.writable()) return 'readonly'
    if (this.m && belowMin(this.m, d.current)) return 'minVersion'
    if (this.spaceShort) return 'space'
    return null
  }

  /** Can we create files in the app folder? (checked once) */
  private writable(): boolean {
    if (this.writableCache != null) return this.writableCache
    const probe = join(this.d.appDir, `.ba-write-test-${process.pid}`)
    try {
      accessSync(this.d.appDir, fsConst.W_OK)
      writeFileSync(probe, '')
      unlinkSync(probe)
      this.writableCache = true
    } catch {
      this.writableCache = false
    }
    return this.writableCache
  }

  state(): UpdateState {
    const why = this.why()
    return { ...this.s, notes: [...this.s.notes], inMatch: this.d.inMatch(), queued: this.s.queued, canInstall: why == null, why }
  }

  private set(patch: Partial<UpdateState>, soon = false): void {
    Object.assign(this.s, patch)
    if (!soon) return this.pushNow()
    const wait = PROGRESS_MS - (Date.now() - this.lastPush)
    if (wait <= 0) return this.pushNow()
    this.pushTimer ??= setTimeout(() => this.pushNow(), wait)
  }
  private pushNow(): void {
    if (this.pushTimer) clearTimeout(this.pushTimer)
    this.pushTimer = null
    this.lastPush = Date.now()
    this.d.push(this.state())
  }

  private setReady(r: ReadyInfo): void {
    this.ready = r
    Object.assign(this.s, { phase: 'ready', latest: r.version, level: r.level, notes: r.notes, size: r.size, progress: null, error: null })
  }

  // ---------- timers ----------

  start(): void {
    if (this.d.autoCheck()) this.schedule(FIRST_CHECK_MS)
    this.matchTimer = setInterval(() => this.matchTick(), MATCH_POLL_MS)
  }
  stop(): void {
    for (const t of [this.timer, this.healthyTimer, this.pushTimer]) if (t) clearTimeout(t)
    if (this.matchTimer) clearInterval(this.matchTimer)
    this.timer = this.healthyTimer = this.pushTimer = this.matchTimer = null
    this.ac?.abort()
  }
  /** Settings "Check automatically" changed */
  autoChanged(): void {
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    if (this.d.autoCheck()) this.schedule(FIRST_CHECK_MS)
  }
  private schedule(ms: number): void {
    if (this.timer) clearTimeout(this.timer)
    this.timer = setTimeout(() => void this.autoTick(), ms)
  }
  private async autoTick(): Promise<void> {
    this.timer = null
    if (!this.d.autoCheck()) return
    // Live scouting (match or lobby warm-up): try again in 5 min
    if (this.d.scoutBusy()) return this.schedule(BUSY_RETRY_MS)
    if (!['downloading', 'verifying', 'ready', 'restarting', 'checking'].includes(this.s.phase)) await this.check(false)
    this.schedule(EVERY_MS)
  }
  private matchTick(): void {
    const now = this.d.inMatch()
    if (now !== this.lastInMatch) {
      this.lastInMatch = now
      this.pushNow()
    }
    // The match is over: start the download that was waiting
    if (!now && this.s.queued) {
      this.s.queued = false
      void this.download({ force: this.forced })
    }
  }

  // ---------- check ----------

  /** manual: errors land in the state (phase error); auto checks stay silent (log only) */
  check(manual: boolean, opts: { ignoreSkip?: boolean } = {}): Promise<UpdateState> {
    if (['downloading', 'verifying', 'restarting'].includes(this.s.phase)) return Promise.resolve(this.state())
    this.checking ??= this.runCheck(manual, opts).finally(() => (this.checking = null))
    return this.checking
  }

  private async runCheck(manual: boolean, opts: { ignoreSkip?: boolean }): Promise<UpdateState> {
    const before = this.s.phase
    if (before !== 'ready') this.set({ phase: 'checking', error: manual ? null : this.s.error })
    try {
      const m = await this.fetchNewest()
      this.m = m
      this.s.checkedAt = Date.now()
      const cur = this.d.current
      this.s.currentNotes = notesOf(m, cur) ?? this.currentNotesFrom ?? null
      if (compareVersions(m.version, cur) <= 0) {
        this.set({ phase: before === 'ready' ? 'ready' : 'none', latest: m.version, level: null, notes: [], size: null, error: null })
        if (before !== 'ready') this.ready = null
        return this.state()
      }
      if (before === 'ready' && this.ready) {
        if (compareVersions(this.ready.version, m.version) >= 0) {
          this.set({ phase: 'ready', error: null })
          return this.state()
        }
        // Something newer than what's unpacked: drop the unpacked one
        this.ready = null
        await rm(join(updateDir(this.d.appDir), 'new'), { recursive: true, force: true, maxRetries: 3 }).catch(() => undefined)
        await rm(join(updateDir(this.d.appDir), 'ready.json'), { force: true }).catch(() => undefined)
      }
      await this.checkSpace(m.zip.size)
      const skip = this.d.getSkip()
      const skipped = !opts.ignoreSkip && skip != null && compareVersions(skip, m.version) === 0
      this.set({
        // A version that was undone isn't offered again by itself (Settings: "Try again")
        phase: skipped ? 'none' : 'available',
        latest: m.version,
        level: levelFor(m, cur),
        notes: notesFor(m, cur),
        size: m.zip.size,
        error: null
      })
      this.d.log('INFO', `update check: ${m.version} available (installed ${cur})` + (skipped ? ', skipped (undone before)' : ''))
    } catch (e) {
      const code = errorCode(e, 'offline')
      const detail = String((e as Error)?.message || e)
      this.d.log('WARN', `update check failed (${code})`, detail)
      if (manual) this.set({ phase: 'error', error: { code, during: 'check', detail } })
      else this.set({ phase: before === 'checking' ? 'idle' : before })
    }
    return this.state()
  }

  /** Notes of the running version seen in the other channel's update.json (nightly channel) */
  private currentNotesFrom: ReturnType<typeof notesOf> = null

  /**
   * Official channel: the official release. Nightly channel: whichever is newer, the official release or the
   * latest nightly build (one failing is fine while the other answers).
   */
  private async fetchNewest(): Promise<Manifest> {
    const channel = this.d.getChannel()
    this.s.channel = channel
    if (channel !== 'nightly') return { ...(await this.fetchManifest(MANIFEST_URL)), source: 'official' }
    const [off, nig] = await Promise.allSettled([this.fetchManifest(MANIFEST_URL), this.fetchManifest(NIGHTLY_MANIFEST_URL)])
    const got: Manifest[] = []
    if (off.status === 'fulfilled') got.push({ ...off.value, source: 'official' as UpdateSource })
    if (nig.status === 'fulfilled') got.push({ ...nig.value, source: 'nightly' as UpdateSource })
    if (!got.length) throw off.status === 'rejected' ? off.reason : new UpdErr('server', 'no update info')
    if (nig.status === 'rejected') this.d.log('WARN', 'nightly update check failed', String((nig.reason as Error)?.message || nig.reason))
    got.sort((a, b) => compareVersions(b.version, a.version))
    const cur = this.d.current
    this.currentNotesFrom = got.map((m) => notesOf(m, cur)).find((n) => n) ?? null
    return got[0]
  }

  private async fetchManifest(url: string): Promise<Manifest> {
    let res: Response
    try {
      res = await this.d.fetch(url, { signal: AbortSignal.timeout(CHECK_TIMEOUT_MS) })
    } catch (e) {
      throw new UpdErr('offline', String((e as Error)?.message || e))
    }
    if (!res.ok) throw new UpdErr('server', `HTTP ${res.status}`)
    const len = Number(res.headers.get('content-length') || 0)
    if (len > MANIFEST_MAX) throw new UpdErr('server', 'update.json too big')
    let text: string
    try {
      text = await res.text()
    } catch (e) {
      throw new UpdErr('offline', String((e as Error)?.message || e))
    }
    if (text.length > MANIFEST_MAX) throw new UpdErr('server', 'update.json too big')
    try {
      return parseManifest(JSON.parse(text.replace(/^﻿/, '')))
    } catch (e) {
      throw new UpdErr('server', 'update.json: ' + String((e as Error)?.message || e))
    }
  }

  private async checkSpace(zipSize: number): Promise<void> {
    this.spaceShort = false
    if (!this.d.packaged) return
    const free = await (this.d.freeBytes ? this.d.freeBytes(this.d.appDir) : freeBytes(this.d.appDir))
    const have = verifiedUsable(this.d.appDir, this.d.current) ? zipSize : 0
    if (free != null && free + have < zipSize * SPACE_FACTOR) this.spaceShort = true
  }

  // ---------- download ----------

  /** force: "Try again" for a version that was undone (re-checks first, ignores the skip, clears it on success) */
  async download(opts: { force?: boolean } = {}): Promise<UpdateState> {
    const force = !!opts.force
    if (['downloading', 'verifying', 'restarting', 'ready', 'checking'].includes(this.s.phase)) return this.state()
    if (force || !this.m || this.s.phase === 'none') await this.check(true, { ignoreSkip: force })
    const m = this.m
    if (!m || compareVersions(m.version, this.d.current) <= 0 || this.s.phase === 'checking') return this.state()
    const skip = this.d.getSkip()
    if (!force && skip != null && compareVersions(skip, m.version) === 0) return this.state()
    if (this.state().why && this.state().why !== 'space') return this.state()
    this.forced = force
    // Live match: wait until it ends
    if (this.d.inMatch()) {
      this.set({ queued: true, phase: 'available', error: null })
      this.d.log('INFO', `update ${m.version}: download waits for the match to end`)
      return this.state()
    }
    if (!m.zip.sha256) {
      this.set({ phase: 'error', error: { code: 'noHash', during: 'download', detail: 'update.json has no sha256' } })
      return this.state()
    }
    await this.checkSpace(m.zip.size)
    if (this.spaceShort) {
      const needMb = Math.ceil((m.zip.size * SPACE_FACTOR) / 1024 / 1024)
      this.set({ phase: 'error', error: { code: 'disk', during: 'download', needMb } })
      return this.state()
    }
    this.cancelled = false
    this.ac = new AbortController()
    this.set({ phase: 'downloading', queued: false, error: null, progress: { got: 0, total: m.zip.size } })
    void this.runDownload(m, this.ac)
    return this.state()
  }

  private async runDownload(m: Manifest, ac: AbortController): Promise<void> {
    const u = updateDir(this.d.appDir)
    const zipPath = join(u, m.zip.name)
    const part = zipPath + '.part'
    const newDir = join(u, 'new')
    let during: UpdateError['during'] = 'download'
    try {
      await mkdir(u, { recursive: true })
      const v = verifiedUsable(this.d.appDir, this.d.current)
      let reuse = !!v && v.version === m.version && v.name === m.zip.name && v.sha256 === m.zip.sha256 && v.size === m.zip.size
      if (reuse) {
        this.set({ phase: 'verifying', progress: { got: m.zip.size, total: m.zip.size } })
        const h = await sha256File(zipPath)
        if (h.sha !== m.zip.sha256 || h.size !== m.zip.size) {
          reuse = false
          await rm(zipPath, { force: true })
          await rm(join(u, 'verified.json'), { force: true })
          this.set({ phase: 'downloading', progress: { got: 0, total: m.zip.size } })
        } else this.d.log('INFO', `update ${m.version}: reusing the verified download`)
      }
      if (!reuse) {
        const got = await this.fetchZip(zipUrl(m.version, m.zip.name, m.source), part, m.zip.size, ac)
        this.set({ phase: 'verifying', progress: { got: got.size, total: m.zip.size } })
        if (got.size !== m.zip.size || got.sha !== m.zip.sha256) {
          await rm(part, { force: true })
          throw new UpdErr('badFile', `size ${got.size}/${m.zip.size}, sha256 ${got.sha === m.zip.sha256 ? 'ok' : 'mismatch'}`)
        }
        await rm(zipPath, { force: true })
        await rename(part, zipPath)
        const info: VerifiedInfo = { version: m.version, name: m.zip.name, size: m.zip.size, sha256: m.zip.sha256! }
        await writeFile(join(u, 'verified.json'), JSON.stringify(info))
      }
      during = 'install'
      await rm(join(u, 'ready.json'), { force: true })
      await unzipApp(zipPath, newDir, { signal: ac.signal })
      const bad = await checkUnpacked(newDir, m.version)
      if (bad) throw new UpdErr('badFile', bad)
      try {
        checkIncoming(await readdir(newDir))
      } catch (e) {
        throw new UpdErr('badFile', String((e as Error).message))
      }
      const r: ReadyInfo = { version: m.version, level: levelFor(m, this.d.current), notes: notesFor(m, this.d.current), size: m.zip.size, from: this.d.current, at: Date.now() }
      await writeFile(join(u, 'ready.json'), JSON.stringify(r))
      if (this.forced) this.d.setSkip(null)
      this.forced = false
      this.setReady(r)
      this.pushNow()
      this.d.log('INFO', `update ${m.version}: downloaded, verified and unpacked`)
    } catch (e) {
      await rm(part, { force: true }).catch(() => undefined)
      await rm(newDir, { recursive: true, force: true, maxRetries: 3 }).catch(() => undefined)
      if (this.cancelled) {
        this.d.log('INFO', `update ${m.version}: cancelled`)
        this.set({ phase: 'available', progress: null, error: null })
        return
      }
      const code = errorCode(e, during === 'download' ? 'offline' : 'other')
      const detail = String((e as Error)?.message || e)
      this.d.log('WARN', `update ${m.version}: ${during} failed (${code})`, detail)
      this.set({ phase: 'error', progress: null, error: { code, during, detail } })
    } finally {
      if (this.ac === ac) this.ac = null
    }
  }

  /** Stream the zip to disk, hashing as it comes; never more than `size` bytes */
  private async fetchZip(url: string, file: string, size: number, ac: AbortController): Promise<{ size: number; sha: string }> {
    let stall: NodeJS.Timeout | null = null
    const arm = (): void => {
      if (stall) clearTimeout(stall)
      stall = setTimeout(() => ac.abort(new UpdErr('offline', 'download stalled for 60 s')), STALL_MS)
    }
    arm()
    let res: Response
    try {
      res = await this.d.fetch(url, { signal: ac.signal })
    } catch (e) {
      if (stall) clearTimeout(stall)
      throw ac.signal.reason instanceof UpdErr ? ac.signal.reason : new UpdErr('offline', String((e as Error)?.message || e))
    }
    const ws = createWriteStream(file)
    let wsErr: Error | null = null
    ws.on('error', (e) => (wsErr = e))
    const hash = createHash('sha256')
    let got = 0
    try {
      if (!res.ok || !res.body) throw new UpdErr('server', `HTTP ${res.status}`)
      const len = Number(res.headers.get('content-length') || 0)
      if (len && len !== size) throw new UpdErr('badFile', `server says ${len} bytes, update.json ${size}`)
      const reader = res.body.getReader()
      for (;;) {
        let r: ReadableStreamReadResult<Uint8Array>
        try {
          r = await reader.read()
        } catch (e) {
          throw ac.signal.reason instanceof UpdErr ? ac.signal.reason : this.cancelled ? e : new UpdErr('offline', String((e as Error)?.message || e))
        }
        if (r.done) break
        arm()
        const buf = Buffer.from(r.value.buffer, r.value.byteOffset, r.value.byteLength)
        got += buf.length
        if (got > size) throw new UpdErr('badFile', 'bigger than update.json says')
        hash.update(buf)
        if (wsErr) throw wsErr
        if (!ws.write(buf)) await once(ws, 'drain')
        this.set({ progress: { got, total: size } }, true)
      }
      if (wsErr) throw wsErr
      await new Promise<void>((ok, bad) => {
        ws.once('error', bad)
        ws.end(() => ok())
      })
      if (wsErr) throw wsErr
      return { size: got, sha: hash.digest('hex') }
    } catch (e) {
      ws.destroy()
      await once(ws, 'close').catch(() => undefined)
      throw e
    } finally {
      if (stall) clearTimeout(stall)
    }
  }

  cancel(): UpdateState {
    if (this.s.queued) {
      this.set({ queued: false })
      return this.state()
    }
    if (this.ac && (this.s.phase === 'downloading' || this.s.phase === 'verifying')) {
      this.cancelled = true
      this.ac.abort()
    }
    return this.state()
  }

  // ---------- restart ----------

  async restart(): Promise<{ error: string } | null> {
    if (this.s.phase !== 'ready' || !this.ready) return { error: 'notReady' }
    if (this.d.inMatch()) return { error: 'inMatch' }
    const why = this.why()
    if (why) return { error: why }
    const u = updateDir(this.d.appDir)
    let script: string
    try {
      const incoming = await readdir(join(u, 'new'))
      checkIncoming(incoming)
      const out = itemsToMoveOut(await readdir(this.d.appDir), incoming)
      for (const n of ['old', 'failed', 'ok', 'pid', 'swap.done', 'swap.log', 'swap.cmd', 'swap.ps1']) await rm(join(u, n), { recursive: true, force: true, maxRetries: 3 })
      script = join(u, 'swap.ps1')
      await writeFile(script, swapScript(out, incoming), 'utf8')
      this.d.log('INFO', `update ${this.ready.version}: restarting to swap`, { out: out.length, in: incoming.length })
    } catch (e) {
      const code = errorCode(e, 'other')
      this.set({ error: { code, during: 'install', detail: String((e as Error)?.message || e) } })
      return { error: code }
    }
    this.set({ phase: 'restarting', error: null })
    try {
      await this.d.spawnHelper('swap.ps1', u, { BA_APP: this.d.appDir, BA_PID: String(process.pid), BA_FROM: this.d.current, BA_TO: this.ready.version })
    } catch (e) {
      // Windows or antivirus wouldn't start the helper
      this.d.log('ERROR', 'update helper could not start', String((e as Error)?.message || e))
      this.set({ phase: 'ready', error: { code: 'blocked', during: 'install', detail: String((e as Error)?.message || e) } })
      return { error: 'blocked' }
    }
    // Let the "Restarting…" state reach the window, then quit normally (closes the DB)
    setTimeout(() => this.d.quit(), 300)
    return null
  }

  dismiss(): void {
    this.d.meta.set(META_LAST, '')
    this.set({ last: null })
  }

  openReleases(): void {
    this.d.openExternal(RELEASES_PAGE)
  }

  // ---------- health (started fine) ----------

  /** Main window shown: 15 s later without a renderer crash = started fine */
  windowShown(): void {
    if (this.healthyDone || this.crashed || this.healthyTimer) return
    this.healthyTimer = setTimeout(() => void this.healthy(), HEALTHY_MS)
  }
  rendererCrashed(): void {
    this.crashed = true
    if (this.healthyTimer) clearTimeout(this.healthyTimer)
    this.healthyTimer = null
    if (this.d.boot?.from) this.d.log('ERROR', 'renderer crashed right after the update: not confirming it (the helper will undo it)')
  }

  private async healthy(): Promise<void> {
    this.healthyTimer = null
    if (this.healthyDone || this.crashed) return
    this.healthyDone = true
    if (!this.d.packaged) return
    const boot = this.d.boot
    try {
      if (boot?.from) writeOk(this.d.appDir)
      if (boot?.from || boot?.failed) {
        const lines = await helperLog(this.d.appDir)
        if (lines.length) this.d.log('INFO', 'update helper log', lines)
      }
      if (['downloading', 'verifying', 'restarting'].includes(this.s.phase)) return
      const removed = await cleanup(this.d.appDir, this.d.current, { dropReady: !!boot?.failed })
      if (removed.length) this.d.log('INFO', 'update files cleaned up', removed)
    } catch (e) {
      this.d.log('WARN', 'update cleanup failed', String((e as Error)?.message || e))
    }
  }
}

export async function freeBytes(dir: string): Promise<number | null> {
  try {
    const s = await statfs(dir)
    return Number(s.bavail) * Number(s.bsize)
  } catch {
    return null
  }
}
