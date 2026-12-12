// Updater: what happens at start. --update-from (the helper started this new version) / --update-failed
// (the helper put the old version back), the pid and ok files, and cleaning up _update\.
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { readdir, readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import type { UpdateLevel, UpdateNote } from '@shared/ipc'
import { compareVersions, isVersion } from './version'

export const UPDATE_DIR = '_update'
/** A helper whose script is younger than this and hasn't written swap.done may still be running */
const HELPER_MAX_MS = 10 * 60 * 1000
const DONE_WAIT_MS = 30 * 1000

export const updateDir = (appDir: string): string => join(appDir, UPDATE_DIR)

/** Written once the new version is unpacked in _update\new (survives a restart of the app: Q7) */
export interface ReadyInfo {
  version: string
  level: UpdateLevel
  notes: UpdateNote[]
  size: number | null
  from: string
  at: number
}
/** A downloaded zip whose size and sha256 matched (reused by a retry) */
export interface VerifiedInfo {
  version: string
  name: string
  size: number
  sha256: string
}

export interface Boot {
  appDir: string
  current: string
  /** Started by the helper as the new version */
  from: string | null
  /** Started by the helper after it put this (old) version back */
  failed: { reason: string; to: string } | null
  /** What was being installed (ready.json at start), for the "Updated to" notes */
  installed: ReadyInfo | null
}

function argValue(argv: string[], name: string): string | null {
  const a = argv.find((x) => x.startsWith(`--${name}=`))
  return a ? a.slice(name.length + 3) : null
}

export function readJson<T>(file: string): T | null {
  try {
    return JSON.parse(readFileSync(file, 'utf8')) as T
  } catch {
    return null
  }
}

/** Right after the single-instance lock: read the flags, and (new version) write our pid for the helper */
export function readBoot(argv: string[], appDir: string, current: string): Boot {
  const u = updateDir(appDir)
  const fromArg = argValue(argv, 'update-from')
  const from = isVersion(fromArg) ? fromArg : null
  const reason = argValue(argv, 'update-failed')
  const toArg = argValue(argv, 'update-to')
  const failed = reason && /^[a-z]{1,20}$/.test(reason) ? { reason, to: isVersion(toArg) ? toArg : '' } : null
  if (from) {
    try {
      mkdirSync(u, { recursive: true })
      writeFileSync(join(u, 'pid'), String(process.pid))
    } catch {
      /* can't write: the helper waits for ok and rolls back after 90 s */
    }
  }
  const ready = readJson<ReadyInfo>(join(u, 'ready.json'))
  return { appDir, current, from, failed, installed: ready && isVersion(ready.version) ? ready : null }
}

/** The new version is healthy (window shown + 15 s without a crash): tell the helper */
export function writeOk(appDir: string): void {
  try {
    writeFileSync(join(updateDir(appDir), 'ok'), String(Date.now()))
  } catch {
    /* helper rolls back after its timeout */
  }
}

/** A helper may still be working in _update (don't delete it under its feet) */
export function helperRunning(appDir: string, now = Date.now()): boolean {
  const u = updateDir(appDir)
  try {
    if (!existsSync(join(u, 'swap.ps1')) || existsSync(join(u, 'swap.done'))) return false
    return now - statSync(join(u, 'swap.ps1')).mtimeMs < HELPER_MAX_MS
  } catch {
    return false
  }
}

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

/** Wait (max 30 s) for the helper to write swap.done, then return its log lines */
export async function helperLog(appDir: string, waitMs = DONE_WAIT_MS): Promise<string[]> {
  const u = updateDir(appDir)
  if (!existsSync(join(u, 'swap.ps1'))) return []
  const t0 = Date.now()
  while (!existsSync(join(u, 'swap.done')) && Date.now() - t0 < waitMs) await sleep(500)
  // Let the helper write its last line and exit
  await sleep(500)
  try {
    return (await readFile(join(u, 'swap.log'), 'latin1'))
      .split(/\r?\n/)
      .filter((l) => l.trim())
      .slice(-100)
  } catch {
    return []
  }
}

/** Unpacked update still usable: newer than us and new\BA Scout.exe there */
export function readyUsable(appDir: string, current: string): ReadyInfo | null {
  const u = updateDir(appDir)
  const r = readJson<ReadyInfo>(join(u, 'ready.json'))
  if (!r || !isVersion(r.version) || compareVersions(r.version, current) <= 0) return null
  return existsSync(join(u, 'new', 'BA Scout.exe')) ? r : null
}

/** Verified zip still usable (newer than us, file there with the right size) */
export function verifiedUsable(appDir: string, current: string): VerifiedInfo | null {
  const u = updateDir(appDir)
  const v = readJson<VerifiedInfo>(join(u, 'verified.json'))
  if (!v || !isVersion(v.version) || compareVersions(v.version, current) <= 0 || !/^BA-Scout-Portable-[0-9.]+\.zip$/.test(v.name)) return null
  try {
    return statSync(join(u, v.name)).size === v.size ? v : null
  } catch {
    return null
  }
}

/**
 * Delete what's no longer needed in _update. Kept: an unpacked newer version (ready.json + new\) unless
 * `dropReady`, and a verified newer zip (verified.json + zip). Never runs while a helper may be working.
 */
export async function cleanup(appDir: string, current: string, opts: { dropReady?: boolean } = {}): Promise<string[]> {
  const u = updateDir(appDir)
  if (!existsSync(u) || helperRunning(appDir)) return []
  const keep = new Set<string>()
  if (!opts.dropReady && readyUsable(appDir, current)) keep.add('ready.json').add('new')
  const v = verifiedUsable(appDir, current)
  if (v) keep.add('verified.json').add(v.name)
  const removed: string[] = []
  let names: string[] = []
  try {
    names = await readdir(u)
  } catch {
    return []
  }
  for (const n of names) {
    if (keep.has(n)) continue
    try {
      await rm(join(u, n), { recursive: true, force: true, maxRetries: 3, retryDelay: 500 })
      removed.push(n)
    } catch {
      /* locked: next start */
    }
  }
  if (!keep.size) {
    try {
      await rm(u, { recursive: true, force: true, maxRetries: 3, retryDelay: 500 })
    } catch {
      /* next start */
    }
  }
  return removed
}
