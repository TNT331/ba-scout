// Player cards: profile (/api/analysis/player) + skill score (/api/players/matches) + "met before"
import { computeDragon3, setKdPolicy, type DragonScore } from '@shared/dragon'
import type { GlobalStatus, PlayerCard, PlayerInfo, RecentMatch } from '@shared/ipc'
import { basicStats, makeDots, readCareer, readGame, type CareerInfo } from '@shared/stats/basic'
import type { MatchEntry } from '@shared/types/batrace'
import { nationOf, readMatch, unknownUnitIds } from '@shared/units/recent'
import { log, logOnce } from '../logger'
import { BlockedError, type AnalysisPlayer, type BatraceClient, type TrendPoint } from './batrace'
import type { Db } from './db'
import { sampleMatch, storedRaw } from './sampleStore'
import type { Tracker } from './tracker'
import type { MarkStore } from './marks'
import { MAP_BY_ID, gameMapName, isGameMap } from '@shared/maps'

// Map id → name
const MAP_NAMES = new Map<number, string>()
let mapDb: Db | null = null

export function loadMapNames(db: Db): void {
  mapDb = db
  try {
    const raw = db.meta('mapNames')
    if (!raw) return
    for (const [k, v] of Object.entries(JSON.parse(raw) as Record<string, string>)) MAP_NAMES.set(Number(k), v)
  } catch {
    /* relearn */
  }
}

function registerMapNames(list?: { mapId: number; mapName?: string }[]): void {
  let changed = false
  for (const m of list || []) {
    if (!m.mapName || MAP_NAMES.get(Number(m.mapId)) === m.mapName) continue
    MAP_NAMES.set(Number(m.mapId), m.mapName)
    changed = true
  }
  if (changed && mapDb) {
    try {
      mapDb.setMeta('mapNames', JSON.stringify(Object.fromEntries(MAP_NAMES)))
    } catch {
      /* relearn next time */
    }
  }
}

// The game log names maps its own way ("map: Riga"); BATRACE uses numeric ids
const LOG_MAPS = new Map<string, number>()
const norm = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]/g, '')

export function loadLogMaps(db: Db): void {
  try {
    const raw = db.meta('logMaps')
    if (raw) for (const [k, v] of Object.entries(JSON.parse(raw) as Record<string, number>)) LOG_MAPS.set(k, v)
  } catch {
    /* relearn */
  }
}

export function learnLogMap(logName: string, mapId: number | null | undefined): void {
  const k = norm(logName || '')
  if (!k || mapId == null || LOG_MAPS.get(k) === mapId) return
  LOG_MAPS.set(k, mapId)
  try {
    mapDb?.setMeta('logMaps', JSON.stringify(Object.fromEntries(LOG_MAPS)))
  } catch {
    /* relearn next time */
  }
}

/** The BATRACE map id for a map name from the game log, or null if we can't tell yet */
export function resolveMapId(logName: string | null | undefined): number | null {
  const k = norm(logName || '')
  if (!k) return null
  const learned = LOG_MAPS.get(k)
  if (learned != null) return learned
  let hit: number | null = null
  for (const [id, name] of MAP_NAMES) {
    const n = norm(name)
    if (!n) continue
    if (n === k) return id
    if (hit == null && n.length >= 4 && k.length >= 4 && (n.includes(k) || k.includes(n))) hit = id
  }
  return hit
}

export function mapName(id?: number): string {
  if (id == null) return ''
  if (MAP_BY_ID[Number(id)]) return MAP_BY_ID[Number(id)]
  const raw = MAP_NAMES.get(Number(id))
  return raw ? shownMap(raw) : 'Map #' + id
}

/** The game's own map name; a name we can't match is logged once so it can be added */
export function shownMap(raw: string): string {
  const name = gameMapName(raw)
  if (!isGameMap(name)) logOnce('map:' + raw, 'INFO', 'maps', 'Map name not in the game list: ' + raw)
  return name
}

/** Name only if we actually know it */
export function knownMapName(id: number): string | null {
  if (MAP_BY_ID[Number(id)]) return MAP_BY_ID[Number(id)]
  const raw = MAP_NAMES.get(Number(id))
  return raw ? shownMap(raw) : null
}

const r2 = (x: number): number => Math.round(x * 100) / 100

/** A remembered level is used for this long before the name search is asked again */
const LEVEL_FRESH_MS = 3 * 24 * 3600 * 1000
/** Live scouting refetches history page 1 when the cached copy is older than this (Q26) */
const LIVE_HISTORY_MS = 10 * 60 * 1000

/** /api/analysis/player → profile */
/** Leaderboard rank from player info */
function profileRank(info: unknown): number | null {
  const r = (info as { info?: { rank?: unknown } } | null)?.info?.rank
  return typeof r === 'number' && Number.isFinite(r) && r > 0 ? r : null
}

/** Their recent games as match-list entries, from the analysis trend (newest first). No map, length or teammates: only their own numbers */
export function fromTrend(pid: string, points: TrendPoint[]): MatchEntry[] {
  return points
    .filter((p) => p && p.matchId != null)
    .slice()
    .sort((a, b) => (b.endTime || 0) - (a.endTime || 0))
    .map((p) => ({
      matchId: p.matchId,
      data: {
        EndTime: p.endTime,
        Data: {
          [pid]: {
            Id: Number(pid),
            TeamId: 0,
            OldRating: p.ratingBefore,
            NewRating: p.ratingAfter,
            DestructionScore: p.destructionScore ?? 0,
            LossesScore: p.lossesScore ?? 0,
            ObjectivesCaptured: p.objectivesCaptured ?? 0
          }
        }
      }
    })) as MatchEntry[]
}

export function toInfo(stbid: string, a: AnalysisPlayer): PlayerInfo | null {
  if (!a || typeof a !== 'object' || (a.matchCount == null && !Array.isArray(a.trend?.points))) return null
  registerMapNames(a.mapPerformance)
  const points = Array.isArray(a.trend?.points) ? a.trend.points : []
  const latest = points[points.length - 1]
  const wins = points.filter((p) => p.won).length
  return {
    stbid,
    elo: latest?.ratingAfter != null ? r2(latest.ratingAfter) : null,
    matchCount: a.matchCount || points.length,
    winRate: points.length ? Math.round((wins / points.length) * 100) : 0,
    wins,
    losses: points.length - wins,
    kd: latest?.kdRatio != null ? r2(latest.kdRatio) : null,
    favUnits: (a.highlightUnits || []).slice(0, 5).map((u) => ({
      name: u.unitName || `Unit #${u.unitId}`,
      damage: Math.round(u.totalDamage || 0),
      spawns: u.spawnCount || 0
    })),
    categories: (a.categoryPreferences || [])
      .map((c) => ({ key: String(c.categoryKey || ''), pct: Number(c.percentage) || 0 }))
      .filter((c) => c.key)
      .sort((x, y) => y.pct - x.pct),
    mapStats: (a.mapPerformance || [])
      .slice()
      .sort((x, y) => y.matchCount - x.matchCount)
      .slice(0, 8)
      .map((m) => ({ mapId: m.mapId, name: m.mapName ? shownMap(m.mapName) : mapName(m.mapId), matchCount: m.matchCount, winRate: m.winRate })),
    recentMatches: points
      .slice(-20)
      .reverse()
      .map((p) => ({
        matchId: p.matchId,
        win: p.won,
        eloAfter: p.ratingAfter ?? null,
        eloDelta: p.ratingAfter != null && p.ratingBefore != null ? Math.round(p.ratingAfter - p.ratingBefore) : null,
        kd: p.kdRatio ?? null,
        destruction: p.destructionScore || 0,
        losses: p.lossesScore || 0,
        objectives: p.objectivesCaptured || 0,
        endTime: p.endTime
      }))
  }
}

/**
 * BATRACE's player analysis can lag behind their match list by a while after a game ends.
 * Games in the match list that are newer than the analysis' newest go on top, so a game you
 * just finished shows after Reload. Rated games only (the analysis lists only those).
 */
export function withNewGames(recent: RecentMatch[], hist: MatchEntry[], pid: string): RecentMatch[] {
  const have = new Set(recent.map((m) => String(m.matchId)))
  const newest = Math.max(0, ...recent.map((m) => (m.endTime < 1e12 ? m.endTime : m.endTime / 1000)))
  const extra: RecentMatch[] = []
  for (const e of hist) {
    const fid = String(e.matchId ?? '')
    if (!fid || have.has(fid)) continue
    const p = Object.values(e.data?.Data || {}).find((x) => String(x.Id) === pid)
    const end = Number(e.data?.EndTime) || 0
    if (!p || end <= newest) continue
    const before = Number(p.OldRating)
    const after = Number(p.NewRating)
    if (!Number.isFinite(before) || !Number.isFinite(after) || (before === 0 && after === 0)) continue
    const D = Number(p.DestructionScore) || 0
    const L = Number(p.LossesScore) || 0
    extra.push({
      matchId: e.matchId ?? fid,
      win: after > before,
      eloAfter: after,
      eloDelta: Math.round(after - before),
      kd: L > 0 ? Math.round((D / L) * 100) / 100 : null,
      destruction: D,
      losses: L,
      objectives: Number(p.ObjectivesCaptured) || 0,
      endTime: end
    })
  }
  if (!extra.length) return recent
  extra.sort((x, y) => y.endTime - x.endTime)
  return [...extra, ...recent].slice(0, 20)
}

/** Keys that might hold a profile picture (for the diagnostics log) */
function picKeys(o: unknown, path = '', depth = 0, out: string[] = []): string[] {
  if (!o || typeof o !== 'object' || depth > 3) return out
  for (const [k, v] of Object.entries(o as Record<string, unknown>)) {
    const key = path ? path + '.' + k : k
    if (/avatar|icon|pic|portrait|image|img|steam|emblem|badge/i.test(k)) out.push(`${key}=${String(typeof v === 'object' ? JSON.stringify(v) : v).slice(0, 120)}`)
    else if (v && typeof v === 'object' && !Array.isArray(v)) picKeys(v, key, depth + 1, out)
  }
  return out
}

export class PlayerService {
  /** Inactive players' old games (found by ID in their profile), this session only */
  private oldHist = new Map<string, MatchEntry[]>()
  constructor(
    private client: BatraceClient,
    private db: Db,
    private tracker: Tracker,
    private settings?: () => { kdMinMinutes: number },
    private marks?: MarkStore,
    private globalOf?: (pid: string) => GlobalStatus | null
  ) {}

  emptyCard(id: string, name: string, team?: string | null): PlayerCard {
    return {
      id,
      name,
      team: team ?? null,
      info: null,
      skill: null,
      infoState: 'idle',
      skillState: 'idle',
      met: this.tracker.met(id),
      mark: this.marks?.get(id) ?? null,
      globalMark: this.globalOf?.(id) ?? null
    }
  }

  /** Store per (player, match) so reopening it later reads from disk */
  saveCard(card: PlayerCard, fid: string | null): void {
    const at = Date.now()
    // Marks live in their own table (always read fresh); don't freeze one into the stored card
    card = { ...card, mark: undefined, globalMark: undefined }
    this.db.run('INSERT OR REPLACE INTO card (pid, fid, at, json) VALUES (?, ?, ?, ?)', [
      card.id,
      fid || '',
      at,
      JSON.stringify({ ...card, updatedAt: at })
    ])
    this.db.run(
      `INSERT INTO player (pid, name, names, first_seen, last_seen) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(pid) DO UPDATE SET
         name = CASE WHEN excluded.name <> '' THEN excluded.name ELSE player.name END,
         last_seen = excluded.last_seen`,
      [card.id, card.name || '', JSON.stringify(card.name ? [card.name] : []), at, at]
    )
    const elo = card.basic?.elo ?? card.info?.elo
    if (elo != null) {
      this.db.run('INSERT OR REPLACE INTO elo_snapshot (pid, at, elo, source) VALUES (?, ?, ?, ?)', [card.id, at, elo, 'analysis'])
    }
  }

  /** History list (no unit data) */
  private async history(pid: string, opts: { force?: boolean; full?: boolean; forceFirst?: boolean; live?: boolean } = {}): Promise<MatchEntry[]> {
    // Live scouting: page 1 again if our copy is older than 10 min (then the cached path below picks it up)
    if (opts.live && !opts.force) await this.client.refreshFirstPage(pid, LIVE_HISTORY_MS)
    const cached = !opts.force && (!opts.full || this.client.hasFullHistory(pid)) ? this.client.peekRecentHistory(pid) : null
    const list = cached || (await this.client.recentHistory(pid, { full: false, ...opts }))
    if (list.length) return list
    logOnce('nohist:' + pid, 'WARN', 'data', `no match history for ${pid}`)
    // BATRACE's match list can be empty while its analysis still lists their recent games (seen after the 1.5 game update)
    let trend = this.client.peek<AnalysisPlayer>('analysis:' + pid, 24 * 3600 * 1000)?.trend?.points
    if (!trend?.length) trend = (await this.client.analysisPlayer(pid).catch(() => null))?.trend?.points
    if (!trend?.length) return this.oldHist.get(pid) ?? list
    logOnce('trendhist:' + pid, 'INFO', 'data', `${pid}: no match list, using the ${trend.length} games in BATRACE's analysis instead`)
    return fromTrend(pid, trend)
  }

  /** Level we've seen for this player in the last few days (levels only go up, slowly) */
  private knownLevel(pid: string): number | null {
    const row = this.db.get<{ level: number; at: number }>('SELECT level, at FROM player_level WHERE pid = ?', [pid])
    return row && Date.now() - row.at < LEVEL_FRESH_MS ? row.level : null
  }
  /** How many lookups can run at once (BATRACE channels in use) */
  parallel(): number {
    return this.client.parallel?.() ?? 1
  }

  /** Remember the levels a name search returned (Search page too) */
  noteLevels(list: { id: number | string; level?: number }[] | undefined): void {
    for (const p of list || []) if (p.id != null) this.saveLevel(String(p.id), p.level)
  }
  private saveLevel(pid: string, level: number | null | undefined): void {
    if (level == null || !Number.isFinite(Number(level))) return
    this.db.run('INSERT OR REPLACE INTO player_level (pid, level, at) VALUES (?, ?, ?)', [pid, Number(level), Date.now()])
  }

  /** Row numbers and squares from history + career */
  private computeBasic(card: PlayerCard, hist: MatchEntry[], career: CareerInfo | null): void {
    const kdMin = this.kdMinMinutes()
    const prev = card.basic
    const { basic, games } = basicStats(card.id, hist, {
      kdMinMinutes: kdMin,
      career,
      level: prev?.level ?? card.level ?? null,
      fallbackElo: card.staleElo ?? null,
      mapName: (id) => mapName(id)
    })
    // Keep what the name search filled in earlier
    if (basic.level == null && prev?.level != null) basic.level = prev.level
    if (basic.elo == null && prev?.elo != null) basic.elo = prev.elo
    for (const g of games) {
      if (g.victoryLevel != null) logOnce(`victory:${g.victoryLevel}:${g.win}`, 'INFO', 'data', `VictoryLevel ${g.victoryLevel} seen on a ${g.win == null ? 'unrated' : g.win ? 'win' : 'loss'}`, { fid: g.fid })
    }
    card.basic = basic
    card.dots = makeDots(games, undefined, undefined, knownMapName)
  }

  /** Stage 1: the row's main numbers */
  /** Row numbers in full: recent games, then career numbers (search / player page) */
  async loadBasic(card: PlayerCard, force?: boolean): Promise<PlayerCard> {
    await this.loadQuick(card, force)
    await this.loadCareer(card, force)
    return card
  }

  /** First look, 1 request: their last 20 games give ELO, K/D, win rate, the squares and the skill score */
  /** `live`: live scouting (lobby / match), refetches history page 1 if it's older than 10 min (Q26) */
  async loadQuick(card: PlayerCard, force?: boolean, live = false): Promise<PlayerCard> {
    card.basicState = 'loading'
    try {
      const hist = await this.history(card.id, { force, live })
      let info = force ? null : this.client.peek<Record<string, unknown>>('info:' + card.id, 6 * 3600 * 1000)
      // No match history: their profile (1 request) now, so ELO shows in the first look instead of after every other step
      if (!info && !hist.length) {
        try {
          info = await this.client.playerInfo(card.id, force)
        } catch (e) {
          if (e instanceof BlockedError) throw e
          log('WARN', 'data', `player info failed for ${card.id}`, String((e as Error)?.message || e))
        }
      }
      const career = info ? readCareer(info) : null
      if (info) card.rank = profileRank(info)
      if (career?.level != null) this.saveLevel(card.id, career.level)
      if (career) card.careerState = 'done'
      // Opened by id with no name known: take it from their newest game
      if (!card.name) card.name = nameInGames(hist, card.id)
      this.computeBasic(card, hist, career)
      this.levelFromCache(card)
      if (hist.length) {
        this.recomputeSkill(card, hist)
        card.skillState = 'done'
      }
      card.basicState = hist.length || career ? 'done' : 'loading'
    } catch (e) {
      card.basicState = 'error'
      card.error = String((e as Error)?.message || e)
      log('WARN', 'scout', `recent games failed for ${card.id}`, card.error)
    }
    return card
  }

  /** Career numbers and level from player info (1 request) */
  async loadCareer(card: PlayerCard, force?: boolean): Promise<PlayerCard> {
    card.careerState = 'loading'
    try {
      const hist = await this.history(card.id)
      let career: CareerInfo | null = null
      try {
        const info = await this.client.playerInfo(card.id, force)
        career = readCareer(info)
        card.rank = profileRank(info)
        if (career.level != null) this.saveLevel(card.id, career.level)
        logOnce('career-keys', 'INFO', 'data', 'player info keys seen (first player)', { keys: career.keys, matched: career.found })
        const pics = picKeys(info)
        logOnce('avatar-keys', pics.length ? 'INFO' : 'WARN', 'data', pics.length ? 'player info has picture-like fields' : 'player info has no avatar / picture field', pics)
        for (const want of ['level', 'games', 'winRate', 'kd', 'avgElo']) {
          if (!(want in career.found)) logOnce('career-miss:' + want, 'WARN', 'data', `player info has no recognisable "${want}" field`)
        }
      } catch (e) {
        log('WARN', 'data', `player info failed for ${card.id}`, String((e as Error)?.message || e))
      }
      const first = hist[0]?.data?.Data ? Object.values(hist[0].data.Data).find((x) => String(x.Id) === card.id) : null
      if (first) {
        const pics = picKeys(first)
        logOnce('avatar-match', pics.length ? 'INFO' : 'WARN', 'data', pics.length ? 'match player data has picture-like fields' : 'match player data has no avatar / picture field', pics.length ? pics : Object.keys(first))
      }
      if (!hist.length && career?.games) log('WARN', 'data', `BATRACE sends no match history for ${card.id} but its profile says ${career.games} rated games, ELO ${career.elo != null ? Math.round(career.elo) : '?'}: showing those from the profile`)
      this.computeBasic(card, hist, career)
      this.levelFromCache(card)
      if (card.skillState === 'done') this.recomputeSkill(card, hist)
      card.careerState = career ? 'done' : 'error'
      card.basicState = hist.length || career ? 'done' : 'error'
      if (!hist.length && !career) card.error = 'No data on BATRACE'
    } catch (e) {
      card.careerState = 'error'
      log('WARN', 'scout', `career stats failed for ${card.id}`, String((e as Error)?.message || e))
    }
    return card
  }

  /** Page 2 of their history (games 21–40): fills the row's numbers out to 40 games and re-scores */
  async loadMore(card: PlayerCard, force?: boolean): Promise<void> {
    try {
      // Page 2 may already be cached (the units read fetches it): then this only tops the numbers up
      const hist = await this.history(card.id, { full: true, force, forceFirst: false })
      if (!force && hist.length <= (card.basic?.historyGames ?? 0)) return
      const career = (() => {
        const info = this.client.peek<Record<string, unknown>>('info:' + card.id, 24 * 3600 * 1000)
        return info ? readCareer(info) : null
      })()
      this.computeBasic(card, hist, career)
      if (card.skillState === 'done') this.recomputeSkill(card, hist)
    } catch (e) {
      log('WARN', 'data', `more history failed for ${card.id}`, String((e as Error)?.message || e))
    }
  }

  /** Level seen in the last few days, without a request (fills the row before any name search) */
  levelFromCache(card: PlayerCard): boolean {
    if (card.basic?.level != null) return true
    const lv = this.knownLevel(card.id)
    if (lv == null || !card.basic) return false
    card.basic.level = lv
    return true
  }

  /** Level from the name search, when player info didn't have it (1 request) */
  async loadLevel(card: PlayerCard): Promise<void> {
    if (card.basic?.level != null || !card.name) return
    if (this.levelFromCache(card)) return
    try {
      const res = await this.client.searchPlayers(card.name, 20)
      this.noteLevels(res?.players)
      const hit = (res?.players || []).find((p) => String(p.id) === card.id)
      if (hit?.level != null && card.basic) card.basic.level = hit.level
      if (hit?.rating != null && card.basic && card.basic.elo == null) card.basic.elo = Math.round(hit.rating)
      if (hit?.level == null) logOnce('nolevel:' + card.id, 'WARN', 'data', `no level found for ${card.name} (${card.id})`)
    } catch (e) {
      log('WARN', 'data', `level search failed for ${card.name}`, String((e as Error)?.message || e))
    }
  }

  /** Stage 2: recent form */
  /** Re-score skill after more full games were saved (e.g. by the units lookup) */
  async rescore(card: PlayerCard): Promise<void> {
    this.recomputeSkill(card, await this.history(card.id))
  }

  async loadForm(card: PlayerCard, force?: boolean): Promise<PlayerCard> {
    if (card.skillState !== 'done') card.skillState = 'loading'
    card.infoState = 'loading'
    try {
      let analysis: AnalysisPlayer | null = null
      try {
        analysis = await this.client.analysisPlayer(card.id, force)
        card.info = toInfo(card.id, analysis)
      } catch (e) {
        log('WARN', 'data', `analysis failed for ${card.id}`, String((e as Error)?.message || e))
      }
      card.infoState = card.info ? 'done' : 'error'
      let hist = await this.history(card.id)
      if (!hist.length) {
        // Inactive on BATRACE: try the newest games their profile still lists by ID (older ones are gone)
        hist = await this.loadOldGames(card)
        card.inactive = true
      } else if (!this.oldHist.has(card.id)) card.inactive = false
      if (!card.name) card.name = nameInGames(hist, card.id)
      // Games rebuilt from the analysis: fill K/D, win rate and squares, and let the next step read their nation
      if (hist.length && !card.basic?.historyGames) {
        const info = this.client.peek<Record<string, unknown>>('info:' + card.id, 24 * 3600 * 1000)
        this.computeBasic(card, hist, info ? readCareer(info) : null)
        this.levelFromCache(card)
        if (!card.nation?.current) card.nationState = 'idle'
      }
      this.recomputeSkill(card, hist, analysis)
      card.skillState = 'done'
    } catch (e) {
      card.skillState = 'error'
      card.error = String((e as Error)?.message || e)
    }
    return card
  }

  /** Old games by ID from the profile's last_fights_data (2 tries at most: very old IDs are gone from BATRACE) */
  private async loadOldGames(card: PlayerCard): Promise<MatchEntry[]> {
    const have = this.oldHist.get(card.id)
    if (have) return have
    const info = this.client.peek<Record<string, unknown>>('info:' + card.id, 24 * 3600 * 1000)
    const raw = info?.last_fights_data
    const ids = (Array.isArray(raw) ? raw : [])
      .map((x) => String(x))
      .filter((x) => /^\d+$/.test(x))
      .sort((a, b) => Number(b) - Number(a))
    const out: MatchEntry[] = []
    for (const fid of ids.slice(0, 6)) {
      try {
        const res = await this.client.matchById(fid)
        const mi = res?.matchInfo
        if (mi?.Data && Object.values(mi.Data).some((p) => String(p.Id) === card.id)) out.push({ matchId: fid, data: mi })
        else if (!out.length) break
      } catch (e) {
        if (e instanceof BlockedError) throw e
        if (!out.length) break
      }
      if (out.length >= 5) break
    }
    card.oldGames = out.length ? { count: out.length, at: Math.max(...out.map((m) => Number(m.data?.EndTime) || 0)) * 1000 || null } : null
    log('INFO', 'data', `${card.id}: inactive on BATRACE; ${out.length} old game(s) found from ${ids.length} listed in the profile`)
    this.oldHist.set(card.id, out)
    if (out.length) {
      const career = info ? readCareer(info) : null
      this.computeBasic(card, out, career)
      this.levelFromCache(card)
      if (!card.nation?.current) card.nationState = 'idle'
    }
    return out
  }

  /** Skill score + coloured squares from history (+ full games on disk) */
  recomputeSkill(card: PlayerCard, hist: MatchEntry[], analysis?: AnalysisPlayer | null): void {
    if (card.info) {
      const merged = withNewGames(card.info.recentMatches, hist, card.id)
      if (merged !== card.info.recentMatches) {
        card.info.recentMatches = merged
        // Their rating after the newest game is their rating now
        if (merged[0]?.eloAfter != null) card.info.elo = merged[0].eloAfter
        log('INFO', 'data', `${card.id}: newer games than BATRACE's analysis added from the match list`)
      }
    }
    analysis ??= this.client.peek<AnalysisPlayer>('analysis:' + card.id, 24 * 3600 * 1000)
    const kdMin = this.kdMinMinutes()
    setKdPolicy({ minMinutes: kdMin })
    const r = computeDragon3({
      stbid: card.id,
      matches: hist,
      full: storedRaw(this.db, hist.slice(0, 40).map((m) => String(m.matchId ?? ''))),
      categoryPreferences: analysis?.categoryPreferences,
      highlightUnits: analysis?.highlightUnits
    })
    card.skill = 'error' in r ? null : (r as DragonScore)
    const perf = new Map<string, number>()
    for (const row of card.skill?.rows || []) if (row.perf != null) perf.set(String(row.fid), row.perf)
    const won = new Map<string, boolean>()
    for (const p of analysis?.trend?.points || []) won.set(String(p.matchId), !!p.won)
    const games = hist
      .map((e) => readGame(e, card.id, kdMin))
      .filter((g): g is NonNullable<typeof g> => !!g && !!g.fid)
      .sort((a, b) => (b.at || 0) - (a.at || 0))
    card.dots = makeDots(games, perf, won, knownMapName)
    this.refreshMapNames(card)
  }

  /** Map names are learned as analyses come in (from any player), so fill in ones we didn't know before */
  refreshMapNames(card: PlayerCard): void {
    if (card.basic) card.basic.maps = card.basic.maps.map((m) => ({ ...m, name: mapName(m.mapId) }))
    if (card.dots) for (const d of card.dots) if (d.mapId != null && !d.mapName) d.mapName = knownMapName(d.mapId) || undefined
  }

  /** Stage 3: nation */
  async loadNation(card: PlayerCard, force?: boolean, withMore = true): Promise<PlayerCard> {
    card.nationState = 'loading'
    try {
      if (withMore) await this.loadMore(card, force)
      const hist = await this.history(card.id)
      const fids = hist.map((m) => String(m.matchId ?? '')).filter(Boolean)
      for (const fid of fids.slice(0, 2)) {
        try {
          await sampleMatch(this.client, this.db, fid)
        } catch (e) {
          if (e instanceof BlockedError) throw e
        }
      }
      const stored = storedRaw(this.db, fids.slice(0, 10))
      const reads = fids
        .slice(0, 10)
        .filter((f) => stored[f])
        .map((f) => readMatch(card.id, f, stored[f]))
        .filter((x): x is NonNullable<typeof x> => !!x)
      for (const r of reads) for (const id of unknownUnitIds(r)) logOnce('unit:' + id, 'WARN', 'data', `unit id ${id} isn't in the bundled game data (game updated?)`, { fid: r.fid })
      card.nation = nationOf(reads)
      if (!card.nation.current) logOnce('nonation:' + card.id, 'WARN', 'data', `couldn't tell nation for ${card.id} from ${reads.length} full games`)
      card.nationState = 'done'
      this.recomputeSkill(card, hist)
    } catch (e) {
      card.nationState = 'error'
      if (e instanceof BlockedError) throw e
    }
    return card
  }

  private kdMinMinutes(): number {
    return this.settings?.().kdMinMinutes || 20
  }

  /** One player, all stages (search / player page) */
  /** `gate`: awaited before each step (favourites refresh waits there while live scouting runs) */
  async fullCard(stbid: string, opts: { name?: string; refresh?: boolean; gate?: () => Promise<void> } = {}): Promise<PlayerCard> {
    const card = this.emptyCard(stbid, opts.name || '')
    await opts.gate?.()
    await this.loadBasic(card, opts.refresh)
    await opts.gate?.()
    await this.loadLevel(card)
    await opts.gate?.()
    await this.loadForm(card, opts.refresh)
    await opts.gate?.()
    await this.loadNation(card, opts.refresh).catch(() => undefined)
    this.saveCard(card, null)
    return card
  }

  /** Stored card, if computed within maxAgeMs */
  cached(pid: string, maxAgeMs = 30 * 60 * 1000): PlayerCard | null {
    const row = this.db.get<{ at: number; json: string }>('SELECT at, json FROM card WHERE pid = ? ORDER BY at DESC LIMIT 1', [pid])
    if (!row || Date.now() - row.at > maxAgeMs) return null
    try {
      const c = JSON.parse(row.json) as PlayerCard & { dragon?: DragonScore }
      // Cards from older versions (no `basic`) are recomputed
      if (!('skill' in c) || !('basic' in c)) return null
      return { ...c, met: this.tracker.met(pid), mark: this.marks?.get(pid) ?? null, globalMark: this.globalOf?.(pid) ?? null }
    } catch {
      return null
    }
  }

  /** When this player's card was last saved, or null */
  cachedAt(pid: string): number | null {
    return this.db.get<{ at: number }>('SELECT at FROM card WHERE pid = ? ORDER BY at DESC LIMIT 1', [pid])?.at ?? null
  }

  knownName(pid: string): string {
    return this.db.get<{ name: string }>('SELECT name FROM player WHERE pid = ?', [pid])?.name || ''
  }
}

/** A player's in-game name from their newest game that lists it ('' if none) */
function nameInGames(hist: MatchEntry[], pid: string): string {
  for (const e of hist) {
    const n = Object.values(e?.data?.Data || {}).find((p) => String(p.Id) === pid)?.Name
    if (n) return String(n).slice(0, 64)
  }
  return ''
}
