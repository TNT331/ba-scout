// Win chance model (no ELO): losses so far, players online, map side and faction
import type { MatchInfo } from '../../types/batrace'
import { factionSign, teamFactions } from './faction'
import { RATING3, type Rating3Model } from './model3'

/** Game info the model needs: team factions and map */
export interface WinCtx {
  fA: number | null
  fB: number | null
  map: number | null
}

export function winCtx(mi: MatchInfo): WinCtx {
  const [fA, fB] = teamFactions(mi)
  return { fA, fB, map: mi?.MapId != null ? Number(mi.MapId) : null }
}

const segOf = (tMin: number, edges: number[], n: number): number => {
  let i = 0
  while (i + 1 < edges.length && tMin >= edges[i + 1]) i++
  return Math.min(i, n - 1)
}

/** logit coefficient per 1000 points of loss gap at minute t (by segment) */
export function lossCoef(tMin: number, m: Rating3Model = RATING3): number {
  const { edges, bL } = m.winProb
  return bL[segOf(tMin, edges, bL.length)]
}

/**
 * logit of team A's win chance
 * @param lostA / lostB losses so far per team (points)
 * @param nDiff team A players online − team B
 * @param ctx factions and map; null = losses and players only
 */
export function winLogitA(
  tMin: number,
  lostA: number,
  lostB: number,
  nDiff: number,
  ctx: WinCtx | null = null,
  m: Rating3Model = RATING3
): number {
  const wp = m.winProb
  const i = segOf(tMin, wp.edges, wp.bL.length)
  let z = wp.bN * nDiff
  const kA = ctx?.fA != null ? wp.bLF?.[String(ctx.fA)] : undefined
  const kB = ctx?.fB != null ? wp.bLF?.[String(ctx.fB)] : undefined
  if (kA && kB) z += (kB[i] * lostB - kA[i] * lostA) / 1000
  else z += (wp.bL[i] * (lostB - lostA)) / 1000
  if (ctx) {
    const s = factionSign(ctx.fA, ctx.fB)
    const map = ctx.map != null ? String(ctx.map) : null
    if (s && wp.fac) z += s * (wp.fac[Math.min(i, wp.fac.length - 1)] ?? 0)
    if (map != null) {
      z += wp.side?.[map] ?? 0
      if (s) z += s * (wp.mapFac?.[map] ?? 0)
    }
  }
  return z
}

const sig = (z: number): number => 1 / (1 + Math.exp(-Math.max(-30, Math.min(30, z))))

/**
 * Team A win chance (loss gap and players only)
 * @param lossDiffK (team B losses − team A losses) ÷ 1000
 * @param nDiff team A players online − team B
 */
export function winProbA(tMin: number, lossDiffK: number, nDiff: number, m: Rating3Model = RATING3): number {
  return sig(lossCoef(tMin, m) * lossDiffK + m.winProb.bN * nDiff)
}

/** Team A win chance (with factions and map) */
export function winProbCtx(tMin: number, lostA: number, lostB: number, nDiff: number, ctx: WinCtx | null, m: Rating3Model = RATING3): number {
  return sig(winLogitA(tMin, lostA, lostB, nDiff, ctx, m))
}
