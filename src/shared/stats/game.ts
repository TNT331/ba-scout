// One game, every player: scores, points, zones, units, and a 0-10 game score against that lobby
import type { GamePlayer, GameView } from '../ipc'
import type { MatchInfo, PlayerData } from '../types/batrace'
import { detectInactive, teamOf } from '../dragon/score'
import { factionName, readMatch, specName } from '../units/recent'
import { isPlane, unitCost, unitGroup, unitNameOf } from '../units/threats'
import { buildDeep } from './breakdown'

const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0)
const r1 = (x: number): number => Math.round(x * 10) / 10

/** Game score: points spent and enemy value destroyed set the base, K/D raises or lowers it */
export const GAME_SCORE = {
  /** Base: points spent (against the top spender), value destroyed (against the top destroyer), and zones */
  spent: 0.45,
  destroyed: 0.45,
  zones: 0.1,
  /** Capturing a zone is what counts: this many give full zone credit (more is back-and-forth) */
  zoneCap: 1,
  /** How much zoneCap zones lift log2(K/D) (0: zones don't change how the trade counts) */
  zoneLift: 0,
  /** Lowest acceptable K/D: below it zones don't help, the trade counts double and spending
   * counts less (x (K/D / minKd)^3): spending more to lose more is feeding, not pressure */
  minKd: 1,
  /** The under-minKd penalty grows over this much K/D (none at 1.0, full at 0.7) */
  minKdSlope: 0.3,
  /** Share of zone credit lost under minKd (0.5 = zones count half) */
  zonesUnderMinKd: 0.5,
  /** Trade factor = 1 + this x (log2 K/D + zone lift), kept between 0.2 and 1.8 */
  trade: 0.4,
  /** Spending under this share of their team's average scales the score down */
  lowTeamSpend: 0.5,
  /** Spending under this share of the top spender with no zones: never top 3 */
  noPressure: 0.5
}

/** Points spent: what they deployed minus refunds; base unit costs if the game doesn't say */
function spentOf(p: PlayerData): number {
  const spawned = num(p.TotalSpawnedUnitScore)
  if (spawned > 0) return Math.max(0, spawned - num(p.TotalRefundedUnitScore))
  return Object.values(p.UnitData || {})
    .filter((u) => !u.WasRefunded)
    .reduce((a, u) => a + unitCost(Number(u.Id)), 0)
}

/** Share of a sortie's value it must win back for full credit: lost planes 85%, planes that fly home 60% */
export const PLANE_TRADE_OK = { lost: 0.85, returned: 0.6 }

/**
 * Points spent that count as pressure. Each plane sortie is judged on its own: full credit at the
 * PLANE_TRADE_OK share of its value won back, less below it. Lost sorties are part of points spent;
 * sorties that fly home are refunded, so they only add credit. A sortie's points destroyed are
 * estimated as points destroyed x its share of the player's kills.
 */
function pressureOf(p: PlayerData, spent: number): number {
  const units = Object.values(p.UnitData || {})
  const kills = units.reduce((a, u) => a + num(u.KilledCount), 0)
  const destroyed = num(p.DestructionScore)
  let planeLost = 0
  let credit = 0
  for (const u of units) {
    const id = Number(u.Id)
    if (!isPlane(id)) continue
    const cost = unitCost(id)
    if (cost <= 0) continue
    const won = kills > 0 ? (destroyed * num(u.KilledCount)) / kills : 0
    const need = u.WasRefunded ? PLANE_TRADE_OK.returned : PLANE_TRADE_OK.lost
    if (!u.WasRefunded) planeLost += cost
    credit += cost * Math.min(1, won / (need * cost))
  }
  return Math.max(0, spent - planeLost) + credit
}

export function buildGame(fid: string, mi: MatchInfo, mapName: (id?: number) => string): GameView {
  const inactive = detectInactive(mi)
  const pressureById = new Map<string, number>()
  const deep = buildDeep(mi, teamOf)
  const players: GamePlayer[] = Object.values(mi.Data || {})
    .filter((p) => teamOf(p) === 0 || teamOf(p) === 1)
    .map((p) => {
      const id = String(p.Id)
      const read = readMatch(id, fid, mi)
      const destroyed = num(p.DestructionScore)
      const lost = num(p.LossesScore)
      const spent = spentOf(p)
      pressureById.set(id, pressureOf(p, spent))
      const counts = new Map<number, number>()
      for (const u of Object.values(p.UnitData || {})) {
        if (u.WasRefunded) continue
        counts.set(Number(u.Id), (counts.get(Number(u.Id)) || 0) + 1)
      }
      const units = [...counts]
        .map(([uid, count]) => ({ id: uid, name: unitNameOf(uid), count, group: unitGroup(uid) }))
        .sort((a, b) => b.count - a.count || unitCost(b.id) - unitCost(a.id))
      const before = typeof p.OldRating === 'number' ? Math.round(p.OldRating) : null
      const after = typeof p.NewRating === 'number' ? Math.round(p.NewRating) : null
      return {
        id,
        name: String(p.Name || id),
        team: teamOf(p) as 0 | 1,
        side: factionName(read?.faction ?? null),
        specs: (read?.specs || []).map(specName),
        specIds: read?.specs || [],
        eloBefore: before,
        eloAfter: after,
        eloDelta: before != null && after != null ? after - before : null,
        destroyed,
        lost,
        spent,
        kd: lost > 0 ? r1(destroyed / lost) : null,
        kills: num(p.Destruction),
        deaths: num(p.Losses),
        zones: num(p.ObjectivesCaptured),
        inactive: inactive.has(id),
        score: null,
        place: null,
        units,
        deep: deep.get(id)
      }
    })

  // Game score 0-10 against the others in this game, then a place (1 = MVP)
  const active = players.filter((p) => !p.inactive)
  const G = GAME_SCORE
  // Pressure: points spent, with lost plane sorties discounted
  const pr = (p: GamePlayer): number => pressureById.get(p.id) ?? p.spent
  const maxSpent = Math.max(0, ...active.map(pr))
  const maxDestroyed = Math.max(0, ...active.map((p) => p.destroyed))
  const teamAvg = (t: number): number => {
    const team = active.filter((p) => p.team === t)
    return team.length ? team.reduce((a, p) => a + pr(p), 0) / team.length : 0
  }
  const avg = [teamAvg(0), teamAvg(1)]
  const raw = new Map<GamePlayer, number>()
  const noPressure = new Set<GamePlayer>()
  for (const p of active) {
    const sp = maxSpent > 0 ? pr(p) / maxSpent : 0
    const dn = maxDestroyed > 0 ? p.destroyed / maxDestroyed : 0
    const zn = Math.min(p.zones, G.zoneCap) / G.zoneCap
    const kd = p.lost > 0 ? p.destroyed / p.lost : p.destroyed > 0 ? 4 : 1
    const lk = Math.max(-2, Math.min(2, Math.log2(Math.max(kd, 0.05))))
    // Under minKd the penalty fades in over minKdSlope (no jump at the line): none at 1.0, full at 0.7
    const pen = Math.max(0, Math.min(1, (G.minKd - kd) / G.minKdSlope))
    const trade = lk + G.zoneLift * zn * (1 - pen) + lk * pen
    const factor = Math.max(0.2, Math.min(1.8, 1 + G.trade * trade))
    const spendCredit = sp * (1 - pen * (1 - Math.min(1, kd / G.minKd) ** 3))
    // Zones count half once K/D is fully under the line (fades in with the penalty)
    const zoneCredit = zn * (1 - G.zonesUnderMinKd * pen)
    let v = (G.spent * spendCredit + G.destroyed * dn + G.zones * zoneCredit) * factor
    const tAvg = avg[p.team]
    if (tAvg > 0 && pr(p) < G.lowTeamSpend * tAvg) v *= pr(p) / (G.lowTeamSpend * tAvg)
    if (sp < G.noPressure && p.zones === 0) noPressure.add(p)
    raw.set(p, v)
  }
  const byRaw = (a: GamePlayer, b: GamePlayer): number => (raw.get(b) ?? 0) - (raw.get(a) ?? 0) || b.destroyed - a.destroyed
  // Low spending with no zones (artillery only, no frontline) stays out of the top 3
  const ok = active.filter((p) => !noPressure.has(p)).sort(byRaw)
  if (ok.length >= 3) {
    const third = raw.get(ok[2]) ?? 0
    for (const p of noPressure) if ((raw.get(p) ?? 0) >= third) raw.set(p, third * 0.99)
  }
  // Two-sided scale: lobby average = 5, best = 10, worst = 0 (above and below average stretched separately)
  const vals = active.map((p) => raw.get(p) ?? 0)
  const mean = vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : 0
  const hi = Math.max(mean, ...vals)
  const lo = Math.min(mean, ...vals)
  for (const p of active) {
    const v = raw.get(p) ?? 0
    p.score = r1(v >= mean ? (hi > mean ? 5 + (5 * (v - mean)) / (hi - mean) : 5) : mean > lo ? (5 * (v - lo)) / (mean - lo) : 5)
  }
  active
    .slice()
    .sort(byRaw)
    .forEach((p, i) => (p.place = i + 1))

  // Winners: the team whose ratings went up
  const delta = (t: number): number => players.filter((p) => p.team === t && p.eloDelta != null).reduce((a, p) => a + (p.eloDelta as number), 0)
  const d0 = delta(0)
  const d1 = delta(1)
  const winner = d0 === d1 ? null : d0 > d1 ? 0 : 1
  const byScore = (a: GamePlayer, b: GamePlayer): number => (b.score ?? -1) - (a.score ?? -1)
  return {
    fid,
    map: mapName(mi.MapId),
    mapId: mi.MapId ?? null,
    endTime: num(mi.EndTime),
    minutes: Math.round(num(mi.TotalPlayTimeInSec) / 60),
    winner,
    teams: [players.filter((p) => p.team === 0).sort(byScore), players.filter((p) => p.team === 1).sort(byScore)]
  }
}
