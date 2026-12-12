// Swing (like HLTV Round Swing): changes in win chance credited to players
import { num, type MatchInfo, type PlayerData } from '../../types/batrace'
import { MODEL } from '../model'
import type { UnitMap } from '../roles'
import { RATING3, type Rating3Model } from './model3'
import { winCtx, winProbCtx } from './winprob'

export interface SwingEvent {
  /** Minutes since the start */
  t: number
  pid: string
  team: number
  unitId: number
  /** In loss points */
  value: number
  /** Team A win chance before and after the death */
  before: number
  after: number
}

export interface SwingResult {
  /** Each player's swing in win chance (0.05 = 5 points) */
  byPlayer: Record<string, number>
  /** Team A win chance curve (minute, chance), thinned to 10 s */
  curve: { t: number; p: number }[]
  /** Deaths with the biggest swings */
  events: SwingEvent[]
  /** Team A win chance at the start and after the last event */
  start: number
  preEnd: number
}

const teamOf = (p: PlayerData): number => (p.TeamId == null ? 0 : p.TeamId)

export function computeSwing(
  mi: MatchInfo,
  o: {
    winnerTeam: number | null
    /** AFK player → minute they left */
    leaveAt: Map<string, number>
    unitMap?: UnitMap
    model?: Rating3Model
    topEvents?: number
  }
): SwingResult | null {
  const m = o.model || RATING3
  const um = o.unitMap || MODEL.units || {}
  const start = num(mi?.StartTime)
  const all = Object.values(mi?.Data || {}).filter((p) => teamOf(p) === 0 || teamOf(p) === 1)
  if (!start || !all.length) return null
  if (!all.some((p) => p.UnitData && Object.keys(p.UnitData).length)) return null
  const durMin = (num(mi.TotalPlayTimeInSec) || Math.max(0, num(mi.EndTime) - start)) / 60

  type Ev = { t: number; kind: 'death'; p: PlayerData; unitId: number; value: number } | { t: number; kind: 'leave'; p: PlayerData }
  const evs: Ev[] = []
  for (const p of all) {
    const dead = Object.values(p.UnitData || {}).filter((u) => u.DeathTime && !u.WasRefunded)
    const base = dead.reduce((s, u) => s + ((um[u.Id] && um[u.Id][1]) || 1), 0)
    const k = base > 0 ? num(p.LossesScore) / base : 0
    for (const u of dead) {
      const t = Math.max(0, (num(u.DeathTime) - start) / 60)
      evs.push({ t, kind: 'death', p, unitId: u.Id, value: ((um[u.Id] && um[u.Id][1]) || 1) * k })
    }
    const lv = o.leaveAt.get(String(p.Id))
    if (lv != null) evs.push({ t: Math.max(0, lv), kind: 'leave', p })
  }
  evs.sort((a, b) => a.t - b.t)

  const size = [0, 1].map((t) => all.filter((p) => teamOf(p) === t).length)
  const online = [...size]
  const lost = [0, 0]
  const ctx = winCtx(mi)
  const P = (t: number): number => winProbCtx(t, lost[0], lost[1], online[0] - online[1], ctx, m)
  const p0 = P(0)
  const credit: Record<string, number> = Object.fromEntries(all.map((p) => [String(p.Id), 0]))
  const teamD = [0, 1].map((t) => all.filter((p) => teamOf(p) === t).reduce((s, p) => s + num(p.DestructionScore), 0))
  const gone = new Set(o.leaveAt.keys())
  const onlineOf = (t: number): PlayerData[] => {
    const mates = all.filter((p) => teamOf(p) === t)
    const on = mates.filter((p) => !gone.has(String(p.Id)))
    return on.length ? on : mates
  }
  const curve: { t: number; p: number }[] = [{ t: 0, p: p0 }]
  const pushCurve = (t: number, p: number): void => {
    const last = curve[curve.length - 1]
    if (t - last.t < 1 / 6) last.p = p // keep one point per 10 s
    else curve.push({ t, p })
  }
  const deaths: SwingEvent[] = []

  for (const e of evs) {
    const team = teamOf(e.p)
    const before = P(e.t)
    if (e.kind === 'death') lost[team] += e.value
    else online[team] = Math.max(0, online[team] - 1)
    const after = P(e.t)
    const dA = after - before
    const dOwn = team === 0 ? dA : -dA // win chance change for the side that lost the unit or player (≤ 0)
    credit[String(e.p.Id)] += dOwn
    if (e.kind === 'death') {
      const killers = all.filter((p) => teamOf(p) === 1 - team)
      const tot = teamD[1 - team]
      const on = onlineOf(1 - team)
      for (const q of killers) {
        const share = tot > 0 ? num(q.DestructionScore) / tot : on.includes(q) ? 1 / on.length : 0
        credit[String(q.Id)] -= dOwn * share
      }
      deaths.push({ t: e.t, pid: String(e.p.Id), team, unitId: e.unitId, value: e.value, before, after })
    }
    pushCurve(e.t, after)
  }
  const preEnd = P(durMin)
  pushCurve(durMin, preEnd)

  // Remainder: what each team is owed minus what it was credited, split by the rules
  for (const t of [0, 1]) {
    const S = o.winnerTeam === 0 || o.winnerTeam === 1 ? (o.winnerTeam === t ? 1 : 0) : 0.5
    const startT = t === 0 ? p0 : 1 - p0
    const mates = all.filter((p) => teamOf(p) === t)
    const left = S - startT - mates.reduce((s, p) => s + credit[String(p.Id)], 0)
    const on = onlineOf(t)
    const even = (w: number): void => {
      for (const p of on) credit[String(p.Id)] += (w * left) / on.length
    }
    const byWeight = (w: number, f: (p: PlayerData) => number): void => {
      const tot = on.reduce((s, p) => s + Math.max(0, f(p)), 0)
      if (!(tot > 0)) return even(w)
      for (const p of on) credit[String(p.Id)] += (w * left * Math.max(0, f(p))) / tot
    }
    if (S === 1) {
      const pos = new Map(on.map((p) => [p, credit[String(p.Id)]]))
      byWeight(0.5, (p) => pos.get(p) || 0)
      byWeight(0.25, (p) => num(p.ObjectivesCaptured))
      byWeight(0.25, (p) =>
        Object.values(p.UnitData || {})
          .filter((u) => !u.DeathTime && !u.WasRefunded)
          .reduce((s, u) => s + ((um[u.Id] && um[u.Id][1]) || 0), 0)
      )
    } else even(1)
  }

  const top = o.topEvents ?? 8
  const events = deaths
    .sort((a, b) => Math.abs(b.after - b.before) - Math.abs(a.after - a.before))
    .slice(0, top)
    .sort((a, b) => a.t - b.t)
  return { byPlayer: credit, curve, events, start: p0, preEnd }
}
