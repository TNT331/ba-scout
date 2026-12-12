// BA rating player mark: how strong they are for their rating band
import type { CategoryPreference, HighlightUnit, MatchEntry, MatchInfo } from '../../types/batrace'
import { ROLE_KEYS, emptyRoles, type RoleShare } from '../model'
import { defaultRoles, rolesFromCareer, rolesFromUnits } from '../roles'
import { analyzeMatch, computeDragonScore, matchFeatures, pctOf, tierOf, to10, type DragonScore } from '../score'
import { RATING3, type Rating3Model, type StyleKey } from './model3'
import { KD_POLICY, simpleRating, simpleX } from './simple'

/** Rated games looked at, newest first (BA Scout: same 30 as the rest of the recent stats) */
export const SKILL_GAMES = 30

/** One game's input to the running average: d = performance vs. their ELO, newest first */
export interface SkillObs {
  d: number
  minutes: number
  full: boolean
}

/** The running average (a Kalman filter) over games from oldest to newest, then placed against all players and turned into 1–10 */
export function skillOf(obs: SkillObs[], m: Rating3Model = RATING3): { value: number; range: [number, number]; tier: string; pct: number; mean: number; P: number } {
  const k = m.kalman
  let mm = 0
  let P = k.P0
  for (const o of [...obs].reverse()) {
    const R = (o.full ? k.rFull : k.r) / Math.min(1, Math.max(0.3, (o.minutes || 0) / k.shortMin))
    const K = P / (P + R)
    mm += K * (o.d - mm)
    P *= 1 - K
  }
  const pct = pctOf(mm, m.playerPct)
  const sd = Math.sqrt(P)
  return { value: to10(pct), range: [to10(pctOf(mm - sd, m.playerPct)), to10(pctOf(mm + sd, m.playerPct))], tier: tierOf(pct), pct, mean: mm, P }
}

export interface Dragon3Extra {
  /** Average Rating over these games (raw level, no ELO) */
  avgRating: number
  /** Games computed from full data */
  fullCount: number
  /** BA Scout: games that counted, and games skipped for ending early */
  games: number
  short: number
  /** Games and average Rating per style (full-data games only) */
  byStyle: Partial<Record<StyleKey, { n: number; avg: number }>>
  /** Style profile source: recent full games / career / average */
  styleSource: 'recent' | 'career' | 'default'
  /** Old mark (for comparison during alpha) */
  legacy: { value: number; tier: string; range: [number, number] }
}

export function expectedRating(gapN: number, E: number, m: Rating3Model = RATING3): number {
  const g = m.dragon
  return g.g0 + g.g1 * gapN + g.g2 * (E - 0.5)
}

const r2 = (x: number): number => Math.round(x * 100) / 100

export function computeDragon3(
  input: {
    stbid: string | number
    matches?: MatchEntry[]
    /** fid → stored raw game data */
    full?: Record<string, MatchInfo>
    categoryPreferences?: CategoryPreference[]
    highlightUnits?: HighlightUnit[]
  },
  m: Rating3Model = RATING3
): DragonScore | { error: 'noRated'; stbid: string } {
  const legacy = computeDragonScore(input)
  if ('error' in legacy) return legacy
  const id = String(input.stbid)
  const full = input.full || {}
  const entries = (Array.isArray(input.matches) ? input.matches : []).filter((e) => !!matchFeatures(e, id)).slice(0, SKILL_GAMES)

  // Style profile: last (up to 5) full games → career mix → average
  let profile: RoleShare | null = null
  let styleSource: Dragon3Extra['styleSource'] = 'default'
  const recent = entries
    .map((e) => full[String(e.matchId)]?.Data?.[id])
    .filter((p) => !!p)
    .map((p) => rolesFromUnits(p!))
    .filter((r): r is NonNullable<typeof r> => !!r)
    .slice(0, 5)
  if (recent.length) {
    profile = emptyRoles()
    for (const r of recent) for (const k of ROLE_KEYS) profile[k] += r[k] / recent.length
    styleSource = 'recent'
  } else {
    const career = rolesFromCareer(input.categoryPreferences, input.highlightUnits)
    if (career) {
      profile = career
      styleSource = 'career'
    }
  }
  const roles = profile || defaultRoles()

  type Row = { fid: string; rating: number; full: boolean; style: StyleKey | null; d: number; minutes: number }
  const rows: Row[] = []
  let short = 0
  for (const e of entries) {
    const f = matchFeatures(e, id)!
    const fid = String(e.matchId ?? '')
    // BA Scout: early endings (surrenders, disconnects) say little about skill, so they don't count
    if (f.minutes < KD_POLICY.minMinutes) {
      short++
      continue
    }
    const mi = full[fid]
    let rating: number | null = null
    let style: StyleKey | null = null
    let isFull = false
    if (mi?.Data?.[id]) {
      const me = analyzeMatch(mi, fid).players.find((p) => p.id === id)
      if (me) {
        rating = me.rating
        style = me.style
        isFull = true
      }
    }
    if (rating == null) {
      const x = simpleX(e, id, roles)
      if (!x) continue
      rating = simpleRating(x, m)
    }
    const d = (rating - expectedRating(f.gapN, f.E, m)) / m.dragon.sd
    rows.push({ fid, rating, full: isFull, style, d, minutes: f.minutes })
  }
  if (!rows.length) return { error: 'noRated', stbid: id }

  // Kalman from oldest to newest (list is newest first)
  const k = m.kalman
  const sk = skillOf(rows, m)
  const P = sk.P
  const pct = sk.pct
  const byStyle: Dragon3Extra['byStyle'] = {}
  for (const r of rows) {
    if (!r.full || !r.style) continue
    const b = (byStyle[r.style] ||= { n: 0, avg: 0 })
    b.avg = (b.avg * b.n + r.rating) / (b.n + 1)
    b.n++
  }
  for (const b of Object.values(byStyle)) if (b) b.avg = r2(b.avg)
  const byFid = new Map(rows.map((r) => [r.fid, r]))
  return {
    ...legacy,
    value: sk.value,
    range: sk.range,
    tier: sk.tier,
    confidence: r2(1 - P / k.P0),
    rows: legacy.rows.map((row) => {
      const r = byFid.get(row.fid)
      return r ? { ...row, rating: r2(r.rating), full: r.full, style: r.style, perf: r2(r.d) } : { ...row, perf: undefined }
    }),
    v3: {
      avgRating: r2(rows.reduce((s, r) => s + r.rating, 0) / rows.length),
      fullCount: rows.filter((r) => r.full).length,
      games: rows.length,
      short,
      byStyle,
      styleSource,
      legacy: { value: legacy.value, tier: legacy.tier, range: legacy.range }
    }
  }
}
