// Turning a PlayerCard into what the UI shows
import type { BasicStats, GameDot, Met, PlayerCard } from '@shared/ipc'
import { kdBand, type KdBand } from '@shared/stats/basic'
import { agoText, t, tf } from './i18n'

export interface Derived {
  level: number | null
  elo: number | null
  eloAvg: number | null
  eloChange: number | null
  winRate: number | null
  games: number | null
  kd: number | null
  kdGames: number
  kdBand: KdBand
  skill: number | null
  tier: string | null
  nation: 'US' | 'RU' | null
  dots: GameDot[]
  /** Stage 1 still running for this player */
  loadingBasic: boolean
  loadingForm: boolean
  basic: BasicStats | null
  /** Live row + overlay: last 30 games (all-time numbers go in the tooltip) */
  row: { winRate: number | null; wins: number | null; rated: number; kd: number | null; kdGames: number; kdBand: KdBand }
}

/** Skill brackets by the 1-10 score (half the players are above 5.5) */
export const TIERS: Record<string, { label: string; cls: string; min: number }> = {
  elite: { label: 'Elite', cls: 't-elite', min: 9 },
  vstrong: { label: 'Very strong', cls: 't-silver', min: 8 },
  strong: { label: 'Strong', cls: 't-strong', min: 7 },
  average: { label: 'Average', cls: 't-avg', min: 3.7 },
  weak: { label: 'Weak', cls: 't-weak', min: 1.9 },
  poor: { label: 'Poor', cls: 't-poor', min: -Infinity }
}

/** Skill score → bracket key (by the shown score, rounded to one decimal) */
export function tierKey(v: number | null | undefined): string | null {
  if (v == null) return null
  const x = Math.round(v * 10) / 10
  return Object.keys(TIERS).find((k) => x >= TIERS[k].min) || 'poor'
}

const ROLE: Record<string, { label: string; color: string }> = {
  armor: { label: 'Armor', color: '#c8b05a' },
  inf: { label: 'Infantry', color: '#7fb85a' },
  recon: { label: 'Recon', color: '#52b8b4' },
  arty: { label: 'Artillery', color: '#d9824a' },
  aa: { label: 'Anti-air', color: '#a98bd6' },
  heli: { label: 'Helicopters', color: '#5b93e6' },
  jet: { label: 'Aircraft', color: '#a7b4c4' }
}

export function roleMeta(key: string): { label: string; color: string } {
  return ROLE[key] || { label: key.charAt(0).toUpperCase() + key.slice(1), color: '#6f7885' }
}

export function derive(c: PlayerCard): Derived {
  const b = c.basic || null
  const s = c.skill
  return {
    level: b?.level ?? c.level ?? null,
    elo: b?.elo ?? c.info?.elo ?? c.staleElo ?? null,
    eloAvg: b?.eloAvg ?? null,
    eloChange: b?.eloChange ?? null,
    winRate: b?.winRate ?? null,
    games: b?.games ?? null,
    kd: b?.kd ?? null,
    kdGames: b?.kdGames ?? 0,
    kdBand: kdBand(b?.kd, b?.kdGames ?? null),
    skill: s ? s.value : null,
    tier: s ? tierKey(s.value) : null,
    nation: c.nation?.current ?? null,
    dots: c.dots || [],
    loadingBasic: c.basicState === 'loading' || c.basicState === 'idle' || c.basicState === undefined,
    loadingForm: c.skillState === 'loading' || c.skillState === 'idle',
    basic: b,
    row: rowStats(b)
  }
}

/** Last-30 numbers for the row; falls back to all games if there are none yet */
function rowStats(b: BasicStats | null): Derived['row'] {
  const r = b?.recent
  const winRate = r && r.rated > 0 ? r.winRate : b?.winRate ?? null
  const rated = r && r.rated > 0 ? r.rated : b?.games ?? 0
  const wins = winRate != null && rated ? Math.round((winRate / 100) * rated) : null
  const useRecentKd = !!r && r.kd != null
  const kd = useRecentKd ? r!.kd : b?.kd ?? null
  const kdGames = useRecentKd ? r!.kdGames : b?.kdGames ?? 0
  return { winRate, wins, rated, kd, kdGames, kdBand: kdBand(kd, kdGames) }
}

export const fmtElo = (v: number | null | undefined): string => (v == null ? '—' : String(Math.round(v)))
export const fmtKd = (v: number | null | undefined): string => (v == null ? '—' : v.toFixed(2))
export const fmtPct = (v: number | null | undefined): string => (v == null ? '—' : Math.round(v) + '%')
export const fmtSkill = (v: number | null | undefined): string => (v == null ? '—' : v.toFixed(1))
export const fmtDelta = (v: number | null | undefined): string => (v == null ? '' : (v > 0 ? '▲ +' : v < 0 ? '▼ −' : '± ') + Math.abs(Math.round(v)))

/** Green for clearly good, amber for clearly bad; the middle stays plain */
export function goodBad(v: number | null | undefined, good: number, bad: number): string {
  if (v == null) return ''
  if (v >= good) return 'good'
  if (v <= bad) return 'bad'
  return ''
}

/** Colour of a result square from its score (−1 … +1) */
export function dotColor(score: number | null): string {
  if (score == null) return '#4a515c'
  const t = Math.min(1, Math.abs(score))
  const from = [106, 114, 126] // neutral
  const to = score >= 0 ? [34, 197, 94] : [239, 54, 58]
  const c = from.map((f, i) => Math.round(f + (to[i] - f) * Math.pow(t, 0.8)))
  return `rgb(${c[0]}, ${c[1]}, ${c[2]})`
}

export function dotTitle(d: GameDot, mapName?: (id: number) => string): string {
  const res = t(d.win == null ? 'Result unknown (unrated)' : d.victory ? `${d.victory === 'major' ? 'Major' : 'Minor'} ${d.win ? 'win' : 'loss'}` : d.win ? 'Win' : 'Loss')
  const parts = [res]
  if (d.mapId != null && mapName) parts.push(mapName(d.mapId))
  parts.push(tf('{n} min', { n: Math.round(d.minutes) }) + (d.early ? t(' (early end: not counted for K/D or skill)') : ''))
  if (d.kd != null) parts.push(`K/D ${d.kd.toFixed(2)}`)
  if (d.perf != null) parts.push(tf('performance {p} vs. their ELO', { p: (d.perf >= 0 ? '+' : '') + d.perf.toFixed(1) }))
  if (d.eloDelta != null) parts.push(`ELO ${d.eloDelta > 0 ? '+' : ''}${d.eloDelta}`)
  return parts.join('\n')
}

export function metSummary(m: Met | null | undefined): { short: string; long: string } | null {
  if (!m || !m.matches) return null
  const parts: string[] = []
  if (m.together) parts.push(tf('with you {w}W {l}L', { w: m.withWin, l: m.withLose }))
  if (m.against) parts.push(tf('against you {w}W {l}L (your result)', { w: m.vsWin, l: m.vsLose }))
  return {
    short: tf('Met {n}×', { n: m.matches }),
    long:
      tf(m.matches === 1 ? 'Played 1 game together: {parts}.' : 'Played {n} games together: {parts}.', { n: m.matches, parts: parts.join(', ') }) +
      (m.lastSeen ? tf(' Last seen {when}.', { when: ago(m.lastSeen) }) : '')
  }
}

export function ago(when: number | null | undefined): string {
  return agoText(when)
}

export function avg(xs: (number | null)[]): number | null {
  const v = xs.filter((x): x is number => x != null)
  return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null
}

/** Split a roster into teams; the local player's team is "yours" */
export function splitTeams(cards: PlayerCard[]): { yours: PlayerCard[]; enemy: PlayerCard[]; unknown: PlayerCard[]; yourTeam: string | null } {
  const me = cards.find((c) => c.isMe)
  const myTeam = me?.team && me.team !== 'Spectators' ? me.team : null
  const yours: PlayerCard[] = []
  const enemy: PlayerCard[] = []
  const unknown: PlayerCard[] = []
  for (const c of cards) {
    if (!c.team || c.team === 'Spectators') unknown.push(c)
    else if (myTeam ? c.team === myTeam : c.team === 'Alpha') yours.push(c)
    else enemy.push(c)
  }
  return { yours, enemy, unknown, yourTeam: myTeam }
}
