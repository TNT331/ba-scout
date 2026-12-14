// Detailed per-player breakdown of one game, from BATRACE's match data (no replay file needed):
// units used per type, what they did, categories, and how much of the team's supply came from them.
import raw from '../game/combat.json'
import type { MatchInfo, PlayerData, UnitData } from '../types/batrace'
import { unitNameOf } from '../units/threats'

const DB = raw as unknown as { units: Record<string, (string | number)[]> }
const U_CAT = 7
const U_ROLE = 8
const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0)

/** Unit categories shown in the breakdown, in this order */
export const CATEGORIES = [
  'Infantry',
  'Tanks',
  'IFV / APC',
  'AT vehicles',
  'Recon',
  'Artillery',
  'Air defence',
  'Helicopters',
  'Transport helicopters',
  'Planes',
  'Logistics',
  'Other'
] as const
export type Category = (typeof CATEGORIES)[number]

export function unitCategory(id: number): Category {
  const u = DB.units?.[String(id)]
  if (!u) return 'Other'
  const cat = Number(u[U_CAT])
  const role = Number(u[U_ROLE])
  if (cat === 1) return role === 34 ? 'Air defence' : 'Infantry'
  if (cat === 0) return 'Recon'
  if (cat === 2) return role === 11 ? 'Tanks' : role === 13 ? 'AT vehicles' : role >= 130 ? 'Artillery' : 'IFV / APC'
  if (cat === 3) return role === 14 ? 'Logistics' : role === 15 || role === 16 ? 'Air defence' : role >= 130 ? 'Artillery' : 'Other'
  if (cat === 4) return 'Logistics'
  if (cat === 5) return role === 71 || role === 72 ? 'Transport helicopters' : 'Helicopters'
  if (cat === 6) return 'Planes'
  return 'Other'
}

/** One unit type a player used */
export interface UnitTypeRow {
  id: number
  name: string
  cat: Category
  /** How many they brought out */
  used: number
  /** Still on the map when the game ended */
  aliveEnd: number
  /** Destroyed */
  lost: number
  /** Sent back (planes home, trucks after unloading) */
  refunded: number
  kills: number
  dealt: number
  taken: number
  /** Average seconds on the map, for the ones that weren't sent back (null: all were) */
  avgLife: number | null
  /** Supply these units used (null: BATRACE didn't send it) */
  supply: number | null
}

export interface CategoryRow {
  cat: Category
  used: number
  kills: number
  dealt: number
}

/** How a player's logistics did. "Provided": supply from their drops that anyone on the team used. */
export interface SupplyInfo {
  used: number
  fromAllies: number
  byAllies: number
  provided: number
  /** Share of all supply the team used that came from this player, 0..1 (null: team used none) */
  share: number | null
  /** Place on their team by supply provided, 1 = most */
  rank: number
  teamSize: number
  captured: number
  capturedByEnemy: number
  airdropped: number
  destroyed: number
  /** Their units that used the most supply */
  topUsers: { name: string; supply: number }[]
  /** Who supplied the team, most first */
  team: { id: string; name: string; provided: number }[]
}

export interface PlayerDeep {
  units: UnitTypeRow[]
  cats: CategoryRow[]
  /** Their totals, and their team's, for the "against the team" line */
  me: { dealt: number; kills: number; used: number; types: number; avgLife: number | null }
  team: { dealt: number; kills: number; avgLife: number | null }
  supply: SupplyInfo
}

const lifeOf = (u: UnitData, end: number): number | null => {
  if (u.WasRefunded) return null
  const s = num(u.SpawnTime)
  if (!s) return null
  const d = num(u.DeathTime)
  const e = d > 0 ? d : end
  return e > s ? e - s : null
}
const avg = (xs: number[]): number | null => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null)
const supplyOfUnit = (u: UnitData): number | null => {
  const v = (u as unknown as Record<string, unknown>).TotalSupplyPointsConsumed
  return typeof v === 'number' && Number.isFinite(v) ? v : null
}
const provided = (p: PlayerData): number => Math.max(0, num(p.SupplyPointsConsumed) - num(p.SupplyPointsConsumedFromAllies) + num(p.SupplyPointsConsumedByAllies))

/** Breakdown for every player in the game, by player id */
export function buildDeep(mi: MatchInfo, teamOf: (p: PlayerData) => number): Map<string, PlayerDeep> {
  const end = num(mi.EndTime) || (num(mi.StartTime) + num(mi.TotalPlayTimeInSec))
  const players = Object.values(mi.Data || {})
  const out = new Map<string, PlayerDeep>()
  const teamOfId = new Map(players.map((p) => [String(p.Id), teamOf(p)]))
  const unitsOf = (p: PlayerData): UnitData[] => Object.values(p.UnitData || {})

  // Team totals
  const teamTotals = new Map<number, { dealt: number; kills: number; lives: number[]; supply: { id: string; name: string; provided: number }[] }>()
  for (const p of players) {
    const t = teamOf(p)
    const tt = teamTotals.get(t) || { dealt: 0, kills: 0, lives: [], supply: [] }
    for (const u of unitsOf(p)) {
      tt.dealt += num(u.TotalDamageDealt)
      tt.kills += num(u.KilledCount)
      const l = lifeOf(u, end)
      if (l != null) tt.lives.push(l)
    }
    tt.supply.push({ id: String(p.Id), name: String(p.Name || p.Id), provided: provided(p) })
    teamTotals.set(t, tt)
  }
  for (const tt of teamTotals.values()) tt.supply.sort((a, b) => b.provided - a.provided)

  for (const p of players) {
    const id = String(p.Id)
    const units = unitsOf(p)
    const byType = new Map<number, { rows: UnitData[] }>()
    for (const u of units) {
      const k = Number(u.Id)
      const g = byType.get(k) || { rows: [] }
      g.rows.push(u)
      byType.set(k, g)
    }
    const rows: UnitTypeRow[] = [...byType].map(([uid, g]) => {
      const lives = g.rows.map((u) => lifeOf(u, end)).filter((x): x is number => x != null)
      const sup = g.rows.map(supplyOfUnit)
      return {
        id: uid,
        name: unitNameOf(uid),
        cat: unitCategory(uid),
        used: g.rows.length,
        aliveEnd: g.rows.filter((u) => !u.WasRefunded && !(num(u.DeathTime) > 0)).length,
        lost: g.rows.filter((u) => !u.WasRefunded && num(u.DeathTime) > 0).length,
        refunded: g.rows.filter((u) => u.WasRefunded).length,
        kills: g.rows.reduce((a, u) => a + num(u.KilledCount), 0),
        dealt: g.rows.reduce((a, u) => a + num(u.TotalDamageDealt), 0),
        taken: g.rows.reduce((a, u) => a + num(u.TotalDamageReceived), 0),
        avgLife: avg(lives),
        supply: sup.every((x) => x == null) ? null : sup.reduce<number>((a, x) => a + (x || 0), 0)
      }
    })
    rows.sort((a, b) => b.dealt - a.dealt || b.kills - a.kills || b.used - a.used)

    const catMap = new Map<Category, CategoryRow>()
    for (const r of rows) {
      const c = catMap.get(r.cat) || { cat: r.cat, used: 0, kills: 0, dealt: 0 }
      c.used += r.used
      c.kills += r.kills
      c.dealt += r.dealt
      catMap.set(r.cat, c)
    }
    const cats = CATEGORIES.map((c) => catMap.get(c)).filter((c): c is CategoryRow => !!c)

    const t = teamOfId.get(id) ?? -1
    const tt = teamTotals.get(t) || { dealt: 0, kills: 0, lives: [], supply: [] }
    const teamUsed = tt.supply.reduce((a, s) => a + s.provided, 0)
    const mine = provided(p)
    const lives = units.map((u) => lifeOf(u, end)).filter((x): x is number => x != null)
    out.set(id, {
      units: rows,
      cats,
      me: {
        dealt: rows.reduce((a, r) => a + r.dealt, 0),
        kills: rows.reduce((a, r) => a + r.kills, 0),
        used: units.length,
        types: rows.length,
        avgLife: avg(lives)
      },
      team: { dealt: tt.dealt, kills: tt.kills, avgLife: avg(tt.lives) },
      supply: {
        used: num(p.SupplyPointsConsumed),
        fromAllies: num(p.SupplyPointsConsumedFromAllies),
        byAllies: num(p.SupplyPointsConsumedByAllies),
        provided: mine,
        share: teamUsed > 0 ? mine / teamUsed : null,
        rank: tt.supply.findIndex((s) => s.id === id) + 1,
        teamSize: tt.supply.length,
        captured: num(p.SupplyCaptured),
        capturedByEnemy: num(p.SupplyCapturedByEnemy),
        airdropped: num(p.SupplyAirdropped),
        destroyed: num((p as unknown as Record<string, unknown>).SupplyDestroyed),
        topUsers: rows
          .filter((r) => (r.supply || 0) > 0)
          .sort((a, b) => (b.supply || 0) - (a.supply || 0))
          .slice(0, 5)
          .map((r) => ({ name: r.name, supply: r.supply || 0 })),
        team: tt.supply
      }
    })
  }
  return out
}
