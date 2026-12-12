// "Played with before"
import type { Met } from '@shared/ipc'
import type { Db } from './db'

export class Tracker {
  constructor(private db: Db) {}

  /** Record a match */
  recordMatch(
    fid: string,
    players: { id: string; name: string; team: number | null }[],
    winnerTeam: number | null,
    localIds: string[]
  ): void {
    const locals = players.filter((p) => localIds.includes(p.id) && p.team != null)
    if (!locals.length) return
    const at = Date.now()
    for (const me of locals) {
      const won = winnerTeam == null ? null : winnerTeam === me.team
      for (const p of players) {
        if (p.id === me.id || p.team == null) continue
        const prev = this.db.get<{ won: number | null; at: number }>(
          'SELECT won, at FROM encounter WHERE fid = ? AND pid = ? AND local_id = ?',
          [fid, p.id, me.id]
        )
        // Don't erase a known result with "unknown"
        const wonVal = won == null ? (prev?.won ?? null) : won ? 1 : 0
        this.db.run(
          'INSERT OR REPLACE INTO encounter (fid, pid, local_id, same_team, won, at) VALUES (?, ?, ?, ?, ?, ?)',
          [fid, p.id, me.id, p.team === me.team ? 1 : 0, wonVal, prev?.at ?? at]
        )
        this.touchPlayer(p.id, p.name, at)
      }
    }
  }

  /** Remember a name (and add it to the list if they've renamed) */
  private touchPlayer(pid: string, name: string, at: number): void {
    const row = this.db.get<{ names: string }>('SELECT names FROM player WHERE pid = ?', [pid])
    if (!row) {
      this.db.run('INSERT INTO player (pid, name, names, first_seen, last_seen) VALUES (?, ?, ?, ?, ?)', [
        pid,
        name,
        JSON.stringify(name ? [name] : []),
        at,
        at
      ])
      return
    }
    let names: string[] = []
    try {
      names = JSON.parse(row.names || '[]') as string[]
    } catch {
      names = []
    }
    if (name && !names.includes(name)) names.push(name)
    this.db.run('UPDATE player SET name = CASE WHEN ? <> \'\' THEN ? ELSE name END, names = ?, last_seen = ? WHERE pid = ?', [
      name,
      name,
      JSON.stringify(names),
      at,
      pid
    ])
  }

  /** Your history with this player */
  met(pid: string): Met | null {
    const rows = this.db.all<{ same_team: number; won: number | null; at: number }>(
      'SELECT same_team, won, at FROM encounter WHERE pid = ?',
      [pid]
    )
    if (!rows.length) return null
    const p = this.db.get<{ name: string; names: string }>('SELECT name, names FROM player WHERE pid = ?', [pid])
    const withRows = rows.filter((r) => r.same_team === 1)
    const vsRows = rows.filter((r) => r.same_team === 0)
    let names: string[] = []
    try {
      names = JSON.parse(p?.names || '[]') as string[]
    } catch {
      names = p?.name ? [p.name] : []
    }
    const times = rows.map((r) => r.at).filter(Boolean)
    return {
      pid,
      name: p?.name || '',
      matches: rows.length,
      together: withRows.length,
      against: vsRows.length,
      withWin: withRows.filter((r) => r.won === 1).length,
      withLose: withRows.filter((r) => r.won === 0).length,
      vsWin: vsRows.filter((r) => r.won === 1).length,
      vsLose: vsRows.filter((r) => r.won === 0).length,
      firstSeen: times.length ? Math.min(...times) : null,
      lastSeen: times.length ? Math.max(...times) : null,
      names
    }
  }
}
