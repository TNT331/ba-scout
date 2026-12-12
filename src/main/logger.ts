// Log file
import { appendFileSync, mkdirSync, readdirSync, statSync, unlinkSync } from 'node:fs'
import { join } from 'node:path'

export type Level = 'INFO' | 'WARN' | 'ERROR'

const KEEP = 8
const MAX_BYTES = 8 * 1024 * 1024

let file: string | null = null
let dir: string | null = null
let bytes = 0
/** "seen once" keys so repeated problems (same missing field for every player) log once per session */
const once = new Set<string>()

export function initLog(userData: string): string {
  dir = join(userData, 'logs')
  mkdirSync(dir, { recursive: true })
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)
  file = join(dir, `ba-scout-${stamp}.log`)
  try {
    const old = readdirSync(dir)
      .filter((f) => /^ba-scout-.*\.log$/.test(f))
      .map((f) => ({ f, t: statSync(join(dir as string, f)).mtimeMs }))
      .sort((a, b) => b.t - a.t)
    for (const o of old.slice(KEEP - 1)) unlinkSync(join(dir, o.f))
  } catch {
    /* can't tidy: not important */
  }
  return file
}

export function logDir(): string | null {
  return dir
}

export function log(level: Level, area: string, msg: string, data?: unknown): void {
  const line =
    `${new Date().toISOString()} ${level.padEnd(5)} ${area.padEnd(8)} ${msg}` +
    (data === undefined ? '' : ' ' + safeJson(data)) +
    '\n'
  if (level !== 'INFO') console.warn(line.trim())
  if (!file || bytes > MAX_BYTES) return
  try {
    appendFileSync(file, line, 'utf8')
    bytes += line.length
  } catch {
    /* disk full / locked: drop the line */
  }
}

/** Log something only the first time this key is seen in the session */
export function logOnce(key: string, level: Level, area: string, msg: string, data?: unknown): void {
  if (once.has(key)) return
  once.add(key)
  log(level, area, msg, data)
}

function safeJson(v: unknown): string {
  try {
    const s = JSON.stringify(v)
    return s.length > 2000 ? s.slice(0, 2000) + '…' : s
  } catch {
    return String(v)
  }
}
