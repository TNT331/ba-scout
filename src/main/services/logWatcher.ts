// GameLogs watcher
import { closeSync, existsSync, openSync, readSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { StringDecoder } from 'node:string_decoder'
import type { WatcherState } from '@shared/ipc'
import type { LogParser } from '@shared/log'

const LOG_RE = /\.(log|txt)$/i
const GAMELOG_RE = /^Gamelog__/i

/** No writes for this long = game isn't running; anything read is history */
const STALE_MS = 120 * 1000

export class LogWatcher {
  private timer: NodeJS.Timeout | null = null
  private currentFile: string | null = null
  private offset = 0
  private pending = ''
  /** Keeps the bytes of a character cut in half by a read for the next read (F10) */
  private decoder = new StringDecoder('utf8')
  private mtime: number | null = null
  /** Just attached to a file and replaying what's already in it */
  private catchUp = false
  private firstRead = true

  constructor(
    private opts: {
      dir: () => string
      pollMs: () => number
      parser: LogParser
      onState: (s: WatcherState) => void
      /** Finished replaying history (only now do we know if we launched mid-match) */
      onCatchUpDone?: () => void
    }
  ) {}

  /** Is what's being fed to the parser history? */
  isHistorical(): boolean {
    return this.catchUp || this.isStale()
  }

  isStale(): boolean {
    return this.mtime == null || Date.now() - this.mtime > STALE_MS
  }

  start(): void {
    this.stop()
    this.timer = setInterval(() => this.poll(), this.opts.pollMs())
    this.poll()
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
  }

  /** After changing folder / poll interval */
  restart(): void {
    this.currentFile = null
    this.offset = 0
    this.resetText()
    this.firstRead = true
    this.opts.parser.reset()
    this.start()
  }

  private resetText(): void {
    this.pending = ''
    this.decoder = new StringDecoder('utf8')
  }

  state(): WatcherState {
    return { file: this.currentFile, listening: !!this.currentFile, mtime: this.mtime, stale: this.isStale() }
  }

  /** Newest log in the folder: Gamelog__ prefix first, then by modified time */
  private findNewest(): { name: string; full: string; mtime: number } | null {
    const dir = this.opts.dir()
    try {
      if (!dir || !existsSync(dir)) return null
      const files = readdirSync(dir)
        .filter((f) => LOG_RE.test(f))
        .map((f) => {
          const full = join(dir, f)
          let mtime = 0
          try {
            mtime = statSync(full).mtimeMs
          } catch {
            /* being written / deleted */
          }
          return { name: f, full, mtime }
        })
        .sort((a, b) => {
          const aG = GAMELOG_RE.test(a.name) ? 1 : 0
          const bG = GAMELOG_RE.test(b.name) ? 1 : 0
          if (aG !== bG) return bG - aG
          return b.mtime - a.mtime
        })
      return files[0] || null
    } catch {
      return null
    }
  }

  poll(): void {
    const newest = this.findNewest()
    if (!newest) {
      if (this.currentFile) {
        this.currentFile = null
        this.offset = 0
        this.resetText()
        this.mtime = null
        this.opts.onState(this.state())
      }
      return
    }
    if (newest.full !== this.currentFile) {
      // New file (game restarted): read it from the start, reset the parser
      this.currentFile = newest.full
      this.offset = 0
      this.resetText()
      this.firstRead = true
      this.opts.parser.reset(true)
      this.opts.onState(this.state())
    }
    const wasStale = this.isStale()
    this.mtime = newest.mtime
    if (wasStale !== this.isStale()) this.opts.onState(this.state())
    let size = 0
    try {
      size = statSync(this.currentFile).size
    } catch {
      return
    }
    if (size < this.offset) {
      // Truncated / replaced: start over
      this.offset = 0
      this.resetText()
      this.firstRead = true
      this.opts.parser.reset(true)
    }
    if (size === this.offset) return
    const len = size - this.offset
    const buf = Buffer.allocUnsafe(len)
    let fd: number | null = null
    let got = 0
    try {
      fd = openSync(this.currentFile, 'r')
      got = readSync(fd, buf, 0, len, this.offset)
    } catch {
      return
    } finally {
      if (fd != null) closeSync(fd)
    }
    if (got <= 0) return
    this.offset += got
    // StringDecoder holds back a trailing partial multi-byte character until the next read
    const text = this.pending + this.decoder.write(got === len ? buf : buf.subarray(0, got))
    const lines = text.split('\n')
    this.pending = lines.pop() || '' // last line may be half-written
    if (lines.length) {
      // First read of a file = replaying what was already written: history, must not trigger anything
      this.catchUp = this.firstRead
      this.opts.parser.feed(lines)
      this.catchUp = false
    }
    if (this.firstRead) {
      this.firstRead = false
      this.opts.onCatchUpDone?.()
    }
  }
}
