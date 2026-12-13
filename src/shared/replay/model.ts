// Replays the game downloaded (Downloads\Replays\fight_<id>.replay.zip): the summary inside them, read into plain numbers.
// Only replay_model.json, metadata.json and players.json are used; the recording itself (stream/session.bin) is not read yet.
import { specName } from '../units/recent'
import type { UnitGroup } from '../ipc'
import { unitGroup, unitNameOf } from '../units/threats'

/** One downloaded replay file in the folder */
export interface ReplayFile {
  fid: string
  file: string
  size: number
  /** When the game saved it (ms) */
  savedAt: number
}

export interface ReplayPlayer {
  id: string
  name: string
  team: 0 | 1
  country: 'US' | 'RU' | null
  specIds: number[]
  specs: string[]
  eloBefore: number | null
  eloAfter: number | null
  /** The game's own counts for the whole match */
  kills: number
  losses: number
  zones: number
  deserter: boolean
}

export interface ReplayUnit {
  net: number
  owner: string
  unitId: number
  name: string
  group: UnitGroup
  /** Cost with its loadout, as the game charged it */
  cost: number
  /** Seconds from the start of the replay (the replay clock) */
  spawn: number
  death: number | null
  refunded: boolean
  dealt: number
  taken: number
}

export interface ReplayDeath {
  /** Seconds from the start of the replay */
  t: number
  killer: number | null
  victim: number
}

export interface ReplayView {
  fid: string
  map: string
  mapId: number | null
  /** Replay start (ms): the start of the deployment phase */
  startedAt: number
  /** Length of the replay in seconds (deployment included) */
  length: number
  /** Seconds of deployment before the match clock starts: phase 1 begins here */
  deployment: number
  winner: 0 | 1 | null
  score: [number, number]
  victoryLevel: number | null
  players: ReplayPlayer[]
  units: ReplayUnit[]
  deaths: ReplayDeath[]
}

/* eslint-disable @typescript-eslint/no-explicit-any */
const num = (x: any): number => (typeof x === 'number' && isFinite(x) ? x : Number(x) || 0)

function specIds(b64: unknown): number[] {
  if (typeof b64 !== 'string' || !b64) return []
  try {
    const bin = atob(b64)
    return [...bin].map((c) => c.charCodeAt(0)).filter((n) => n > 0)
  } catch {
    return []
  }
}

/**
 * Read a replay's summary files into numbers.
 * mapName: turns the replay's map name into the game's display name.
 */
export function buildReplay(meta: any, playersFile: any, model: any, mapName: (raw: string) => string): ReplayView {
  const stats = model?.Details?.FightStatistic || {}
  const startedAt = Date.parse(model?.Date || '') || num(stats.StartTime) * 1000
  const start = startedAt / 1000
  const deployment = Math.max(0, Math.round(num(stats.StartTime) - start))
  const rel = (unix: number): number => Math.max(0, unix - start)

  const listed = new Map<string, any>()
  for (const p of playersFile?.players || []) listed.set(String(p.id), p)
  const players: ReplayPlayer[] = (model?.Summary?.Participants || [])
    .filter((p: any) => p.TeamSide === 0 || p.TeamSide === 1)
    .map((p: any) => {
      const id = String(p.Id)
      const ids = specIds(p.Specs)
      return {
        id,
        name: String(p.Name || listed.get(id)?.name || id),
        team: p.TeamSide as 0 | 1,
        country: p.Country === 2 ? 'US' : p.Country === 1 ? 'RU' : null,
        specIds: ids,
        specs: ids.map(specName),
        eloBefore: p.OldRating != null ? Math.round(num(p.OldRating)) : null,
        eloAfter: p.NewRating != null ? Math.round(num(p.NewRating)) : null,
        kills: num(p.Destructions),
        losses: num(p.Losses),
        zones: num(p.ObjectivesCaptured),
        deserter: !!listed.get(id)?.deserter
      }
    })

  const units: ReplayUnit[] = []
  for (const [pid, pd] of Object.entries<any>(stats.Data || {})) {
    for (const [net, u] of Object.entries<any>(pd?.UnitData || {})) {
      const unitId = num(u.Id)
      units.push({
        net: Number(net),
        owner: String(pid),
        unitId,
        name: unitNameOf(unitId),
        group: unitGroup(unitId),
        cost: num(u.Cost),
        spawn: rel(num(u.SpawnTime)),
        death: num(u.DeathTime) > 0 ? rel(num(u.DeathTime)) : null,
        refunded: !!u.WasRefunded,
        dealt: num(u.TotalDamageDealt),
        taken: num(u.TotalDamageReceived)
      })
    }
  }

  const deaths: ReplayDeath[] = (model?.Details?.UnitDeaths || [])
    .map((d: any) => ({ t: rel(num(d.Time)), killer: d.KillerNetId ? num(d.KillerNetId) : null, victim: num(d.VictimNetId) }))
    .sort((a: ReplayDeath, b: ReplayDeath) => a.t - b.t)

  const pts = stats.TeamMatchPoints || {}
  const winner = model?.WinnerTeam === 0 || model?.WinnerTeam === 1 ? model.WinnerTeam : null
  const length = Math.round(num(model?.Duration ?? stats.TotalPlayTimeInSec)) + deployment
  return {
    fid: String(meta?.fightId ?? model?.Id ?? ''),
    map: mapName(String(meta?.mapName || '')),
    mapId: meta?.mapId ?? model?.MapId ?? null,
    startedAt,
    length,
    deployment,
    winner,
    score: [num(pts.Alpha), num(pts.Bravo)],
    victoryLevel: model?.VictoryLevel ?? null,
    players,
    units,
    deaths
  }
}

export interface PlayerAt {
  /** On the map at this moment (refunded units are left out: the replay doesn't say when they left) */
  alive: number
  aliveValue: number
  deployed: number
  deployedValue: number
  lost: number
  kills: number
}

/** Each player's numbers at one moment of the replay (seconds on the replay clock) */
export function replayAt(r: ReplayView, t: number): Map<string, PlayerAt> {
  const out = new Map<string, PlayerAt>()
  for (const p of r.players) out.set(p.id, { alive: 0, aliveValue: 0, deployed: 0, deployedValue: 0, lost: 0, kills: 0 })
  const owner = new Map<number, string>()
  for (const u of r.units) {
    owner.set(u.net, u.owner)
    const a = out.get(u.owner)
    if (!a || u.spawn > t) continue
    a.deployed++
    a.deployedValue += u.cost
    if (u.death != null && u.death <= t) a.lost++
    else if (!u.refunded) {
      a.alive++
      a.aliveValue += u.cost
    }
  }
  for (const d of r.deaths) {
    if (d.t > t) break
    const k = d.killer != null ? owner.get(d.killer) : undefined
    const v = owner.get(d.victim)
    // A kill counts only against the other team
    if (k && v && k !== v) {
      const kp = r.players.find((p) => p.id === k)
      const vp = r.players.find((p) => p.id === v)
      if (kp && vp && kp.team !== vp.team) out.get(k)!.kills++
    }
  }
  return out
}

/** Phases of 15 minutes of match time; phase 1 starts after deployment */
export const PHASE_SEC = 900
export function phaseOf(r: ReplayView, t: number): 0 | 1 | 2 | null {
  const m = t - r.deployment
  if (m < 0) return null
  return m < PHASE_SEC ? 0 : m < 2 * PHASE_SEC ? 1 : 2
}
