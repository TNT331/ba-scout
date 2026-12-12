// Simple Rating: estimate the full Rating from the recent-games list (no unit detail)
import { num, type MatchEntry, type PlayerData } from '../../types/batrace'
import type { RoleShare } from '../model'
import { detectInactive, isRated, tradeMult } from '../score'
import { RATING3, type Rating3Model } from './model3'

const C_SCORE = 200

/** BA Scout change (not in ba-dragon): games shorter than minMinutes (early surrenders) don't count towards the skill score at all */
export const KD_POLICY = { minMinutes: 20 }
export function setKdPolicy(p: Partial<typeof KD_POLICY>): void {
  Object.assign(KD_POLICY, p)
}
const teamOf = (p: PlayerData): number => (p.TeamId == null ? 0 : p.TeamId)

/** Simple features, in RATING3.simple.names order */
export function simpleX(entry: MatchEntry, stbid: string | number, roles: RoleShare, winnerTeam?: number | null): number[] | null {
  const d = entry?.data || {}
  const all = Object.values(d.Data || {}).filter((p) => teamOf(p) === 0 || teamOf(p) === 1)
  const me = all.find((p) => String(p.Id) === String(stbid))
  if (!me) return null
  const t = teamOf(me)
  const inactive = detectInactive(d)
  const on = all.filter((p) => !inactive.has(String(p.Id)))
  const pool = on.length ? on : all
  const avg = (f: (p: PlayerData) => number): number => pool.reduce((s, p) => s + f(p), 0) / (pool.length || 1)
  // Like the player mark: own trade multiplier from the style profile, others 1
  const tm = tradeMult({ Id: me.Id }, roles)
  const D = num(me.DestructionScore)
  const L = num(me.LossesScore)
  const des = Math.log2((D * tm.k + C_SCORE) / (avg((p) => num(p.DestructionScore)) + C_SCORE))
  const save = -Math.log2((L * tm.l + C_SCORE) / (avg((p) => num(p.LossesScore)) + C_SCORE))
  const ratio = (D * tm.k + C_SCORE) / (L * tm.l + C_SCORE)
  const kd = Math.log2(ratio)
  const obj = Math.log2((num(me.ObjectivesCaptured) + 1) / (avg((p) => num(p.ObjectivesCaptured)) + 1))
  let S = 0.5
  if (isRated(me)) S = (me.NewRating as number) > (me.OldRating as number) ? 1 : 0
  else if (winnerTeam === 0 || winnerTeam === 1) S = winnerTeam === t ? 1 : 0
  const tdl = all.filter((p) => teamOf(p) === t).reduce((s, p) => s + num(p.DestructionScore) - num(p.LossesScore), 0) / 1000
  const non = on.filter((p) => teamOf(p) === t).length - on.filter((p) => teamOf(p) === 1 - t).length
  return [1, des, save, kd, obj, S, tdl, non, S * des, S * save, roles.inf || 0, roles.recon || 0, roles.arty || 0, roles.aa || 0, roles.heli || 0, roles.jet || 0]
}

export function simpleRating(x: number[], m: Rating3Model = RATING3): number {
  const c = m.simple.coef
  let r = 0
  for (let i = 0; i < Math.min(x.length, c.length); i++) r += x[i] * c[i]
  return Math.min(3, Math.max(0, r))
}
