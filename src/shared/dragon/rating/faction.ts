// Faction: not in the game JSON, inferred from units deployed
import type { MatchInfo, PlayerData } from '../../types/batrace'
import raw from '../../game/combat.json'

export const RU = 1
export const US = 2

const UNITS = (raw as unknown as { units: Record<string, unknown[]> }).units
/** Index of the country in combat.json unit arrays (see game/combat.ts U.country) */
const COUNTRY = 9

const teamOf = (p: PlayerData): number => (p.TeamId == null ? 0 : p.TeamId)

/** A player's faction: the most common country of their units; null if none or unknown */
export function factionOf(p: PlayerData, units: Record<string, unknown[]> = UNITS): number | null {
  const c = new Map<number, number>()
  for (const u of Object.values(p?.UnitData || {})) {
    const e = units[String(u.Id)]
    const k = e ? Number(e[COUNTRY]) : NaN
    if (k === RU || k === US) c.set(k, (c.get(k) || 0) + 1)
  }
  let best: number | null = null
  let n = 0
  for (const [k, v] of c) if (v > n) [best, n] = [k, v]
  return best
}

/** Both teams' factions [A, B]: majority of players who deployed; tie or unknown = null */
export function teamFactions(mi: MatchInfo, units: Record<string, unknown[]> = UNITS): [number | null, number | null] {
  const out: [number | null, number | null] = [null, null]
  for (const t of [0, 1] as const) {
    const c = new Map<number, number>()
    for (const p of Object.values(mi?.Data || {})) {
      if (teamOf(p) !== t) continue
      const f = factionOf(p, units)
      if (f != null) c.set(f, (c.get(f) || 0) + 1)
    }
    const e = [...c].sort((a, b) => b[1] - a[1])
    out[t] = e.length && (e.length === 1 || e[0][1] > e[1][1]) ? e[0][0] : null
  }
  return out
}

/** From team A: A RU vs B US = +1, A US vs B RU = −1, mirror or unknown = 0 */
export function factionSign(fA: number | null, fB: number | null): number {
  if (fA == null || fB == null || fA === fB) return 0
  return fA === RU ? 1 : -1
}
