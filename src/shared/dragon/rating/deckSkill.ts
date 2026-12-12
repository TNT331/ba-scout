// Skill with one deck: the same score as the overall one (performance vs. their ELO, averaged newest-weighted, placed against all players, 1-10), from only the games played with that deck
import type { DragonScore } from '../score'
import { skillOf } from './dragon3'

export interface DeckSkill {
  value: number
  range: [number, number]
  tier: string
  games: number
}

/** Fewer games than this: shown, but marked as a small sample */
export const DECK_SKILL_MIN = 3

export function deckSkill(skill: DragonScore | null | undefined, fids: string[] | undefined): DeckSkill | null {
  if (!skill?.rows?.length || !fids?.length) return null
  const want = new Set(fids)
  const obs = skill.rows
    .filter((r) => want.has(String(r.fid)) && r.perf != null)
    .map((r) => ({ d: r.perf as number, minutes: r.minutes, full: !!r.full }))
  if (!obs.length) return null
  const s = skillOf(obs)
  return { value: s.value, range: s.range, tier: s.tier, games: obs.length }
}
