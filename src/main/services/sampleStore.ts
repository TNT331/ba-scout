// Matches we hold full raw data for: your own (match table) and other people's (sample_match table)
import type { MatchInfo } from '@shared/types/batrace'
import type { BatraceClient } from './batrace'
import type { Db } from './db'

/** Parsed full matches kept in memory (~0.2 MB each) */
const MEMO_MAX = 300
const memo = new Map<string, MatchInfo>()

/** Put a parsed match at the front of the memory cache */
export function rememberMatch(fid: string, mi: MatchInfo): void {
  memo.delete(fid)
  memo.set(fid, mi)
  if (memo.size > MEMO_MAX) memo.delete(memo.keys().next().value as string)
}

/** fid → raw match data, for whichever of these fids we have stored */
export function storedRaw(db: Db, fids: string[]): Record<string, MatchInfo> {
  const out: Record<string, MatchInfo> = {}
  const ids = [...new Set(fids.filter(Boolean))]
  const missing: string[] = []
  for (const id of ids) {
    const m = memo.get(id)
    if (m) {
      out[id] = m
      rememberMatch(id, m)
    } else missing.push(id)
  }
  if (!missing.length) return out
  for (const table of ['sample_match', 'match']) {
    const want = missing.filter((id) => !out[id])
    if (!want.length) break
    const q = want.map(() => '?').join(',')
    for (const r of db.all<{ fid: string; raw: string | null }>(`SELECT fid, raw FROM ${table} WHERE raw IS NOT NULL AND fid IN (${q})`, want)) {
      try {
        const mi = JSON.parse(r.raw as string) as MatchInfo
        out[r.fid] = mi
        rememberMatch(r.fid, mi)
      } catch {
        /* corrupt row: skip */
      }
    }
  }
  return out
}

/** Pull one of someone else's matches (raw only) */
export async function sampleMatch(client: BatraceClient, db: Db, fid: string): Promise<boolean> {
  if (memo.has(fid) || db.get('SELECT fid FROM sample_match WHERE fid = ?', [fid]) || db.get('SELECT fid FROM match WHERE raw IS NOT NULL AND fid = ?', [fid])) return false
  const res = await client.matchById(fid)
  const mi = res?.matchInfo
  return !!(mi?.Data && Object.keys(mi.Data).length)
}
