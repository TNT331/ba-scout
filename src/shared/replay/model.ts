// Replays the game downloaded (Downloads\Replays\fight_<id>.replay.zip): the summary inside them, read into plain numbers.
// Only replay_model.json, metadata.json and players.json are used; the recording itself (stream/session.bin) is not read yet.
import { specName } from '../units/recent'
import type { UnitGroup } from '../ipc'
import { unitGroup, unitNameOf } from '../units/threats'
import { ZONE_STEP, type Scoreboard } from './stream'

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
  /** Loadout choices picked (option IDs). A squad loadout can turn the card into another unit: see unitIconOf */
  options: number[]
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
  /** The game's scene name for the map (picks the replay map's terrain) */
  scene: string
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
  /** From the recording: zone bars and phase-end scores; null if the recording couldn't be read */
  scoreboard: Scoreboard | null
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
        options: Array.isArray(u.OptionIds) ? u.OptionIds.map(num) : [],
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
    scene: String(meta?.mapSceneName || meta?.mapName || ''),
    mapId: meta?.mapId ?? model?.MapId ?? null,
    startedAt,
    length,
    deployment,
    winner,
    score: [num(pts.Alpha), num(pts.Bravo)],
    victoryLevel: model?.VictoryLevel ?? null,
    players,
    units,
    deaths,
    scoreboard: null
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

/** Destruction: 1000 more destroyed value than the other team this phase = one step of the kill bar (user-confirmed) */
export const KILL_STEP = 1000

export interface ScoreAt {
  phase: 0 | 1 | 2 | null
  /** Points per step in this phase: 1, 2 or 3 */
  worth: number
  /** Total score so far (from the last phase end) */
  score: [number, number]
  /** Zone bars right now (0..600 each), from the recording; null if not available */
  zones: [number, number] | null
  zoneSteps: [number, number]
  /** Value each team destroyed so far in this phase (cost of the enemy units they killed, loadouts included) */
  destroyed: [number, number]
  killSteps: [number, number]
  /** Points each team would get if the phase ended now */
  pending: [number, number]
}

export function scoreAt(r: ReplayView, t: number): ScoreAt {
  const phase = phaseOf(r, t)
  const worth = phase == null ? 0 : phase + 1
  const sb = r.scoreboard
  let score: [number, number] = [0, 0]
  for (const [pt, a, b] of sb?.phaseScores || []) if (pt <= t) score = [a, b]
  let zones: [number, number] | null = null
  if (sb?.zones.length) {
    zones = [0, 0]
    // Only this phase's samples: the bars reset at each phase end (the first sample after it can still be the old value)
    const from = phase == null ? 0 : r.deployment + phase * PHASE_SEC + 1.5
    for (const [zt, a, b] of sb.zones) {
      if (zt > t) break
      if (zt >= from) zones = [a, b]
    }
  }
  const destroyed: [number, number] = [0, 0]
  if (phase != null) {
    const from = r.deployment + phase * PHASE_SEC
    const owner = new Map<number, string>()
    const cost = new Map<number, number>()
    for (const u of r.units) {
      owner.set(u.net, u.owner)
      cost.set(u.net, u.cost)
    }
    const team = new Map(r.players.map((p) => [p.id, p.team]))
    for (const d of r.deaths) {
      if (d.t < from) continue
      if (d.t > t) break
      const kt = d.killer != null ? team.get(owner.get(d.killer) || '') : undefined
      const vt = team.get(owner.get(d.victim) || '')
      if (kt == null || vt == null || kt === vt) continue
      destroyed[kt] += cost.get(d.victim) || 0
    }
  }
  const steps = (v: number, step: number): number => Math.max(0, Math.min(3, Math.floor(v / step)))
  const zoneSteps: [number, number] = zones ? [steps(zones[0], ZONE_STEP), steps(zones[1], ZONE_STEP)] : [0, 0]
  const diff = destroyed[0] - destroyed[1]
  const killSteps: [number, number] = [steps(diff, KILL_STEP), steps(-diff, KILL_STEP)]
  const pending: [number, number] = [(zoneSteps[0] + killSteps[0]) * worth, (zoneSteps[1] + killSteps[1]) * worth]
  return { phase, worth, score, zones, zoneSteps, destroyed, killSteps, pending }
}

/**
 * The team that surrendered, or null. Your rule: a game that ends before all three phases are played
 * (deployment + 3 x 15 min = 46 min) ended by surrender; the losing team is the one that gave up.
 */
export function surrenderedTeam(r: ReplayView): 0 | 1 | null {
  if (r.winner == null) return null
  const full = r.deployment + 3 * PHASE_SEC
  return r.length < full - 5 ? ((1 - r.winner) as 0 | 1) : null
}

/** Where the replay time line starts: the end of deployment (1 min if unknown), so the deployment phase is skipped */
export function replayStart(r: Pick<ReplayView, 'deployment' | 'length'>): number {
  return Math.min(r.length, r.deployment > 0 ? r.deployment : 60)
}
