// Player marks
import type { MarkKind, PlayerMark } from '@shared/ipc'
import type { Db } from './db'

interface MarkRow {
  pid: string
  name: string
  kind: string
  note: string
  at: number
  updated_at: number
  source: string | null
}

const KINDS: MarkKind[] = ['cheater', 'suspicious']
const isKind = (k: unknown): k is MarkKind => KINDS.includes(k as MarkKind)

const toMark = (r: MarkRow): PlayerMark => ({
  pid: r.pid,
  name: r.name || '',
  kind: isKind(r.kind) ? r.kind : 'suspicious',
  note: r.note || '',
  at: r.at,
  updatedAt: r.updated_at,
  ...(r.source ? { source: r.source } : {})
})

/** Shared-file format: { app, version, exported, marks: [{ pid, name, kind, note, at }] } */
export interface MarkFile {
  app: 'BA Scout'
  version: 1
  exported: number
  marks: { pid: string; name: string; kind: MarkKind; note: string; at: number }[]
}

export class MarkStore {
  private cache: Map<string, PlayerMark> | null = null

  constructor(private db: Db) {}

  private load(): Map<string, PlayerMark> {
    if (!this.cache) {
      this.cache = new Map(this.db.all<MarkRow>('SELECT pid, name, kind, note, at, updated_at, source FROM mark').map((r) => [r.pid, toMark(r)]))
    }
    return this.cache
  }

  get(pid: string): PlayerMark | null {
    return this.load().get(String(pid)) || null
  }

  list(): PlayerMark[] {
    return [...this.load().values()].sort((a, b) => b.updatedAt - a.updatedAt)
  }

  /** kind null removes the mark */
  set(pid: string, name: string, kind: MarkKind | null, note = ''): PlayerMark | null {
    pid = String(pid)
    const prev = this.get(pid)
    if (!kind) {
      this.db.run('DELETE FROM mark WHERE pid = ?', [pid])
      this.load().delete(pid)
      return null
    }
    if (!isKind(kind)) throw new Error('Unknown mark: ' + String(kind))
    const now = Date.now()
    const m: PlayerMark = {
      pid,
      name: String(name || prev?.name || ''),
      kind,
      note: String(note ?? '').slice(0, 500),
      at: prev?.at ?? now,
      updatedAt: now
      // Editing an imported mark makes it yours
    }
    this.db.run('INSERT OR REPLACE INTO mark (pid, name, kind, note, at, updated_at, source) VALUES (?, ?, ?, ?, ?, ?, NULL)', [
      m.pid,
      m.name,
      m.kind,
      m.note,
      m.at,
      m.updatedAt
    ])
    this.load().set(pid, m)
    return m
  }

  /** Keep the stored name current when a marked player shows up under a new name */
  seen(pid: string, name: string): void {
    const m = this.get(pid)
    if (!m || !name || m.name === name) return
    m.name = name
    this.db.run('UPDATE mark SET name = ? WHERE pid = ?', [name, pid])
  }

  toFile(): MarkFile {
    return {
      app: 'BA Scout',
      version: 1,
      exported: Date.now(),
      marks: this.list().map((m) => ({ pid: m.pid, name: m.name, kind: m.kind, note: m.note, at: m.at }))
    }
  }

  /** Add marks from a shared file */
  importFile(data: unknown, source: string): { added: number; skipped: number } {
    const list = (data as Partial<MarkFile>)?.marks
    if ((data as Partial<MarkFile>)?.app !== 'BA Scout' || !Array.isArray(list)) throw new Error("That isn't a BA Scout marks file.")
    let added = 0
    let skipped = 0
    for (const e of list) {
      const pid = String(e?.pid ?? '')
      if (!/^\d+$/.test(pid) || !isKind(e?.kind) || this.get(pid)) {
        skipped++
        continue
      }
      const at = Number(e.at) || Date.now()
      const m: PlayerMark = { pid, name: String(e.name || '').slice(0, 64), kind: e.kind, note: String(e.note || '').slice(0, 500), at, updatedAt: Date.now(), source }
      this.db.run('INSERT INTO mark (pid, name, kind, note, at, updated_at, source) VALUES (?, ?, ?, ?, ?, ?, ?)', [m.pid, m.name, m.kind, m.note, m.at, m.updatedAt, source])
      this.load().set(pid, m)
      added++
    }
    return { added, skipped }
  }
}
