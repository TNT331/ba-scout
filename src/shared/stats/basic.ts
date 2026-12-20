// The row's numbers, and the coloured last-10 squares
import type { BasicStats, GameDot } from '../ipc'
import { num, type MatchEntry, type PlayerData } from '../types/batrace'

const teamOf = (p: PlayerData): number => (p.TeamId == null ? 0 : p.TeamId)
const hasRating = (p: PlayerData): boolean => typeof p.OldRating === 'number' && typeof p.NewRating === 'number'
const isRated = (p: PlayerData): boolean => hasRating(p) && Math.abs((p.NewRating as number) - (p.OldRating as number)) >= 0.01
const r2 = (x: number): number => Math.round(x * 100) / 100

// K/D bands

export interface KdBand {
  /** 0 = fine, 1 trading negative, 2 very poorly, 3 suspected griefing, 4 possible griefer */
  level: 0 | 1 | 2 | 3 | 4
  label: string
  note: string
  /** 2.0+ average: flagged as abnormally high */
  abnormal?: boolean
  /** Positive trading: 1 trading well (1.1+), 2 very well (1.2+), 3 high K/D (1.3+), 4 tactician (1.5+), 5 abnormal (2.0+) */
  good?: 1 | 2 | 3 | 4 | 5
}

// colour scale (K/D and win rate share it)

/** Scale step -4 … +5 → CSS class (sc-n4 … sc-p5), '' for even */
export function scaleCls(step: number): string {
  return step < 0 ? 'sc-n' + -step : step > 0 ? 'sc-p' + step : ''
}

/** CSS classes for a K/D value */
export function kdCls(b: KdBand): string {
  return ('kd' + b.level + ' ' + scaleCls(b.good || -b.level)).trim()
}

/** Win rate (%) → scale step */
export const WR_STEPS = { neg: [46, 42, 38, 34], pos: [54, 57, 60, 65, 70] }
export function wrStep(wr: number | null | undefined): number {
  if (wr == null) return 0
  for (let i = WR_STEPS.pos.length - 1; i >= 0; i--) if (wr >= WR_STEPS.pos[i]) return i + 1
  for (let i = WR_STEPS.neg.length - 1; i >= 0; i--) if (wr < WR_STEPS.neg[i]) return -(i + 1)
  return 0
}
export const wrCls = (wr: number | null | undefined): string => scaleCls(wrStep(wr))

/** Average K/D at or above this is flagged as abnormal (needs ABNORMAL_MIN_GAMES long games) */
export const ABNORMAL_KD = 2.0
export const ABNORMAL_MIN_GAMES = 5

/** "Possible griefer" needs at least this many games in their history */
export const GRIEFER_MIN_GAMES = 5

/** games: how many games the K/D covers; under GRIEFER_MIN_GAMES the worst label isn't used */
export function kdBand(kd: number | null | undefined, games?: number | null): KdBand {
  if (kd == null) return { level: 0, label: '', note: '' }
  // Warning bands: coloured, with a short label in the row
  if (kd < 0.6 && (games == null || games >= GRIEFER_MIN_GAMES)) return { level: 4, label: 'Possible griefer', note: 'Possible griefer: loses far more than they destroy, game after game' }
  if (kd < 0.65) return { level: 3, label: 'Suspected griefing', note: 'Suspected griefing: their trades are badly one-sided' }
  if (kd < 0.8) return { level: 2, label: 'Trading very poorly', note: 'Trading very poorly: gives away much more than they take' }
  if (kd < 0.9) return { level: 1, label: 'Trading negative', note: 'Trading negative: loses a bit more than they destroy' }
  // Around even: tooltip only, not coloured; 1.1+ goes green
  if (kd < 1.0) return { level: 0, label: '', note: 'Average, slightly negative: close to even, leaning to losses' }
  if (kd < 1.05) return { level: 0, label: '', note: 'Average: trades about even' }
  if (kd < 1.1) return { level: 0, label: '', note: 'Average, slightly positive: close to even, leaning to kills' }
  if (kd < 1.2) return { level: 0, good: 1, label: '', note: 'Trading well: usually comes out ahead' }
  if (kd < 1.3) return { level: 0, good: 2, label: '', note: 'Trading very well: clearly wins most trades' }
  if (kd < 1.5) return { level: 0, good: 3, label: '', note: 'High K/D: consistently strong trades' }
  if (kd < ABNORMAL_KD) return { level: 0, good: 4, label: '', note: 'Tactician: out-trades nearly everyone they face' }
  return { level: 0, good: 5, label: '', abnormal: true, note: 'Abnormally high K/D' }
}

/** How much a bad K/D pulls a game's colour toward red (same bands as above) */
function kdPenalty(kd: number | null): number {
  if (kd == null) return 0
  if (kd < 0.6) return -0.6
  if (kd < 0.65) return -0.45
  if (kd < 0.8) return -0.3
  if (kd < 0.9) return -0.15
  return 0
}

// victory level

/** BATRACE's VictoryLevel → major / minor */
export const VICTORY_LEVELS: Record<number, 'major' | 'minor'> = {}

// one game

export interface GameRow extends GameDot {
  rated: boolean
  D: number
  L: number
  oldRating: number | null
  newRating: number | null
  victoryLevel: number | null
}

export function readGame(entry: MatchEntry, pid: string, kdMinMinutes: number): GameRow | null {
  const d = entry?.data
  const p = Object.values(d?.Data || {}).find((x) => String(x.Id) === pid)
  if (!d || !p) return null
  const t = teamOf(p)
  if (t !== 0 && t !== 1) return null // spectating
  const rated = isRated(p)
  const D = num(p.DestructionScore)
  const L = num(p.LossesScore)
  const minutes = num(d.TotalPlayTimeInSec) / 60
  const vl = d.VictoryLevel ?? null
  const end = num(d.EndTime)
  return {
    fid: String(entry.matchId ?? ''),
    at: end ? end * 1000 : null,
    mapId: d.MapId ?? null,
    win: rated ? (p.NewRating as number) > (p.OldRating as number) : null,
    victory: vl != null ? VICTORY_LEVELS[vl] ?? null : null,
    minutes: Math.round(minutes * 10) / 10,
    // No length known (a game rebuilt from BATRACE's analysis trend): can't tell an early surrender, so it counts
    early: d.TotalPlayTimeInSec == null ? false : minutes < kdMinMinutes,
    kd: D === 0 && L === 0 ? null : L > 0 ? r2(D / L) : null,
    eloDelta: rated ? Math.round((p.NewRating as number) - (p.OldRating as number)) : null,
    perf: null,
    score: null,
    rated,
    D,
    L,
    oldRating: hasRating(p) ? (p.OldRating as number) : null,
    newRating: hasRating(p) ? (p.NewRating as number) : null,
    victoryLevel: vl
  }
}

/** Colour score for one game, −1 … +1 */
export function dotScore(g: Pick<GameDot, 'win' | 'victory' | 'perf' | 'kd' | 'early'>): number | null {
  if (g.win == null && g.perf == null) return null
  const r = g.win == null ? 0 : (g.win ? 1 : -1) * (g.victory === 'major' ? 1 : g.victory === 'minor' ? 0.55 : 0.75)
  const p = g.perf == null ? null : Math.max(-1, Math.min(1, g.perf / 1.5))
  const base = p == null ? r * 0.8 : 0.55 * r + 0.45 * p
  const pen = g.early ? 0 : kdPenalty(g.kd)
  return Math.round(Math.max(-1, Math.min(1, base + pen)) * 100) / 100
}

// career info (BATRACE /api/players/info)

export interface CareerInfo {
  level: number | null
  games: number | null
  wins: number | null
  winRate: number | null
  kd: number | null
  avgElo: number | null
  /** Current ELO from player info ("rating"): used when there's no recent game to read it from */
  elo: number | null
  /** Every key we saw, for the diagnostics log */
  keys: string[]
  /** Which of the above were found, and under which key */
  found: Record<string, string>
}

/** BATRACE's player info has no documentation, so look for the numbers under the names they'd plausibly have */
export function readCareer(info: unknown): CareerInfo {
  const flat = new Map<string, number>()
  const keys: string[] = []
  const walk = (o: unknown, path: string, depth: number): void => {
    if (!o || typeof o !== 'object' || depth > 3) return
    for (const [k, v] of Object.entries(o as Record<string, unknown>)) {
      const key = path ? path + '.' + k : k
      if (typeof v === 'number' && Number.isFinite(v)) {
        keys.push(key)
        flat.set(k.toLowerCase(), v)
        flat.set(key.toLowerCase(), v)
      } else if (typeof v === 'string' && v.trim() && !Number.isNaN(Number(v))) {
        keys.push(key)
        flat.set(k.toLowerCase(), Number(v))
      } else if (v && typeof v === 'object' && !Array.isArray(v)) walk(v, key, depth + 1)
    }
  }
  walk(info, '', 0)
  const found: Record<string, string> = {}
  const pick = (name: string, cands: string[]): number | null => {
    for (const c of cands) {
      const v = flat.get(c.toLowerCase())
      if (v != null) {
        found[name] = c
        return v
      }
    }
    return null
  }
  const level = pick('level', ['level', 'lvl', 'accountLevel', 'playerLevel', 'rank_level'])
  const games = pick('games', ['matchCount', 'matches', 'totalMatches', 'gamesPlayed', 'games', 'battles', 'totalGames', 'rating_games', 'ratingGames'])
  let wins = pick('wins', ['wins', 'win', 'victories', 'totalWins', 'winCount'])
  const losses = pick('losses', ['losses', 'loss', 'defeats', 'totalLosses', 'loseCount', 'lossCount'])
  let winRate = pick('winRate', ['winRate', 'winrate', 'win_rate', 'winPercent'])
  const kd = pick('kd', ['kd', 'kdRatio', 'kdr', 'killDeathRatio'])
  const avgElo = pick('avgElo', ['avgRating', 'averageRating', 'avgElo', 'meanRating', 'ratingAvg'])
  const elo = pick('elo', ['info.rating', 'rating', 'elo', 'currentRating'])
  if (wins != null && games == null && losses != null) found.games = 'wins+losses'
  const g = games ?? (wins != null && losses != null ? wins + losses : null)
  if (winRate != null && winRate <= 1) winRate *= 100
  if (winRate == null && wins != null && g) winRate = (wins / g) * 100
  if (wins == null && winRate != null && g) wins = Math.round((winRate / 100) * g)
  return { level, games: g, wins, winRate: winRate != null ? Math.round(winRate) : null, kd, avgElo, elo, keys, found }
}

// the row

/** "Recent" = their last 30 games (fewer if that's all they have) */
export const RECENT = 30

export function basicStats(
  pid: string,
  history: MatchEntry[],
  opts: { kdMinMinutes: number; career?: CareerInfo | null; level?: number | null; fallbackElo?: number | null; mapName: (id: number) => string }
): { basic: BasicStats; games: GameRow[] } {
  const games = history
    .map((e) => readGame(e, pid, opts.kdMinMinutes))
    .filter((g): g is GameRow => !!g && !!g.fid)
    .sort((a, b) => (b.at || 0) - (a.at || 0))
  const rated = games.filter((g) => g.rated)
  // K/D: rated games over the cutoff; if they hardly play rated, all games over the cutoff
  const kdPool = (rated.length >= 5 ? rated : games).filter((g) => !g.early)
  const kdOf = (list: GameRow[]): number | null => {
    const D = list.reduce((s, g) => s + g.D, 0)
    const L = list.reduce((s, g) => s + g.L, 0)
    return L > 0 ? r2(D / L) : null
  }
  const wins = rated.filter((g) => g.win).length
  const lastN = games.slice(0, RECENT)
  const lastNRated = rated.slice(0, RECENT)
  const recentKdPool = lastN.filter((g) => !g.early)
  const c = opts.career
  const careerWins = c?.games && c.games >= rated.length && c.winRate != null

  // Map win rates over rated games
  const byMap = new Map<number, { games: number; wins: number }>()
  for (const g of rated) {
    if (g.mapId == null) continue
    const m = byMap.get(g.mapId) || { games: 0, wins: 0 }
    m.games++
    if (g.win) m.wins++
    byMap.set(g.mapId, m)
  }

  const basic: BasicStats = {
    level: c?.level ?? opts.level ?? null,
    // Newest rated game; else the last ELO we knew; else player info's current rating (BATRACE sometimes has no history)
    elo: rated[0]?.newRating != null ? Math.round(rated[0].newRating) : opts.fallbackElo ?? (c?.elo != null ? Math.round(c.elo) : null),
    eloAvg: c?.avgElo != null ? Math.round(c.avgElo) : rated.length ? Math.round(rated.reduce((s, g) => s + (g.newRating || 0), 0) / rated.length) : null,
    eloAvgFrom: c?.avgElo != null ? 'career' : rated.length ? 'history' : null,
    eloAvgGames: c?.avgElo != null ? c.games || 0 : rated.length,
    eloChange:
      lastNRated.length >= 2 && lastNRated[0].newRating != null && lastNRated[lastNRated.length - 1].oldRating != null
        ? Math.round((lastNRated[0].newRating as number) - (lastNRated[lastNRated.length - 1].oldRating as number))
        : null,
    winRate: careerWins ? (c?.winRate as number) : rated.length ? Math.round((wins / rated.length) * 100) : null,
    wins: careerWins ? c?.wins ?? Math.round(((c?.winRate as number) / 100) * (c?.games as number)) : wins,
    games: careerWins ? (c?.games as number) : rated.length || c?.games || 0,
    winFrom: careerWins ? 'career' : rated.length ? 'history' : null,
    kd: kdOf(kdPool),
    kdGames: kdPool.length,
    kdCareer: c?.kd ?? null,
    recent: {
      games: lastN.length,
      rated: lastNRated.length,
      winRate: lastNRated.length ? Math.round((lastNRated.filter((g) => g.win).length / lastNRated.length) * 100) : null,
      kd: kdOf(recentKdPool),
      kdGames: recentKdPool.length,
      eloChange: null
    },
    maps: [...byMap]
      .map(([mapId, m]) => ({ mapId, name: opts.mapName(mapId), games: m.games, winRate: Math.round((m.wins / m.games) * 100) }))
      .sort((a, b) => b.games - a.games)
      .slice(0, 8),
    historyGames: games.length
  }
  basic.recent.eloChange = basic.eloChange
  return { basic, games }
}

/** Recent games (up to 30), oldest → newest, scored with whatever performance we know */
export function makeDots(
  games: GameRow[],
  perfByFid?: Map<string, number>,
  wonByFid?: Map<string, boolean>,
  mapName?: (id: number) => string | null
): GameDot[] {
  return games
    .slice(0, RECENT)
    .reverse()
    .map((g) => {
      const win = g.win ?? wonByFid?.get(g.fid) ?? null
      const perf = perfByFid?.get(g.fid) ?? null
      const dot: GameDot = {
        fid: g.fid,
        at: g.at,
        mapId: g.mapId,
        mapName: (g.mapId != null && mapName?.(g.mapId)) || undefined,
        win,
        victory: g.victory,
        minutes: g.minutes,
        early: g.early,
        kd: g.kd,
        eloDelta: g.eloDelta,
        perf: perf != null ? Math.round(perf * 100) / 100 : null,
        score: null
      }
      dot.score = dotScore(dot)
      return dot
    })
}

// possible smurf

/** Low account level with a strong record: likely a second account of an experienced player */
export const SMURF = { maxLevel: 30, minKd: 1.4, minWinRate: 60, minKdGames: 5, minGames: 8 }

export interface SmurfFlag {
  level: number
  kd: number
  winRate: number
}

/** Possible smurf: level ≤ 30, K/D ≥ 1.4 and win rate ≥ 60% */
export function smurfCheck(b: BasicStats | null | undefined, levelFallback?: number | null): SmurfFlag | null {
  if (!b) return null
  const level = b.level ?? levelFallback ?? null
  if (level == null || level > SMURF.maxLevel) return null
  const kd = b.recent.kdGames >= SMURF.minKdGames ? b.recent.kd : b.kdGames >= SMURF.minKdGames ? b.kd : null
  const winRate = b.recent.rated >= SMURF.minGames ? b.recent.winRate : b.games >= SMURF.minGames ? b.winRate : null
  if (kd == null || winRate == null) return null
  return kd >= SMURF.minKd && winRate >= SMURF.minWinRate ? { level, kd, winRate } : null
}
