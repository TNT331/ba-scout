// Updater, pure part: version compare, update.json checks, red/yellow rule, notes (no Electron, no fs)
import type { UpdateLevel, UpdateNote } from '@shared/ipc'

export const RELEASES_REPO = 'TNT331/ba-scout-releases'
export const RELEASES_PAGE = `https://github.com/${RELEASES_REPO}/releases`
export const MANIFEST_URL = `https://github.com/${RELEASES_REPO}/releases/latest/download/update.json`
/** Nightly test builds: a pre-release under one fixed tag on the code project, replaced on every build (dev mode only) */
export const NIGHTLY_REPO = 'TNT331/ba-scout'
export const NIGHTLY_TAG = 'nightly'
export const NIGHTLY_MANIFEST_URL = `https://github.com/${NIGHTLY_REPO}/releases/download/${NIGHTLY_TAG}/update.json`
export type UpdateSource = 'official' | 'nightly'
/** The zip's file name, as the release step writes it */
export const ZIP_NAME_RE = /^BA-Scout-Portable-[0-9.]+\.zip$/

const VERSION_RE = /^\d{1,6}(\.\d{1,6}){0,3}$/

export function isVersion(v: unknown): v is string {
  return typeof v === 'string' && VERSION_RE.test(v)
}

/**
 * Number by number: 3.10.0 > 3.9.0; missing parts count as 0 (3.1 == 3.1.0). Invalid versions sort lowest.
 * A 4th number is a nightly test build of the version before it: 3.33.0.14 comes before 3.33.0 itself
 * (and after 3.32.x), and nightlies of one version count up: 3.33.0.14 < 3.33.0.15.
 */
export function compareVersions(a: string, b: string): number {
  const okA = isVersion(a)
  const okB = isVersion(b)
  if (!okA || !okB) return okA === okB ? 0 : okA ? 1 : -1
  const pa = a.split('.').map(Number)
  const pb = b.split('.').map(Number)
  for (let i = 0; i < 3; i++) {
    const d = (pa[i] || 0) - (pb[i] || 0)
    if (d) return d < 0 ? -1 : 1
  }
  const na = pa.length > 3 ? pa[3] : null
  const nb = pb.length > 3 ? pb[3] : null
  if (na === nb) return 0
  if (na == null) return 1
  if (nb == null) return -1
  return na < nb ? -1 : 1
}

/** A nightly test build (4 numbers) */
export function isNightly(v: string): boolean {
  return isVersion(v) && v.split('.').length > 3
}

/** The release's download link, always built here (never a link from update.json) */
export function zipUrl(version: string, name: string, source: UpdateSource = 'official'): string {
  if (!isVersion(version) || !ZIP_NAME_RE.test(name)) throw new Error('bad zip name')
  if (source === 'nightly') return `https://github.com/${NIGHTLY_REPO}/releases/download/${NIGHTLY_TAG}/${name}`
  return `https://github.com/${RELEASES_REPO}/releases/download/v${version}/${name}`
}

export interface Manifest {
  version: string
  level: UpdateLevel
  lastMajor: string | null
  minVersion: string | null
  date: number | null
  notes: string[]
  notesJa: string[] | null
  history: { version: string; level: UpdateLevel; date: number | null; notes: string[]; notesJa: string[] | null }[]
  /** sha256 null = missing or not 64 hex (refused at download: noHash) */
  zip: { name: string; size: number; sha256: string | null }
  /** Where it came from (set by the updater, not read from the file) */
  source?: UpdateSource
}

/** This version's own notes, from the latest release or its history (null: not listed) */
export function notesOf(m: Manifest, v: string): UpdateNote | null {
  const all = [{ version: m.version, level: m.level, date: m.date, notes: m.notes, notesJa: m.notesJa }, ...m.history]
  const e = all.find((x) => compareVersions(x.version, v) === 0)
  return e ? { version: e.version, level: e.level, date: e.date, text: e.notes, ...(e.notesJa ? { ja: e.notesJa } : {}) } : null
}

const MAX_LINES = 200
const MAX_LINE = 1000

function lines(v: unknown): string[] {
  if (typeof v === 'string') v = v.split(/\r?\n/)
  if (!Array.isArray(v)) return []
  return v
    .filter((x): x is string => typeof x === 'string')
    .slice(0, MAX_LINES)
    .map((x) => x.slice(0, MAX_LINE))
}
function linesOrNull(v: unknown): string[] | null {
  const l = lines(v)
  return l.length ? l : null
}
function level(v: unknown): UpdateLevel {
  return v === 'major' ? 'major' : 'minor'
}
function date(v: unknown): number | null {
  if (typeof v !== 'string' && typeof v !== 'number') return null
  const t = new Date(v).getTime()
  return Number.isFinite(t) ? t : null
}

/** Checks update.json. Throws (with a short reason) if it can't be used. Any url field is ignored. */
export function parseManifest(raw: unknown): Manifest {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('not an object')
  const o = raw as Record<string, unknown>
  if (o.format != null && !(typeof o.format === 'number' && o.format >= 1)) throw new Error('unknown format')
  if (!isVersion(o.version)) throw new Error('bad version')
  const z = o.zip as Record<string, unknown> | undefined
  if (!z || typeof z !== 'object') throw new Error('no zip')
  if (typeof z.name !== 'string' || !ZIP_NAME_RE.test(z.name)) throw new Error('bad zip name')
  const size = Number(z.size)
  if (!Number.isInteger(size) || size <= 0 || size > 2 * 1024 ** 3) throw new Error('bad zip size')
  const sha = typeof z.sha256 === 'string' && /^[0-9a-f]{64}$/i.test(z.sha256) ? z.sha256.toLowerCase() : null
  const history: Manifest['history'] = []
  if (Array.isArray(o.history)) {
    for (const h of o.history.slice(0, 10)) {
      if (!h || typeof h !== 'object') continue
      const e = h as Record<string, unknown>
      if (!isVersion(e.version)) continue
      history.push({ version: e.version, level: level(e.level), date: date(e.date), notes: lines(e.notes), notesJa: linesOrNull(e.notesJa) })
    }
  }
  return {
    version: o.version,
    level: level(o.level),
    lastMajor: isVersion(o.lastMajor) ? o.lastMajor : null,
    minVersion: isVersion(o.minVersion) ? o.minVersion : null,
    date: date(o.date),
    notes: lines(o.notes),
    notesJa: linesOrNull(o.notesJa),
    history,
    zip: { name: z.name, size, sha256: sha }
  }
}

/** Red if this release is major or you're older than the last major one, else yellow */
export function levelFor(m: Manifest, installed: string): UpdateLevel {
  return m.level === 'major' || (m.lastMajor != null && compareVersions(installed, m.lastMajor) < 0) ? 'major' : 'minor'
}

/** Notes of every version newer than the installed one (up to the latest), newest first */
export function notesFor(m: Manifest, installed: string): UpdateNote[] {
  const all = [{ version: m.version, level: m.level, date: m.date, notes: m.notes, notesJa: m.notesJa }, ...m.history]
  const seen = new Set<string>()
  const out: UpdateNote[] = []
  for (const e of all) {
    if (compareVersions(e.version, installed) <= 0 || compareVersions(e.version, m.version) > 0) continue
    const key = e.version.split('.').map(Number).join('.')
    if (seen.has(key)) continue
    seen.add(key)
    out.push({ version: e.version, level: e.level, date: e.date, text: e.notes, ...(e.notesJa ? { ja: e.notesJa } : {}) })
  }
  return out.sort((a, b) => compareVersions(b.version, a.version))
}

/** Installed version is below the release's minVersion: no in-app install */
export function belowMin(m: Manifest, installed: string): boolean {
  return m.minVersion != null && compareVersions(installed, m.minVersion) < 0
}
