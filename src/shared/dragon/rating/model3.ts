// BA rating parameters: game Rating (no ELO) and player mark (with ELO)
import raw from './rating3.json'
import type { RoleShare } from '../model'

/** Five parts: swing, destruction, damage, preservation, effective deployments */
export const SUB_KEYS = ['swing', 'des', 'dmg', 'save', 'eff'] as const
export type SubKey = (typeof SUB_KEYS)[number]

/** Play style: air, artillery, frontline, mixed */
export const STYLE_KEYS = ['front', 'air', 'arty', 'mixed'] as const
export type StyleKey = (typeof STYLE_KEYS)[number]

export interface Rating3Model {
  /** Win model: logit P_A = bL[segment] · loss gap (k) + bN · player gap; edges = segment start minutes */
  winProb: {
    edges: number[]
    bL: number[]
    bN: number
    bLF?: Record<string, number[]>
    fac?: number[]
    side?: Record<string, number>
    mapFac?: Record<string, number>
  }
  /** Mean and spread per part and role (unweighted fit); fac = RU offset in US-RU games (US negated) */
  subs: Record<SubKey, { mu: RoleShare; sigma: RoleShare; fac?: number }>
  weights: Record<SubKey, number>
  /** Rating = 1 + scale · (c − center) */
  center: number
  scale: number
  /** Rating quantile table over all games (101 points) */
  q: number[]
  /** Rating thresholds for top / bottom 20% */
  marks: { dragon: number; qu: number }
  /** Effective deployment: a unit with at least this much damage */
  effDmgMin: number
  /** Simple version: estimate the full Rating from list data */
  simple: { names: string[]; coef: number[]; resSd: number }
  /** Player mark: expected Rating = g0 + g1 · gap/400 + g2 · (E − 0.5), d = (Rating − expected) / sd */
  dragon: { g0: number; g1: number; g2: number; sd: number }
  /** Kalman: r = noise for simple games, rFull for full games */
  kalman: { P0: number; r: number; rFull: number; shortMin: number }
  /** Player mark (Kalman m) quantile table */
  playerPct: number[]
  meta: Record<string, unknown>
}

export const RATING3 = raw as unknown as Rating3Model
