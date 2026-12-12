// Your matches → "played with before"
import { isRated, teamOf } from '@shared/dragon'
import type { LogMatch } from '@shared/log'
import { num, type MatchInfo, type PlayerData } from '@shared/types/batrace'
import type { BatraceClient } from './batrace'
import type { Db } from './db'
import type { Tracker } from './tracker'
import { learnLogMap } from './players'

const hasRating = (p: PlayerData): boolean => typeof p.OldRating === 'number' && typeof p.NewRating === 'number'

/** Winning team from rating changes (the winner's rating always goes up) */
function winnerOf(players: PlayerData[]): number | null {
  const rated = players.find((p) => isRated(p))
  if (!rated) return null
  return (rated.NewRating as number) > (rated.OldRating as number) ? teamOf(rated) : 1 - teamOf(rated)
}

export class MatchSync {
  private timer: NodeJS.Timeout | null = null

  constructor(
    private client: BatraceClient,
    private db: Db,
    private tracker: Tracker,
    private localIds: () => string[]
  ) {}

  start(everyMs = 3600 * 1000): void {
    this.stop()
    this.timer = setInterval(() => void this.run().catch(() => undefined), everyMs)
  }
  stop(): void {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
  }

  /** A match just ended: record it from the log now, fill in the result later */
  recordFromLog(m: LogMatch, onDone?: () => void): void {
    const ids = this.localIds()
    const teamNum = (t: string | null): number | null => (t === 'Alpha' ? 0 : t === 'Bravo' ? 1 : null)
    const fid = m.fid
    if (fid) {
      try {
        this.tracker.recordMatch(
          fid,
          m.players.map((p) => ({ id: p.id, name: p.name, team: teamNum(p.team) })),
          null,
          ids
        )
        onDone?.()
      } catch {
        /* ignore */
      }
      // BATRACE publishes a match ~90 s after it ends
      const tryFetch = async (attempt: number): Promise<void> => {
        try {
          const res = await this.client.matchById(fid)
          const mi = res?.matchInfo
          if (mi?.Data && Object.keys(mi.Data).length) {
            learnLogMap(m.map, mi.MapId)
            this.save(fid, mi, this.localIds(), true)
            onDone?.()
            return
          }
        } catch {
          /* not published yet */
        }
        if (attempt < 3) setTimeout(() => void tryFetch(attempt + 1), 3 * 60 * 1000)
      }
      setTimeout(() => void tryFetch(1), 2 * 60 * 1000)
    }
  }

  /** @returns matches newly stored */
  async run(): Promise<number> {
    const ids = this.localIds()
    let added = 0
    for (const id of ids) {
      let res
      try {
        res = await this.client.playerMatchesRecent(id, 10)
      } catch {
        continue
      }
      for (const entry of res?.matches || []) {
        const fid = String(entry.matchId ?? '')
        const mi = entry.data as MatchInfo | undefined
        if (!fid || !mi?.Data) continue
        if (this.db.get('SELECT fid FROM match WHERE fid = ? AND winner_team IS NOT NULL', [fid])) continue
        if (this.save(fid, mi, ids, false)) added++
      }
    }
    return added
  }

  /** Store a match + its players + encounters */
  save(fid: string, mi: MatchInfo, localIds: string[], withRaw: boolean): boolean {
    const all = Object.values(mi.Data || {}).filter((p) => teamOf(p) === 0 || teamOf(p) === 1)
    if (!all.length) return false
    const winnerTeam = winnerOf(all)
    const dur = num(mi.TotalPlayTimeInSec) || null
    const start = num(mi.StartTime) * 1000 || (num(mi.EndTime) && dur ? (num(mi.EndTime) - dur) * 1000 : null)
    try {
      this.db.tx(() => {
        this.db.run(
          // Upsert: a save without raw (hourly run) keeps full data stored earlier, e.g. of an unrated game (F15)
          `INSERT INTO match (fid, map_id, start_time, duration_sec, winner_team, rated, end_reason, raw, fetched_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(fid) DO UPDATE SET map_id = excluded.map_id, start_time = excluded.start_time,
             duration_sec = excluded.duration_sec, winner_team = excluded.winner_team, rated = excluded.rated,
             end_reason = excluded.end_reason, raw = COALESCE(excluded.raw, match.raw), fetched_at = excluded.fetched_at`,
          [fid, mi.MapId ?? null, start, dur, winnerTeam, winnerTeam != null ? 1 : 0, mi.EndMatchReason ?? null, withRaw ? JSON.stringify(mi) : null, Date.now()]
        )
        for (const p of all) {
          this.db.run(
            `INSERT OR REPLACE INTO match_player
             (fid, pid, name, team, elo_before, elo_after, score, mark, titles, d, l, kills, deaths, dmg, spent, afk)
             VALUES (?, ?, ?, ?, ?, ?, NULL, NULL, NULL, ?, ?, ?, ?, ?, NULL, 0)`,
            [
              fid,
              String(p.Id),
              p.Name || '',
              teamOf(p),
              hasRating(p) ? p.OldRating : null,
              hasRating(p) ? p.NewRating : null,
              num(p.DestructionScore),
              num(p.LossesScore),
              num(p.Destruction),
              num(p.Losses),
              num(p.DamageDealt)
            ]
          )
        }
      })
      this.tracker.recordMatch(
        fid,
        all.map((p) => ({ id: String(p.Id), name: p.Name || '', team: teamOf(p) })),
        winnerTeam,
        localIds
      )
      return true
    } catch {
      return false
    }
  }
}
