// Fitted model parameters for the dragon score (scripts/fit-outcome.ts)
import raw from './model.json'

/** Unit table entry: [role, base cost, name, country (1 RU / 2 US), category] */
export type UnitEntry = [RoleKey | null, number, string, number, number]

export const ROLE_KEYS = ['armor', 'inf', 'recon', 'arty', 'aa', 'heli', 'jet'] as const
export type RoleKey = (typeof ROLE_KEYS)[number]
/** Frontline roles: they take the zones */
export const FRONT: RoleKey[] = ['armor', 'inf', 'recon']
export const CAT_KEYS = ['recon', 'infantry', 'vehicles', 'support', 'logistic', 'helicopters', 'aircrafts'] as const
export type CatKey = (typeof CAT_KEYS)[number]

export type RoleShare = Record<RoleKey, number>
/** known = role mix from real data; false = average fallback */
export interface Roles extends RoleShare {
  known: boolean
}

export interface NormEntry {
  /** Average level per role */
  mu: RoleShare
  sigma: RoleShare
  /** ELO and rating-gap correction factors */
  elo: number
  gap: number
  /** z-score → percentile table (101 points) */
  q: number[]
}
export interface Norm {
  kd: NormEntry
  con: NormEntry
  obj: NormEntry
}

export interface DragonModel {
  expect: { scale: number; afkPenalty: number }
  units: Record<string, UnitEntry>
  catSplit: Record<string, Partial<RoleShare>>
  avgRoles: RoleShare
  norm: { match: Norm; career: Norm }
  weights: { kd: number; con: number; obj: number; out: number }
  outSd: number
  kalman: { P0: number; q: number; r: number; shortMin: number }
  matchPct: { match: number[]; career: number[] }
  playerPct: number[]
  marks: { dragon: number; qu: number }
  tiers: [number, string][]
  titles: Record<string, number>
  titleDist: Record<string, { n: number; top: number[] }>
  titleFreq: Record<string, number>
  /** Effective ELO parameters (scripts/fit-effective-elo.ts); without them it equals ELO */
  effElo?: import('./effElo').EffEloParams
}

export const MODEL = raw as unknown as DragonModel

export const emptyRoles = (): RoleShare =>
  Object.fromEntries(ROLE_KEYS.map((k) => [k, 0])) as RoleShare
