// BATRACE API client
import { APP_VERSION } from '../appVersion'
import { app, net } from 'electron'
import type { Db } from './db'
import type { CategoryPreference, HighlightUnit, MatchEntry, MatchInfo } from '@shared/types/batrace'
import type { LimitTest } from '@shared/ipc'
import { CLIENT_ID, CLIENT_ID_2 } from '../clientIds'
import { log } from '../logger'
import { rememberMatch, storedRaw } from './sampleStore'

const BASE = process.env.BA_BATRACE_BASE || 'https://bot.batrace.top'

/** BATRACE access codes (sent as X-Client), from clientIds.ts */
export { CLIENT_ID, CLIENT_ID_2 }

/** How long an empty match list is trusted before asking again */
const EMPTY_LIST_TTL_MS = 2 * 60 * 1000
/** Waits before asking again for a match list that came back empty */
const EMPTY_RETRY_MS = [4000, 15000]
const CLIENT_HEADERS = (clientId: string): Record<string, string> => ({
  'User-Agent': `BAScout/${APP_VERSION}`,
  'X-Client': clientId
})
/** What a request is, in words (rate limit test output) */
const KIND_LABEL = (url: string): string =>
  url.startsWith('/api/players/matches')
    ? 'match history'
    : url.startsWith('/api/players/info')
      ? 'player info'
      : url.startsWith('/api/analysis/player')
        ? 'form analysis'
        : url.startsWith('/api/match?')
          ? 'full games'
          : 'search'

/** The rate limit test looks this player up (real data, like a scout) */
const TEST_PLAYER = 'TNT331'

/** The channels' names: Alpha (main access code) and Beta (second access code) */
export const CHANNEL_NAME = { 1: 'Alpha', 2: 'Beta' } as const

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
/** Rate limit test progress, straight to the Quickstart terminal (and the log) */
const say = (msg: string): void => {
  console.log(`[rate limit test] ${msg}`)
  log('INFO', 'api', `rate limit test: ${msg}`)
}

/** A real CAPTCHA page (plain 5xx / maintenance pages don't count) */
export function isCaptchaHtml(text: unknown): boolean {
  if (typeof text !== 'string' || !text) return false
  return (
    text.includes('TencentEOCaptchaWidget') ||
    text.includes('EO-Bot-Captcha-Token') ||
    text.includes('Security Verification') ||
    text.includes('__tst_status')
  )
}

export class CaptchaError extends Error {
  constructor() {
    super('BATRACE is asking for a CAPTCHA')
    this.name = 'CaptchaError'
  }
}

/** 404 + JSON: BATRACE is fine, this player/match just has no data (new account, no rated games) */
export class NotFoundError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'NotFoundError'
  }
}

/** 429: BATRACE (or the official API behind it) wants us to slow down; that channel pauses for `ms` */
export class RateLimitError extends Error {
  constructor(public ms: number) {
    super(`BATRACE asked us to slow down (429); pausing ${Math.round(ms / 1000)} s`)
    this.name = 'RateLimitError'
  }
}

/** Default pause after a 429 without a Retry-After header, and the longest we'll honour */
const RATE_PAUSE_MS = 20_000
const RATE_PAUSE_MAX_MS = 5 * 60_000

// Adaptive pacing (per channel)
const BUDGET_START = 50
const BUDGET_MIN = 12
/** 2x the normal ~50 a minute: the most BATRACE agreed to (only reachable with a dev spacing under 1.2 s) */
const BUDGET_MAX = 100
const BUDGET_STEP = 5
const BUDGET_QUIET_MS = 3 * 60_000
/** 429s within this long of the last one are the same event */
const STRIKE_SAME_MS = 15_000
// Full games (/api/match)
const GAMES_START = 50
const GAMES_MIN = 6
// Its Retry-After is short (~10 s), so it counts bursts too
/** Both channels at their 1.2 s: one full game every 0.6 s, until a 429 says otherwise */
const GAMES_GAP_START = 600
const GAMES_GAP_MIN = 600
const GAMES_GAP_MAX = 6000

/** Channel Beta's first request gets this long (an unknown identifier gets no answer at all) */
const FIRST_TIMEOUT_MS = 8_000

/** Full games are paused (429): the request leaves the channel queue and waits for a new slot */
class GamesPausedError extends Error {
  constructor() {
    super('full games paused')
    this.name = 'GamesPausedError'
  }
}

/** Channel Beta can't be used right now: the request goes to channel Alpha instead */
class ChannelOffError extends Error {
  constructor(why: string) {
    super(why)
    this.name = 'ChannelOffError'
  }
}

/** One client identifier: its own serial queue, spacing, 429 pause and per-minute budget */
interface Channel {
  n: 1 | 2
  clientId: string
  queue: Promise<unknown>
  lastAt: number
  /** Queued or running right now */
  pending: number
  coolUntil: number
  /** When each request of the last minute went out */
  stamps: number[]
  perMin: number
  budgetLoaded: boolean
  lastStrike: number
  lastRaise: number
  /** Got a real answer at least once this session */
  verified: boolean
  /** Why it's off for this session (channel Beta only) */
  off: string | null
  /** A request is on its way right now */
  busy: boolean
  /** Last answer: fine / not (null: nothing sent yet) */
  ok: boolean | null
  message: string | null
  requests: number
}

/** One channel, for the status line under the menu */
export interface ChannelHealth {
  n: 1 | 2
  clientId: string
  /** idle: nothing sent yet · ok · paused: waiting out a 429 · bad: last request failed · off */
  state: 'idle' | 'ok' | 'paused' | 'bad' | 'off'
  message: string | null
  requests: number
  perMin: number
}
const newChannel = (n: 1 | 2, clientId: string): Channel => ({
  n,
  clientId,
  queue: Promise.resolve(),
  lastAt: 0,
  pending: 0,
  coolUntil: 0,
  stamps: [],
  perMin: BUDGET_START,
  budgetLoaded: false,
  lastStrike: 0,
  lastRaise: 0,
  verified: n === 1,
  off: null,
  busy: false,
  ok: null,
  message: null,
  requests: 0
})

/** 403: blocked by their firewall; retrying right away won't help */
export class BlockedError extends Error {
  constructor() {
    super('BATRACE refused the request (403) — try again later')
    this.name = 'BlockedError'
  }
}

export interface TrendPoint {
  matchId: string | number
  won: boolean
  ratingBefore?: number
  ratingAfter?: number
  kdRatio?: number
  dmr?: number
  destructionScore?: number
  lossesScore?: number
  objectivesCaptured?: number
  endTime: number
}

export interface AnalysisPlayer {
  matchCount?: number
  trend?: { points?: TrendPoint[] }
  highlightUnits?: (HighlightUnit & { unitName?: string; totalDamage?: number; spawnCount?: number; avgRoi?: number })[]
  categoryPreferences?: (CategoryPreference & { percentage?: number })[]
  mapPerformance?: { mapId: number; mapName?: string; matchCount: number; winRate: number }[]
  playStyle?: unknown
}

export interface SearchHit {
  id: number | string
  name: string
  level?: number
  rating?: number
  rating_games?: number
  updated_at?: string
}

export interface ApiHealth {
  ok: boolean | null
  at: number | null
  message: string | null
  /** Real requests sent since launch (cache hits don't count) */
  requests: number
  /** Learned requests-per-minute budget, channel Alpha (see Adaptive pacing) */
  perMin?: number
  /** Channel Beta's learned budget, while it's on */
  perMin2?: number
  /** A rate limit has been seen, so perMin is learned rather than the starting guess */
  paced?: boolean
  /** Channels in use right now (2 = channel Beta on) */
  channels?: number
  /** Why channel Beta switched itself off this session */
  secondOff?: string | null
  /** Each channel's status (channel Alpha, then channel Beta) */
  ch?: ChannelHealth[]
  /** Full games' learned budget (shared by both channels) */
  gamesPerMin?: number
}

function dedupe(list: MatchEntry[]): MatchEntry[] {
  const seen = new Set<string>()
  return list.filter((m) => {
    const id = String(m.matchId ?? '')
    if (!id || seen.has(id)) return false
    seen.add(id)
    return true
  })
}

export class BatraceClient {
  private health_: ApiHealth = { ok: null, at: null, message: null, requests: 0 }
  private ch: [Channel, Channel] = [newChannel(1, CLIENT_ID), newChannel(2, CLIENT_ID_2)]
  /** Same request already on its way: share it instead of sending it twice */
  private inflight = new Map<string, Promise<unknown>>()
  /** Full games' shared pace (see "Full games") */
  private games = { stamps: [] as number[], perMin: GAMES_START, gapMs: GAMES_GAP_START, loaded: false, coolUntil: 0, lastStrike: 0, lastRaise: 0, queue: Promise.resolve() as Promise<unknown> }
  private gamesGap(): number {
    this.gamesBudget() // loads the saved values
    return this.games.gapMs
  }
  private setGamesGap(ms: number, why: string): void {
    const v = Math.max(GAMES_GAP_MIN, Math.min(GAMES_GAP_MAX, Math.round(ms / 50) * 50))
    if (v === this.gamesGap()) return
    log('INFO', 'api', `full games gap: ${this.games.gapMs} → ${v} ms (${why})`)
    this.games.gapMs = v
    try {
      this.db.setMeta?.('batraceGamesGapMs', String(v))
    } catch {
      /* not critical */
    }
  }
  private gamesBudget(): number {
    const g = this.games
    if (!g.loaded) {
      g.loaded = true
      // Once: older builds' rate limit test could raise the full-game pace too far, so start over
      if (!this.db.meta?.('gamesPaceReset2')) {
        try {
          this.db.setMeta?.('gamesPaceReset2', '1')
          this.db.setMeta?.('batraceGamesPerMin', String(GAMES_START))
          this.db.setMeta?.('batraceGamesGapMs', String(GAMES_GAP_START))
        } catch {
          /* not critical */
        }
      }
      const saved = Number(this.db.meta?.('batraceGamesPerMin'))
      if (saved >= GAMES_MIN && saved <= BUDGET_MAX) g.perMin = saved
      const gap = Number(this.db.meta?.('batraceGamesGapMs'))
      if (gap >= GAMES_GAP_MIN && gap <= GAMES_GAP_MAX) g.gapMs = gap
    }
    return g.perMin
  }
  private setGamesBudget(n: number, why: string): void {
    const v = Math.max(GAMES_MIN, Math.min(BUDGET_MAX, Math.round(n)))
    if (v === this.gamesBudget()) return
    log('INFO', 'api', `full games pacing: ${this.games.perMin} → ${v} a minute (${why})`)
    this.games.perMin = v
    try {
      this.db.setMeta?.('batraceGamesPerMin', String(v))
    } catch {
      /* not critical */
    }
  }
  private gamesLastMinute(now = Date.now()): number {
    const st = this.games.stamps
    while (st.length && now - st[0] > 60_000) st.shift()
    return st.length
  }
  /** Wait for a full-game slot (budget + any full-game pause), one at a time, then count it */
  private gameSlot(): Promise<number> {
    const g = this.games
    const run = g.queue.then(async () => {
      for (;;) {
        while (this.gate) await this.gate
        const now = Date.now()
        let at = Math.max(g.coolUntil, (g.stamps[g.stamps.length - 1] ?? 0) + this.gamesGap())
        if (this.gamesLastMinute(now) >= this.gamesBudget()) at = Math.max(at, g.stamps[0] + 61_000)
        if (at <= now && !this.gate) break
        if (at > now) await sleep(Math.min(at - now, 5_000))
      }
      const t = Date.now()
      g.stamps.push(t)
      if (g.lastStrike && t - g.lastStrike > BUDGET_QUIET_MS && t - g.lastRaise > BUDGET_QUIET_MS) {
        g.lastRaise = t
        if (this.gamesBudget() < BUDGET_MAX) this.setGamesBudget(g.perMin + BUDGET_STEP, '3 quiet minutes')
        this.setGamesGap(this.gamesGap() * 0.9, '3 quiet minutes')
      }
      return t
    })
    g.queue = run.catch(() => undefined)
    return run
  }

  /** Set while a rate limit test runs: queued lookups hold until it's done */
  private gate: Promise<void> | null = null

  constructor(
    private db: Db,
    private delayMs: () => number,
    /** Settings → Second channel */
    private secondOn: () => boolean = () => true,
    /** A channel's status changed (refreshes the status line) */
    private onChange?: () => void
  ) {}

  /** Channels requests can go to right now */
  private active(): Channel[] {
    const [one, two] = this.ch
    return this.secondOn() && !two.off ? [one, two] : [one]
  }

  /** How many lookups can usefully run at once (scouting runs this many players side by side) */
  /** Requests waiting or running on any channel (background work waits for 0) */
  queued(): number {
    return this.active().reduce((n, c) => n + c.pending, 0)
  }

  parallel(): number {
    return this.active().length
  }

  /** Per-minute budget of channel Alpha, for Settings */
  pacing(): number {
    return this.budget(this.ch[0])
  }

  /** Channel Beta is off for this session (or off in Settings) */
  secondOff(): string | null {
    if (!this.secondOn()) return 'turned off in Settings'
    return this.ch[1].off
  }

  /** Turned back on in Settings: give channel Beta a fresh start */
  resetSecond(): void {
    const two = this.ch[1]
    two.off = null
    two.verified = false
    two.ok = null
    two.message = null
  }

  private metaKey(c: Channel): string {
    return c.n === 1 ? 'batracePerMin' : 'batracePerMin2'
  }
  private budget(c: Channel): number {
    if (!c.budgetLoaded) {
      c.budgetLoaded = true
      const saved = Number(this.db.meta?.(this.metaKey(c)))
      if (saved >= BUDGET_MIN && saved <= BUDGET_MAX) c.perMin = saved
    }
    return c.perMin
  }
  private setBudget(c: Channel, n: number, why: string): void {
    const v = Math.max(BUDGET_MIN, Math.min(BUDGET_MAX, Math.round(n)))
    if (v === this.budget(c)) return
    log('INFO', 'api', `channel ${CHANNEL_NAME[c.n]} pacing: ${c.perMin} → ${v} requests/min (${why})`)
    c.perMin = v
    try {
      this.db.setMeta?.(this.metaKey(c), String(v))
    } catch {
      /* not critical */
    }
  }
  /** Requests a channel sent in the last minute */
  private lastMinute(c: Channel, now = Date.now()): number {
    while (c.stamps.length && now - c.stamps[0] > 60_000) c.stamps.shift()
    return c.stamps.length
  }
  /** When a channel could send its next request */
  private readyAt(c: Channel, now = Date.now(), ignoreBudget = false): number {
    let at = Math.max(c.lastAt + this.delayMs(), c.coolUntil)
    if (!ignoreBudget && this.lastMinute(c, now) >= this.budget(c)) at = Math.max(at, c.stamps[0] + 61_000)
    return at
  }

  /** Channel Beta stops for this session */
  private secondDown(why: string): void {
    const two = this.ch[1]
    if (two.off) return
    two.off = why
    log('WARN', 'api', `channel Beta off for this session: ${why}; everything goes through channel Alpha`)
    this.onChange?.()
  }

  /** Every real request goes through here */
  private schedule<T>(fn: (c: Channel) => Promise<T>, only?: Channel, ignoreBudget = false): Promise<T> {
    const now = Date.now()
    const c = only || this.active().reduce((a, b) => (b.pending < a.pending || (b.pending === a.pending && this.readyAt(b, now) < this.readyAt(a, now)) ? b : a))
    c.pending++
    const run = c.queue.then(async (): Promise<T> => {
      try {
        if (c.off && !only) throw new ChannelOffError(c.off)
        // Re-checked after every sleep: a 429 may have moved things
        for (;;) {
          while (this.gate) await this.gate
          const wait = this.readyAt(c, Date.now(), ignoreBudget) - Date.now()
          if (wait <= 0 && !this.gate) break
          if (wait > 0) await sleep(Math.min(wait, 5_000))
          if (c.off && !only) throw new ChannelOffError(c.off)
        }
        const t = Date.now()
        c.lastAt = t
        c.stamps.push(t)
        if (c.lastStrike && t - c.lastStrike > BUDGET_QUIET_MS && t - c.lastRaise > BUDGET_QUIET_MS) {
          c.lastRaise = t
          if (this.budget(c) < BUDGET_MAX) this.setBudget(c, c.perMin + BUDGET_STEP, '3 quiet minutes')
        }
        c.busy = true
        try {
          return await fn(c)
        } finally {
          c.busy = false
        }
      } finally {
        c.pending--
      }
    })
    c.queue = run.then(
      () => undefined,
      () => undefined
    )
    return run
  }

  /** Channel Beta check, at launch and when it's turned back on: one tiny request with a short timeout */
  async checkSecond(): Promise<boolean> {
    if (!this.secondOn() || this.ch[1].off) return false
    try {
      await this.schedule((c) => this.fetchJson('/api/players/search?q=test&limit=1', c), this.ch[1])
      log('INFO', 'api', 'channel Beta works: lookups use both channels')
      return true
    } catch (e) {
      if (e instanceof RateLimitError) return true // answered, just busy
      this.secondDown(String((e as Error)?.message || e))
      return false
    }
  }

  /** Dev only: how many requests a minute does BATRACE really allow, per channel? */
  async limitTest(): Promise<LimitTest> {
    {
      const chans = this.active()
      const runs: Awaited<ReturnType<BatraceClient['ramp']>>[] = []
      let games: LimitTest['games'] = null
      if (this.gate) throw new Error('A rate limit test is already running')
      // Goes ahead of everything queued: lookups hold at the gate until the test is done
      let open: () => void = () => undefined
      this.gate = new Promise<void>((r) => (open = r))
      try {
        // Let a request already on its way finish, and wait out any pause BATRACE asked for
        while (chans.some((c) => c.busy)) await sleep(200)
        const pausedFor = Math.max(0, ...chans.map((c) => c.coolUntil - Date.now()))
        say(`starting: ${chans.length === 2 ? 'channel Alpha, then channel Beta' : 'channel Alpha'}` + (pausedFor > 0 ? ` (first waiting ${Math.ceil(pausedFor / 1000)} s: BATRACE asked to slow down)` : '') + ' — other lookups wait until it finishes')
        // Real lookups for a real player (the same requests a scout makes), not a dummy search
        const target = await this.testTarget(chans[0])
        const urls = (i: number): string => {
          if (!target) return `/api/players/search?q=test&limit=1&t=${i}`
          const id = encodeURIComponent(target.id)
          switch (i % 4) {
            case 0:
              return `/api/players/matches?stbid=${id}&limit=100&offset=0`
            case 1:
              return `/api/players/info?stbid=${id}`
            case 2:
              return `/api/analysis/player?stbid=${id}`
            default:
              return `/api/players/matches?stbid=${id}&limit=20&offset=${20 * (1 + (Math.floor(i / 4) % 4))}`
          }
        }
        for (const c of chans) {
          const wait = Math.max(c.coolUntil, c.lastAt + this.delayMs()) - Date.now()
          if (wait > 0) await sleep(wait)
          runs.push(await this.ramp(c, urls))
        }
        games = await this.gamesRamp(chans, target?.fids || [])
      } finally {
        this.gate = null
        open()
      }
      // Shared: channel Beta got less than half as far as channel Alpha did (only meaningful if channel Alpha hit a limit)
      const shared = runs.length === 2 ? (runs[0].hit ? runs[1].perMinute < runs[0].perMinute * 0.5 : false) : null
      const one = runs[0]
      const out: LimitTest = {
        sent: one.sent,
        ms: one.ms,
        hit: one.hit,
        atPace: one.atPace,
        perMinute: one.perMinute,
        retryAfter: one.retryAfter,
        budget: one.budget,
        safeSpacingMs: one.safeSpacingMs,
        ...(one.error ? { error: one.error } : {}),
        channels: runs.map((r, i) => ({
          channel: chans[i].n,
          clientId: chans[i].clientId,
          sent: r.sent,
          hit: r.hit,
          atPace: r.atPace,
          perMinute: r.perMinute,
          retryAfter: r.retryAfter,
          budget: r.budget,
          ...(r.error ? { error: r.error } : {})
        })),
        shared,
        games
      }
      if (shared) this.secondDown('rate limit test: both channels share one limit')
      log('INFO', 'api', 'rate limit test: done', out)
      return out
    }
  }

  /** The player the rate limit test looks up: TNT331 (found with one name search, plus their last games for the full-game part) */
  private async testTarget(c: Channel): Promise<{ id: string; fids: string[] } | null> {
    const NAME = TEST_PLAYER
    try {
      const res = await this.fetchJson<{ players?: SearchHit[] }>(`/api/players/search?q=${encodeURIComponent(NAME)}&limit=20`, c)
      const hit = (res?.players || []).find((p) => String(p.name || '').toLowerCase() === NAME.toLowerCase()) || res?.players?.[0]
      if (!hit?.id) throw new Error('not found')
      const hist = await this.fetchJson<{ matches?: MatchEntry[] }>(`/api/players/matches?stbid=${encodeURIComponent(String(hit.id))}&limit=100&offset=0`, c)
      const fids = (hist?.matches || []).map((m) => String(m.matchId ?? '')).filter(Boolean)
      say(`looking up ${hit.name ?? NAME} (${hit.id}): their history pages, player info and form analysis, in turn`)
      return { id: String(hit.id), fids }
    } catch (e) {
      say(`couldn't find ${NAME} (${String((e as Error)?.message || e)}); testing with a tiny search instead`)
      return null
    }
  }

  /** The rate limit test's full-game part */
  private async gamesRamp(chans: Channel[], playerFids: string[] = []): Promise<LimitTest['games']> {
    // The test player's own games first, then games already on disk
    const disk = this.db.all<{ fid: string }>('SELECT fid FROM sample_match ORDER BY fetched_at DESC LIMIT 150').map((r) => r.fid)
    const fids = [...new Set([...playerFids, ...disk])]
    if (fids.length < 5) {
      say('full games: skipped (fewer than 5 games to test with)')
      return null
    }
    const RAMP: [number, number][] = [
      [1200, 10],
      [900, 10],
      [700, 10],
      [550, 10],
      [450, 15],
      [350, 20],
      [300, Infinity]
    ]
    const g = this.games
    const wait = g.coolUntil - Date.now()
    if (wait > 0) {
      say(`full games: first waiting ${Math.ceil(wait / 1000)} s (BATRACE asked to slow down)`)
      await sleep(wait)
    }
    say('full games: sending, both channels taking turns, 1.2 s apart and speeding up (games BATRACE may already have: a lower bound only, it never raises the full-game pace)')
    const t0 = Date.now()
    const answered: number[] = []
    let step = 0
    let inStep = 0
    let pace = 0
    let hit = false
    let retryAfter: number | null = null
    let error: string | undefined
    while (answered.length < 120 && Date.now() - t0 < 2 * 60_000) {
      const [spacing, count] = RAMP[step]
      pace = Math.round(60_000 / spacing)
      const sentAt = Date.now()
      const c = chans[answered.length % chans.length]
      c.lastAt = sentAt
      c.stamps.push(sentAt)
      g.stamps.push(sentAt)
      try {
        await this.fetchJson(`/api/match?matchid=${encodeURIComponent(fids[answered.length % fids.length])}`, c)
        answered.push(Date.now())
      } catch (e) {
        if (e instanceof RateLimitError) {
          hit = true
          retryAfter = Math.round(e.ms / 1000)
        } else if (!(e instanceof NotFoundError)) {
          error = String((e as Error)?.message || e)
          break
        }
        if (hit) break
      }
      if (answered.length && answered.length % 10 === 0) say(`full games: ${answered.length} answered, now ${pace} a minute`)
      if (++inStep >= count && step < RAMP.length - 1) {
        step++
        inStep = 0
      }
      const w = sentAt + RAMP[step][0] - Date.now()
      if (w > 0) await sleep(w)
    }
    const end = answered.length ? answered[answered.length - 1] : Date.now()
    const lastMin = answered.filter((t) => end - t <= 60_000).length
    if (hit) {
      g.lastStrike = Date.now()
      this.setGamesBudget(lastMin * 0.85, `rate limit test: 429 after ${lastMin} full games in a minute`)
    }
    // No 429 here doesn't raise the full-game pace
    say(
      'full games: ' +
        (hit
          ? `slow down (429) after ${answered.length} answered, ${lastMin} in the last minute, at ${pace} a minute (Retry-After ${retryAfter} s)`
          : error
            ? `stopped: ${error}`
            : `no slow down after ${answered.length} answered (${lastMin} in the last minute)`)
    )
    return { sent: answered.length, hit, atPace: pace, perMinute: lastMin, retryAfter, budget: this.gamesBudget(), ...(error ? { error } : {}) }
  }

  /** One channel's part of the rate limit test (runs inside that channel's queue) */
  private async ramp(c: Channel, urls: (i: number) => string): Promise<{
    sent: number
    ms: number
    hit: boolean
    atPace: number
    perMinute: number
    retryAfter: number | null
    budget: number
    safeSpacingMs: number
    error?: string
  }> {
    // Never faster than 600 ms per channel (2x the normal pace, agreed limit)
    const RAMP: [spacingMs: number, count: number][] = [
      [1200, 10],
      [900, 10],
      [700, 10],
      [600, Infinity]
    ]
    const MAX_REQUESTS = 250
    const MAX_MS = 2 * 60_000
    const t0 = Date.now()
    const answered: number[] = []
    let step = 0
    let inStep = 0
    let pace = 0
    let hit = false
    let retryAfter: number | null = null
    let limitedOn = ''
    let error: string | undefined
    log('INFO', 'api', `rate limit test: channel ${CHANNEL_NAME[c.n]} starting`)
    say(`channel ${CHANNEL_NAME[c.n]}: sending real lookups, 1.2 s apart and speeding up`)
    while (answered.length < MAX_REQUESTS && Date.now() - t0 < MAX_MS) {
      const [spacing, count] = RAMP[step]
      pace = Math.round(60_000 / spacing)
      const sentAt = Date.now()
      c.lastAt = sentAt
      c.stamps.push(sentAt)
      try {
        await this.fetchJson(urls(answered.length), c)
        answered.push(Date.now())
      } catch (e) {
        if (e instanceof NotFoundError) {
          // A real answer ("nothing there", e.g. an empty history page): counts, carry on
          answered.push(Date.now())
        } else {
          if (e instanceof RateLimitError) {
            hit = true
            retryAfter = Math.round(e.ms / 1000)
            limitedOn = KIND_LABEL(urls(answered.length))
          } else error = String((e as Error)?.message || e)
          break
        }
      }
      if (answered.length % 10 === 0) say(`channel ${CHANNEL_NAME[c.n]}: ${answered.length} answered, now ${pace} a minute`)
      if (++inStep >= count && step < RAMP.length - 1) {
        step++
        inStep = 0
      }
      const wait = sentAt + RAMP[step][0] - Date.now()
      if (wait > 0) await sleep(wait)
    }
    const end = answered.length ? answered[answered.length - 1] : Date.now()
    const lastMin = answered.filter((t) => end - t <= 60_000).length
    say(
      `channel ${CHANNEL_NAME[c.n]}: ` +
        (hit
          ? `slow down (429) on ${limitedOn} after ${answered.length} answered, ${lastMin} in the last minute, at ${pace} a minute (Retry-After ${retryAfter} s)`
          : error
            ? `stopped: ${error}`
            : `no slow down after ${answered.length} answered (${lastMin} in the last minute)`)
    )
    if (hit) {
      c.lastStrike = Date.now()
      this.setBudget(c, lastMin * 0.85, `rate limit test: 429 after ${lastMin} requests in a minute`)
    } else if (!error && lastMin) {
      c.lastStrike = Date.now()
      this.setBudget(c, Math.max(this.budget(c), lastMin * 0.85), `rate limit test: no 429 at ${lastMin} requests in a minute`)
    }
    const budget = this.budget(c)
    return {
      sent: answered.length,
      ms: end - t0,
      hit,
      atPace: pace,
      perMinute: lastMin,
      retryAfter,
      budget,
      safeSpacingMs: Math.max(400, Math.ceil(60_000 / budget / 50) * 50),
      ...(error ? { error } : {})
    }
  }

  health(): ApiHealth {
    const [one, two] = this.ch
    const on = this.active().length === 2
    return {
      ...this.health_,
      perMin: this.budget(one),
      perMin2: on ? this.budget(two) : undefined,
      paced: !!one.lastStrike || this.budget(one) !== BUDGET_START,
      channels: this.active().length,
      secondOff: this.secondOff(),
      gamesPerMin: this.gamesBudget(),
      ch: this.ch.map((c) => {
        const off = c.n === 2 ? this.secondOff() : null
        const state: ChannelHealth['state'] = off ? 'off' : c.coolUntil > Date.now() ? 'paused' : c.ok == null ? 'idle' : c.ok ? 'ok' : 'bad'
        return { n: c.n, clientId: c.clientId, state, message: off || c.message, requests: c.requests, perMin: this.budget(c) }
      })
    }
  }

  private mark(ok: boolean, message: string | undefined, c: Channel): void {
    this.health_ = { ok, at: Date.now(), message: message || null, requests: this.health_.requests }
    const changed = c.ok !== ok || c.message !== (message || null)
    c.ok = ok
    c.message = message || null
    if (changed) this.onChange?.()
  }

  /** Real requests per kind since launch (see usage()) */
  private perKind: Record<string, number> = {}

  /** Requests sent per kind since launch: history, info, search, analysis, match */
  usage(): Record<string, number> {
    return { ...this.perKind }
  }

  private async fetchJson<T>(url: string, c: Channel): Promise<T> {
    this.health_.requests++
    c.requests++
    const kind = url.startsWith('/api/match?')
      ? 'match'
      : url.startsWith('/api/players/matches')
        ? 'history'
        : url.startsWith('/api/players/info')
          ? 'info'
          : url.startsWith('/api/players/search')
            ? 'search'
            : url.startsWith('/api/analysis/player')
              ? 'analysis'
              : 'other'
    this.perKind[kind] = (this.perKind[kind] || 0) + 1
    const t0 = Date.now()
    const tag = c.n === 2 ? ' [Beta]' : ''
    let r: Response
    try {
      r = await net.fetch(BASE + url, {
        headers: { Accept: 'application/json', ...CLIENT_HEADERS(c.clientId) },
        // An identifier BATRACE doesn't know gets no answer at all: don't wait 30 s to find out
        signal: AbortSignal.timeout(c.verified ? 30000 : FIRST_TIMEOUT_MS)
      })
    } catch (e) {
      log('ERROR', 'api', `GET ${url}${tag} failed after ${Date.now() - t0}ms`, String((e as Error)?.message || e))
      if (c.n === 2 && !c.verified) {
        this.secondDown('no answer to the second access code')
        throw new ChannelOffError('no answer to the second access code')
      }
      this.mark(false, 'No connection', c)
      throw e
    }
    log(r.status < 400 ? 'INFO' : 'WARN', 'api', `GET ${url}${tag} ${r.status} ${Date.now() - t0}ms`)
    if (c.n === 2 && (r.status === 401 || r.status === 403)) {
      // BATRACE refused the second code: channel Beta off, this request goes to channel Alpha
      void r.body?.cancel().catch(() => undefined)
      this.secondDown(`second access code refused (HTTP ${r.status})`)
      throw new ChannelOffError(`HTTP ${r.status}`)
    }
    if (r.status !== 429 && r.status < 500) c.verified = true
    if (r.status === 429) {
      // Whatever the body (JSON or a text page): slow everything down, not just this request
      const ra = r.headers.get('retry-after')
      const secs = ra && /^\d+$/.test(ra.trim()) ? Number(ra) * 1000 : ra ? Date.parse(ra) - Date.now() : NaN
      const ms = Math.min(RATE_PAUSE_MAX_MS, Number.isFinite(secs) && secs > 0 ? secs : RATE_PAUSE_MS)
      c.verified = true
      const until = Date.now() + ms
      const now = Date.now()
      if (kind === 'match') {
        // Full games' own limit: only full games pause (on both channels); everything else keeps going
        const g = this.games
        g.coolUntil = Math.max(g.coolUntil, until)
        const in10 = g.stamps.filter((t) => now - t <= 10_000).length
        const in60 = this.gamesLastMinute(now)
        if (now - g.lastStrike > STRIKE_SAME_MS) {
          g.lastStrike = now
          // Its limit counts short bursts, so the gap does the learning
          if (in60 >= in10 * 3) this.setGamesBudget(Math.min(this.gamesBudget(), in60 - 1) * 0.85, `429 after ${in60 - 1} full games in the last minute`)
          this.setGamesGap(this.gamesGap() * 1.5, `429 after ${in10} full games in 10 s`)
        }
        log('WARN', 'api', `rate limited (429) on full games after ${in10} in the last 10 s / ${in60} in the last minute: pausing full games for ${Math.round(ms / 1000)} s; other lookups carry on` + (ra ? ` (Retry-After: ${ra})` : ''))
        void r.body?.cancel().catch(() => undefined)
        throw new RateLimitError(ms)
      }
      // BATRACE said wait: every channel waits (they can share one limit), and the request that got the 429 waits too instead of hopping to the other channel
      for (const x of this.ch) x.coolUntil = Math.max(x.coolUntil, until)
      this.onChange?.()
      if (now - c.lastStrike > STRIKE_SAME_MS) {
        // Learn the limit: budget a bit under what this channel sent in the last minute (this one didn't count)
        c.lastStrike = now
        const sent = Math.max(1, this.lastMinute(c, now) - 1)
        this.setBudget(c, Math.min(this.budget(c), sent) * 0.8, `429 after ${sent} requests in the last minute`)
      }
      log('WARN', 'api', `rate limited (429) on channel ${CHANNEL_NAME[c.n]}: pausing all channels for ${Math.round(ms / 1000)} s` + (ra ? ` (Retry-After: ${ra})` : ''))
      this.mark(false, `BATRACE asked to slow down; pausing ${Math.round(ms / 1000)} s`, c)
      void r.body?.cancel().catch(() => undefined)
      throw new RateLimitError(ms)
    }
    const ct = r.headers.get('content-type') || ''
    if (!/json/.test(ct)) {
      const text = await r.text()
      if (isCaptchaHtml(text)) {
        this.mark(false, 'CAPTCHA required', c)
        throw new CaptchaError()
      }
      if (r.status === 403) {
        this.mark(false, 'Access denied (403)', c)
        throw new BlockedError()
      }
      this.mark(false, 'Non-JSON response, HTTP ' + r.status, c)
      throw new Error('Non-JSON response, HTTP ' + r.status)
    }
    if (r.status >= 500) {
      this.mark(false, 'Server error, HTTP ' + r.status, c)
      throw new Error('Server error, HTTP ' + r.status)
    }
    if (r.status === 404) {
      this.mark(true, undefined, c)
      throw new NotFoundError('No data')
    }
    if (!r.ok) {
      this.mark(false, 'HTTP ' + r.status, c)
      throw new Error('HTTP ' + r.status)
    }
    const json = (await r.json()) as T
    this.mark(true, undefined, c)
    return json
  }

  /** Send on whichever channel is free; if channel Beta drops out, the request goes to channel Alpha */
  private async send<T>(url: string): Promise<T> {
    if (url.startsWith('/api/match?')) {
      // A full-game pause may start while this one waits in a channel's queue
      for (;;) {
        const stamp = await this.gameSlot()
        try {
          return await this.sendOn<T>(url, () => this.games.coolUntil > Date.now())
        } catch (e) {
          if (!(e instanceof GamesPausedError)) throw e
          const i = this.games.stamps.indexOf(stamp)
          if (i >= 0) this.games.stamps.splice(i, 1)
        }
      }
    }
    return this.sendOn<T>(url)
  }

  private sendOn<T>(url: string, paused?: () => boolean): Promise<T> {
    const go = (c: Channel): Promise<T> => {
      if (paused?.()) throw new GamesPausedError()
      return this.fetchJson<T>(url, c)
    }
    return this.schedule(go).catch((e) => {
      if (e instanceof ChannelOffError) return this.schedule(go, this.ch[0])
      throw e
    })
  }

  /** Cached GET */
  private get<T>(url: string, key: string, ttl: number, force = false, cache = true): Promise<T> {
    if (!force && cache) {
      const hit = this.cacheHit<T>(key, ttl)
      if (hit !== null) {
        log('INFO', 'api', `cache ${key}`)
        return Promise.resolve(hit)
      }
    }
    const going = this.inflight.get(key) as Promise<T> | undefined
    if (going) return going
    const p = this.fetchCached<T>(url, key, cache).finally(() => this.inflight.delete(key))
    this.inflight.set(key, p)
    return p
  }

  private async fetchCached<T>(url: string, key: string, cache: boolean): Promise<T> {
    try {
      // A 429 pauses that channel; the request then queues again (on whichever channel is free first), twice at most
      let v: T | undefined
      for (let attempt = 0; ; attempt++) {
        try {
          v = await this.send<T>(url)
          break
        } catch (e) {
          if (!(e instanceof RateLimitError) || attempt >= 2) throw e
        }
      }
      if (cache) this.db.cacheSet(key, v as T)
      return v as T
    } catch (e) {
      if (e instanceof CaptchaError || e instanceof NotFoundError || e instanceof BlockedError) throw e
      if (e instanceof RateLimitError) {
        // Still limited after waiting it out: use what we have rather than keep asking
        const stale = cache ? this.db.cacheStale<T>(key) : null
        log('WARN', 'api', `still rate limited for ${url}` + (stale !== null ? ', using old cached copy' : ''))
        if (stale !== null) return stale
        throw e
      }
      // Timeout / 5xx: pause 30 s and retry once; after that fall back to whatever we had
      try {
        await sleep(30000)
        const v = await this.send<T>(url)
        if (cache) this.db.cacheSet(key, v)
        return v
      } catch (e2) {
        const stale = cache ? this.db.cacheStale<T>(key) : null
        log('WARN', 'api', `retry failed for ${url}` + (stale !== null ? ', using old cached copy' : ''), String((e2 as Error)?.message || e2))
        if (stale !== null) return stale
        throw e2
      }
    }
  }

  /** Cache only, never a request */
  peek<T>(key: string, ttl: number): T | null {
    return this.cacheHit<T>(key, ttl)
  }

  /** A cached answer; an empty match list only counts for 2 minutes (BATRACE sometimes sends empty lists for a while, then recovers) */
  private cacheHit<T>(key: string, ttl: number): T | null {
    const hit = this.db.cacheGet<T>(key, ttl)
    if (hit === null || !/^pmh?:/.test(key)) return hit
    const m = (hit as { matches?: unknown[] } | null)?.matches
    if (Array.isArray(m) && !m.length && ttl > EMPTY_LIST_TTL_MS) return this.db.cacheGet<T>(key, EMPTY_LIST_TTL_MS)
    return hit
  }

  /** Name search */
  searchPlayers(q: string, limit = 20): Promise<{ players?: SearchHit[] }> {
    return this.get(`/api/players/search?q=${encodeURIComponent(q)}&limit=${limit}`, `search:${q}:${limit}`, 10 * 60 * 1000)
  }

  /** Player info: career stats and level (field names undocumented; see stats/basic.ts readCareer) */
  playerInfo(stbid: string, force?: boolean): Promise<Record<string, unknown>> {
    return this.get(`/api/players/info?stbid=${encodeURIComponent(stbid)}`, `info:${stbid}`, 6 * 3600 * 1000, force)
  }

  /** Full player analysis (ELO trend, W/L, top units, unit mix, maps) */
  analysisPlayer(stbid: string, force?: boolean): Promise<AnalysisPlayer> {
    return this.get('/api/analysis/player?stbid=' + encodeURIComponent(stbid), 'analysis:' + stbid, 6 * 3600 * 1000, force)
  }

  /** Last 20 matches (the API's max per call) — feeds the skill score */
  playerMatchesPage(stbid: string, limit = 20, force?: boolean): Promise<{ matches?: MatchEntry[] }> {
    return this.get(`/api/players/matches?stbid=${encodeURIComponent(stbid)}&limit=${limit}`, `pm:${stbid}:${limit}`, 3600 * 1000, force)
  }

  /** A longer stretch of match history (no unit data, but map and end time), for picking relevant games */
  playerHistory(stbid: string, limit = 100, offset = 0, force?: boolean, ttl = 3600 * 1000): Promise<{ matches?: MatchEntry[] }> {
    return this.get(
      `/api/players/matches?stbid=${encodeURIComponent(stbid)}&limit=${limit}&offset=${offset}`,
      `pmh:${stbid}:${limit}:${offset}`,
      ttl,
      force
    )
  }

  /** Live scouting (Q26): page 1 of their history again if the cached copy is older than maxAgeMs (1 request at most) */
  async refreshFirstPage(stbid: string, maxAgeMs: number): Promise<void> {
    await this.playerHistory(stbid, 100, 0, false, maxAgeMs)
  }

  /** Their recent games, newest first */
  async recentHistory(stbid: string, opts: { force?: boolean; full?: boolean; forceFirst?: boolean } = {}): Promise<MatchEntry[]> {
    const full = opts.full !== false
    let first = (await this.playerHistory(stbid, 100, 0, opts.forceFirst ?? opts.force))?.matches || []
    // BATRACE sometimes answers a burst of lookups with empty lists (seen for whole lobbies, minutes apart from full ones):
    // ask again a little later before giving up
    for (const wait of EMPTY_RETRY_MS) {
      if (first.length) break
      log('INFO', 'api', `empty match list for ${stbid}: asking again in ${wait / 1000} s`)
      await sleep(wait)
      first = (await this.playerHistory(stbid, 100, 0, true))?.matches || []
    }
    if (!full || first.length !== 20) return first
    try {
      const more = (await this.playerHistory(stbid, 20, 20, opts.force))?.matches || []
      return dedupe([...first, ...more])
    } catch {
      return first
    }
  }

  /** Same as recentHistory, from cache only (no requests): page 2 too if we have it */
  peekRecentHistory(stbid: string): MatchEntry[] | null {
    const first = this.peek<{ matches?: MatchEntry[] }>(`pmh:${stbid}:100:0`, 3600 * 1000)?.matches
    if (!first) return null
    if (first.length !== 20) return first
    const more = this.peek<{ matches?: MatchEntry[] }>(`pmh:${stbid}:20:20`, 3600 * 1000)?.matches || []
    return dedupe([...first, ...more])
  }


  /** Page 2 is cached too (or isn't needed): recentHistory({ full: true }) would send nothing */
  hasFullHistory(stbid: string): boolean {
    const first = this.peek<{ matches?: MatchEntry[] }>(`pmh:${stbid}:100:0`, 3600 * 1000)?.matches
    return !!first && (first.length !== 20 || !!this.peek(`pmh:${stbid}:20:20`, 3600 * 1000))
  }

  /** Your own recent matches (hourly background sync) */
  playerMatchesRecent(stbid: string, limit = 10): Promise<{ matches?: MatchEntry[] }> {
    return this.get(`/api/players/matches?stbid=${encodeURIComponent(stbid)}&limit=${limit}`, `myMatches:${stbid}:${limit}`, 30 * 60 * 1000)
  }

  /** One match with full per-unit data */
  async matchById(matchId: string | number): Promise<{ matchInfo?: MatchInfo }> {
    const fid = String(matchId)
    const have = storedRaw(this.db, [fid])[fid]
    if (have) return { matchInfo: have }
    const res = await this.get<{ matchInfo?: MatchInfo }>(`/api/match?matchid=${encodeURIComponent(fid)}`, `match:${fid}`, 0, true, false)
    const mi = res?.matchInfo
    if (mi?.Data && Object.keys(mi.Data).length) {
      this.db.run('INSERT OR REPLACE INTO sample_match (fid, raw, fetched_at) VALUES (?, ?, ?)', [fid, JSON.stringify(mi), Date.now()])
      rememberMatch(fid, mi)
    }
    return res
  }

  /** Tiny uncached request on channel Alpha to light up its status */
  async probe(): Promise<boolean> {
    try {
      await this.schedule((c) => this.fetchJson('/api/players/search?q=test&limit=1', c), this.ch[0])
      return true
    } catch {
      return false
    }
  }
}
