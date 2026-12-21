// Numbers over time for the replay graphs (like the end-of-game graphs in other RTS games):
// one value per player every `step` seconds, read from the replay's units and deaths.
import type { ReplayView } from './model'

export const GRAPH_METRICS = ['armyValue', 'units', 'spent', 'destroyed', 'lostValue', 'kills'] as const
export type GraphMetric = (typeof GRAPH_METRICS)[number]

export interface GraphSeries {
  /** Sample times in seconds from the replay start (deployment included) */
  times: number[]
  /** Player id → metric → one value per sample */
  players: Map<string, Record<GraphMetric, number[]>>
}

/** Every `step` seconds, plus the last second of the replay */
export function graphSeries(r: ReplayView, step = 10): GraphSeries {
  const times: number[] = []
  for (let t = 0; t < r.length; t += step) times.push(t)
  times.push(r.length)

  const owner = new Map<number, string>()
  const cost = new Map<number, number>()
  for (const u of r.units) {
    owner.set(u.net, u.owner)
    cost.set(u.net, u.cost)
  }
  const team = new Map(r.players.map((p) => [p.id, p.team]))
  const players = new Map<string, Record<GraphMetric, number[]>>()
  for (const p of r.players) players.set(p.id, { armyValue: [], units: [], spent: [], destroyed: [], lostValue: [], kills: [] })

  // Enemy kills only (same rule as the scoreboard): killer's player gets the count and the victim's cost
  const kills = r.deaths
    .map((d) => {
      const k = d.killer != null ? owner.get(d.killer) : undefined
      const v = owner.get(d.victim)
      return k && v && team.get(k) !== team.get(v) ? { t: d.t, k, cost: cost.get(d.victim) || 0 } : null
    })
    .filter((x): x is { t: number; k: string; cost: number } => !!x)

  for (const t of times) {
    const at = new Map<string, Record<GraphMetric, number>>()
    for (const p of r.players) at.set(p.id, { armyValue: 0, units: 0, spent: 0, destroyed: 0, lostValue: 0, kills: 0 })
    for (const u of r.units) {
      const a = at.get(u.owner)
      if (!a || u.spawn > t) continue
      a.spent += u.cost
      if (u.death != null && u.death <= t) a.lostValue += u.cost
      else if (!u.refunded) {
        a.units++
        a.armyValue += u.cost
      }
    }
    for (const k of kills) {
      if (k.t > t) continue
      const a = at.get(k.k)
      if (!a) continue
      a.kills++
      a.destroyed += k.cost
    }
    for (const [id, v] of at) {
      const s = players.get(id)!
      for (const m of GRAPH_METRICS) s[m].push(v[m])
    }
  }
  return { times, players }
}
