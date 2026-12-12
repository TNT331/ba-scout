// Effective ELO
import { MODEL } from './model'

export interface EffEloParams {
  /** At 2000, ELO added per dragon score point */
  b0: number
  /** Added to that per `span` more ELO */
  b1: number
  ref: number
  span: number
  /** Median dragon score (5.5) */
  mid: number
  /** ELO range the fit covers; outside it the edge is used */
  eloRange: [number, number]
}

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v))

/** Correction (ELO points) */
export function effEloShift(elo: number, score: number, p: EffEloParams | null = MODEL.effElo ?? null): number {
  if (!p || !Number.isFinite(elo) || !Number.isFinite(score)) return 0
  const e = clamp(elo, p.eloRange[0], p.eloRange[1])
  return (p.b0 + (p.b1 * (e - p.ref)) / p.span) * (score - p.mid)
}

/** Effective ELO, rounded */
export function effectiveElo(elo: number, score: number, p: EffEloParams | null = MODEL.effElo ?? null): number {
  return Math.round(elo + effEloShift(elo, score, p))
}
