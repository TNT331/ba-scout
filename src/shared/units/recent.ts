// Recent units, for the player's current deck
import { MODEL } from '../dragon/model'
import { roleKeyOf } from '../dragon/roles'
import raw from '../game/combat.json'
import type { RecentUnit, UnitScope } from '../ipc'
import { HEAVY_TANKS, deployedName, unitGroup, isFullGame, unitGames } from './threats'
import { num, type MatchInfo, type PlayerData } from '../types/batrace'

interface CombatSlice {
  units: Record<string, (string | number)[]>
  unitSpecs: Record<string, number[]>
  specs: Record<string, [string, number]>
  countries: Record<string, string>
}
const DB = raw as unknown as CombatSlice
/** combat.json unit array positions (see the old app's game/combat.ts) */
const U_NAME = 0
const U_CAT = 7
const U_ROLE = 8
const U_COUNTRY = 9

const SPEC_LABEL: Record<string, string> = {
  'DLC2 Baltic': 'Baltic',
  'DLC3 Defense Forces': 'Defense Forces',
  'Airborne infantry': 'Airborne Infantry',
  'Stryker Cavalry regiment': 'Stryker Cavalry Regiment'
}

export function specName(id: number): string {
  const n = DB.specs?.[id]?.[0] || 'Spec #' + id
  return SPEC_LABEL[n] || n
}

const SPEC_SHORT: Record<number, string> = {
  3: 'USMC',
  4: 'Armored',
  5: 'Airborne',
  6: 'Stryker',
  7: 'VDV',
  8: 'Guard Tank',
  9: 'Motorized',
  10: 'Coastal',
  12: 'Defense',
  13: 'SOF',
  15: 'Mechanized',
  16: 'Baltic'
}

/** Short label for tags and tabs */
export function specShort(id: number): string {
  return SPEC_SHORT[id] || specName(id)
}

export function factionName(id: number | null): string | null {
  return id == null ? null : DB.countries?.[id] || null
}

function unitSpec(id: number): number | null {
  const s = DB.unitSpecs?.[id]
  return s?.length === 1 ? s[0] : null
}

/** Unit ids in this game that our (bundled) game data doesn't know — newer than the data export */
export function unknownUnitIds(r: MatchRead): number[] {
  return [...new Set(Object.values(r.p.UnitData || {}).map((e) => Number(e.Id)))].filter((id) => !DB.units?.[id] && !MODEL.units[String(id)])
}


function unitRole(id: number): string | null {
  const m = MODEL.units[String(id)]
  if (m) return m[0]
  const u = DB.units?.[id]
  return u ? roleKeyOf(u[U_CAT], u[U_ROLE]) : null
}

function unitCountry(id: number): number | null {
  const u = DB.units?.[id]
  if (u) return Number(u[U_COUNTRY]) || null
  return MODEL.units[String(id)]?.[3] || null
}

// reading one match

export interface MatchRead {
  fid: string
  /** ms */
  at: number | null
  mapId: number | null
  faction: number | null
  /** Specializations shown by the spec-only units they deployed */
  specs: number[]
  /** Match start, unix seconds (unit SpawnTime is on the same clock) */
  start: number | null
  /** Match length in minutes, when known (see FULL_GAME_MIN in threats.ts) */
  minutes: number | null
  p: PlayerData
}

export { FULL_GAME_MIN, isFullGame, unitGames } from './threats'

/** Specializations in one deck */
export const MAX_SPECS = 2

export function readMatch(pid: string, fid: string, mi: MatchInfo): MatchRead | null {
  const p = Object.values(mi?.Data || {}).find((x) => String(x.Id) === pid)
  const entries = Object.values(p?.UnitData || {})
  if (!p || !entries.length) return null
  // Units deployed per specialization
  const perSpec = new Map<number, number>()
  const countries = new Map<number, number>()
  for (const e of entries) {
    const s = unitSpec(Number(e.Id))
    if (s != null) perSpec.set(s, (perSpec.get(s) || 0) + 1)
  }
  const specs = new Set(
    [...perSpec]
      .sort((a, b) => b[1] - a[1] || a[0] - b[0])
      .slice(0, MAX_SPECS)
      .map(([id]) => id)
  )
  for (const id of new Set(entries.map((e) => e.Id))) {
    const c = unitCountry(id)
    if (c === 1 || c === 2) countries.set(c, (countries.get(c) || 0) + 1)
  }
  const faction = [...countries].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null
  const end = num(mi.EndTime) || num(mi.StartTime)
  const start = num(mi.StartTime) || (num(mi.EndTime) && num(mi.TotalPlayTimeInSec) ? num(mi.EndTime) - num(mi.TotalPlayTimeInSec) : 0)
  const secs = num(mi.TotalPlayTimeInSec) || (start && end && end > start ? end - start : 0)
  return { fid, at: end ? end * 1000 : null, mapId: mi.MapId ?? null, faction, specs: [...specs].sort((a, b) => a - b), start: start || null, minutes: secs ? Math.round((secs / 60) * 10) / 10 : null, p }
}

// deck matching

const subset = (a: number[], b: number[]): boolean => a.every((x) => b.includes(x))

/** The current deck, learned from the latest game and widened when another game reveals its other specialization */
export class Deck {
  specs: number[]
  constructor(
    readonly faction: number | null,
    specs: number[]
  ) {
    this.specs = [...specs]
  }

  /** Same deck? */
  accepts(r: MatchRead): boolean {
    if (this.faction != null && r.faction != null && r.faction !== this.faction) return false
    if (subset(r.specs, this.specs)) return true
    if (subset(this.specs, r.specs) && r.specs.length <= 2) {
      this.specs = [...r.specs]
      return true
    }
    return false
  }
}

// ranking candidates

export interface Candidate {
  fid: string
  /** ms */
  at: number | null
  mapId: number | null
}

export interface Ranked extends Candidate {
  sameMap: boolean
}

/** How many of their latest games count as "recent" */
export const RECENT_GAMES = 30

/** Their last 30 games (history is newest first), same map first, then newest first */
export function recentCandidates(history: Candidate[], mapId: number | null): Ranked[] {
  return history
    .slice(0, RECENT_GAMES)
    .map((h) => ({ ...h, sameMap: mapId != null && h.mapId === mapId }))
    .sort((a, b) => Number(b.sameMap) - Number(a.sameMap) || (b.at || 0) - (a.at || 0))
}

// adding up units

export function aggregate(allReads: MatchRead[], deck: Deck): UnitScope {
  // 20+ minute games count toward which units they use; with too few of them, every game does
  const reads = unitGames(allReads)
  const shortCounted = reads.filter((r) => !isFullGame(r)).length
  // Keyed by name and group, not id: variants of one unit
  const agg = new Map<string, RecentUnit & { _g: Set<string> }>()
  for (const r of reads) {
    for (const e of Object.values(r.p.UnitData || {})) {
      const id = Number(e.Id)
      const s = unitSpec(id)
      if (s != null && !deck.specs.includes(s)) continue
      // The loadout can rename the unit ("Marines" vs "Reserve Marines" are one unit, two loadouts)
      const name = deployedName(id, e.OptionIds)
      const key = unitGroup(id) + '|' + name.toLowerCase()
      let a = agg.get(key)
      if (a) {
        a.heavy ||= HEAVY_TANKS.has(id)
        if (!a.spec && s != null) a.spec = specShort(s)
      }
      if (!a) {
        a = {
          id,
          name,
          role: unitRole(id),
          spec: s != null ? specShort(s) : null,
          group: unitGroup(id),
          heavy: HEAVY_TANKS.has(id),
          perGame: 0,
          games: 0,
          deployed: 0,
          lost: 0,
          kills: 0,
          damage: 0,
          _g: new Set()
        }
        agg.set(key, a)
      }
      a._g.add(r.fid)
      a.games = a._g.size
      a.deployed++
      if (num(e.DeathTime) > 0 && !e.WasRefunded) a.lost++
      a.kills += num(e.KilledCount)
      a.damage += num(e.TotalDamageDealt)
    }
  }
  const units = [...agg.values()]
    .map(({ _g, ...u }) => {
      void _g
      return { ...u, damage: Math.round(u.damage), perGame: reads.length ? Math.round((u.deployed / reads.length) * 10) / 10 : 0 }
    })
    // How often they bring it, then how many: damage doesn't decide anything
    .sort((a, b) => b.games - a.games || b.deployed - a.deployed)
  return { games: allReads.length, fullGames: reads.length, shortCounted, units }
}

// nation

/** Side of their latest full game, and how often they play US across these games (newest first) */
export function nationOf(reads: MatchRead[]): { current: 'US' | 'RU' | null; usShare: number | null; games: number } {
  const known = reads.filter((r) => r.faction === 1 || r.faction === 2)
  if (!known.length) return { current: null, usShare: null, games: 0 }
  const us = known.filter((r) => r.faction === 2).length
  return { current: known[0].faction === 2 ? 'US' : 'RU', usShare: Math.round((us / known.length) * 100) / 100, games: known.length }
}
