// Local database (SQLite via WASM — no native build step)
import { Database } from 'node-sqlite3-wasm'
import { copyFileSync, existsSync } from 'node:fs'

export interface Row {
  [k: string]: unknown
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT);

-- Your own matches. raw = /api/match JSON (kept so the skill score can use full data)
CREATE TABLE IF NOT EXISTS match (
  fid TEXT PRIMARY KEY,
  map_id INTEGER, start_time INTEGER, duration_sec INTEGER,
  winner_team INTEGER, rated INTEGER, end_reason INTEGER,
  raw TEXT, fetched_at INTEGER
);

CREATE TABLE IF NOT EXISTS match_player (
  fid TEXT, pid TEXT, name TEXT, team INTEGER,
  elo_before REAL, elo_after REAL,
  score REAL, mark TEXT, titles TEXT,
  d REAL, l REAL, kills INTEGER, deaths INTEGER, dmg REAL,
  spent REAL, afk INTEGER,
  PRIMARY KEY (fid, pid)
);
CREATE INDEX IF NOT EXISTS ix_mp_pid ON match_player (pid);

-- Other people's matches pulled for the skill score (raw only)
CREATE TABLE IF NOT EXISTS sample_match (fid TEXT PRIMARY KEY, raw TEXT, fetched_at INTEGER);
CREATE INDEX IF NOT EXISTS ix_sample_at ON sample_match (fetched_at);

CREATE TABLE IF NOT EXISTS player (
  pid TEXT PRIMARY KEY, name TEXT, names TEXT,
  first_seen INTEGER, last_seen INTEGER, banned INTEGER DEFAULT 0, ban_seen_at INTEGER
);

-- Encounters: same team or against you, and whether you won
CREATE TABLE IF NOT EXISTS encounter (
  fid TEXT, pid TEXT, local_id TEXT, same_team INTEGER, won INTEGER, at INTEGER,
  PRIMARY KEY (fid, pid, local_id)
);
CREATE INDEX IF NOT EXISTS ix_enc_pid ON encounter (pid);

CREATE TABLE IF NOT EXISTS elo_snapshot (
  pid TEXT, at INTEGER, elo REAL, source TEXT,
  PRIMARY KEY (pid, at)
);

-- Computed player cards (player + match): opening one later reads this, no request
CREATE TABLE IF NOT EXISTS card (
  pid TEXT, fid TEXT, at INTEGER, json TEXT,
  PRIMARY KEY (pid, fid)
);

CREATE TABLE IF NOT EXISTS api_cache (k TEXT PRIMARY KEY, at INTEGER, json TEXT);

-- Levels seen in name searches / player info (so a player seen again soon needs no search)
CREATE TABLE IF NOT EXISTS player_level (pid TEXT PRIMARY KEY, level INTEGER, at INTEGER);

-- Your cheater / suspicious marks, by BATRACE id
CREATE TABLE IF NOT EXISTS mark (
  pid TEXT PRIMARY KEY, name TEXT, kind TEXT, note TEXT, at INTEGER, updated_at INTEGER, source TEXT
);
`

/** First launch only: if the old app's database exists, start from a copy of it so "played with before" history and cached lookups carry over */
export function seedFromLegacy(file: string, legacyFile: string): boolean {
  if (existsSync(file) || !existsSync(legacyFile)) return false
  try {
    copyFileSync(legacyFile, file)
    if (existsSync(legacyFile + '-wal')) copyFileSync(legacyFile + '-wal', file + '-wal')
    return true
  } catch {
    return false
  }
}

/** Parsed api_cache entries kept in memory */
const MEMO_MAX = 400
/** Stored full games (sample_match) older than this are deleted */
const SAMPLE_MAX_AGE_MS = 30 * 24 * 3600 * 1000
/** VACUUM (startup only) when this much is free inside the file, at most once a week */
const VACUUM_MIN_FREE_BYTES = 100 * 1024 * 1024
const VACUUM_EVERY_MS = 7 * 24 * 3600 * 1000

export class Db {
  private db: Database

  constructor(file: string) {
    this.db = new Database(file)
    this.db.run('PRAGMA journal_mode = WAL')
    this.db.run('PRAGMA synchronous = NORMAL')
    for (const stmt of SCHEMA.split(';')) {
      const s = stmt.trim()
      if (s) this.db.run(s)
    }
    const cols = new Set(this.all<{ name: string }>('PRAGMA table_info(match_player)').map((c) => c.name))
    if (!cols.has('rating')) this.db.run('ALTER TABLE match_player ADD COLUMN rating REAL')
    if (!cols.has('rating_mark')) this.db.run('ALTER TABLE match_player ADD COLUMN rating_mark TEXT')
    this.prune()
  }

  /** Startup tidy-up: full matches used to be stored twice (api_cache and sample_match); the api_cache copies go (once) */
  private prune(): void {
    try {
      if (!this.meta('pruned:matchCache')) {
        this.run("DELETE FROM api_cache WHERE k LIKE 'match:%'")
        this.setMeta('pruned:matchCache', String(Date.now()))
      }
      this.run('DELETE FROM api_cache WHERE at < ?', [Date.now() - 14 * 24 * 3600 * 1000])
    } catch {
      /* not critical */
    }
  }

  /** Startup only: shrink the file when at least 100 MB is free inside it, at most once a week; null if skipped */
  vacuumIfWorth(): { freedMb: number; ms: number } | null {
    try {
      const pages = this.get<{ freelist_count: number }>('PRAGMA freelist_count')?.freelist_count || 0
      const size = this.get<{ page_size: number }>('PRAGMA page_size')?.page_size || 4096
      const freed = pages * size
      const last = Number(this.meta('vacuum:at')) || 0
      if (freed < VACUUM_MIN_FREE_BYTES || Date.now() - last < VACUUM_EVERY_MS) return null
      const t0 = Date.now()
      this.run('VACUUM')
      this.setMeta('vacuum:at', String(Date.now()))
      return { freedMb: Math.round(freed / 1048576), ms: Date.now() - t0 }
    } catch {
      return null
    }
  }

  /** Other people's full games stored more than 30 days ago go (pulled again if needed); returns how many */
  pruneSamples(maxAgeMs = SAMPLE_MAX_AGE_MS): number {
    try {
      const cut = Date.now() - maxAgeMs
      const n = this.get<{ n: number }>('SELECT COUNT(*) AS n FROM sample_match WHERE fetched_at < ?', [cut])?.n || 0
      if (n) this.run('DELETE FROM sample_match WHERE fetched_at < ?', [cut])
      return n
    } catch {
      return 0
    }
  }

  close(): void {
    try {
      this.db.close()
    } catch {
      /* already closed */
    }
  }

  run(sql: string, params?: unknown[]): void {
    this.db.run(sql, params as never)
  }
  all<T = Row>(sql: string, params?: unknown[]): T[] {
    return this.db.all(sql, params as never) as T[]
  }
  get<T = Row>(sql: string, params?: unknown[]): T | undefined {
    return this.db.get(sql, params as never) as T | undefined
  }
  tx<T>(fn: () => T): T {
    this.db.run('BEGIN')
    try {
      const r = fn()
      this.db.run('COMMIT')
      return r
    } catch (e) {
      this.db.run('ROLLBACK')
      throw e
    }
  }

  // API cache
  private memo = new Map<string, { at: number; value: unknown }>()
  private remember(key: string, at: number, value: unknown): void {
    this.memo.delete(key)
    this.memo.set(key, { at, value })
    if (this.memo.size > MEMO_MAX) this.memo.delete(this.memo.keys().next().value as string)
  }
  private cacheEntry<T>(key: string): { at: number; value: T } | null {
    const m = this.memo.get(key)
    if (m) {
      this.remember(key, m.at, m.value)
      return m as { at: number; value: T }
    }
    const row = this.get<{ at: number; json: string }>('SELECT at, json FROM api_cache WHERE k = ?', [key])
    if (!row) return null
    try {
      const value = JSON.parse(row.json) as T
      this.remember(key, row.at, value)
      return { at: row.at, value }
    } catch {
      return null
    }
  }
  cacheGet<T>(key: string, ttlMs: number): T | null {
    const e = this.cacheEntry<T>(key)
    return e && Date.now() - e.at <= ttlMs ? e.value : null
  }
  /** Ignore expiry (fallback when a request fails) */
  cacheStale<T>(key: string): T | null {
    return this.cacheEntry<T>(key)?.value ?? null
  }
  cacheSet(key: string, value: unknown): void {
    const at = Date.now()
    this.run('INSERT OR REPLACE INTO api_cache (k, at, json) VALUES (?, ?, ?)', [key, at, JSON.stringify(value)])
    this.remember(key, at, value)
  }

  meta(k: string): string | null {
    return this.get<{ v: string }>('SELECT v FROM meta WHERE k = ?', [k])?.v ?? null
  }
  setMeta(k: string, v: string): void {
    this.run('INSERT OR REPLACE INTO meta (k, v) VALUES (?, ?)', [k, v])
  }
}
