// Recent units: picking and pulling the relevant games
import type { DeckUnits, RecentUnits } from '@shared/ipc'
import type { MatchEntry, MatchInfo } from '@shared/types/batrace'
import { Deck, aggregate, factionName, recentCandidates, readMatch, specName, specShort, type Candidate, type MatchRead } from '@shared/units/recent'
import { LOW_SAMPLE, defaultDeckCheck, deckWarnings, withTone } from '@shared/units/threats'
import { BlockedError, CaptchaError, type BatraceClient } from './batrace'
import { log } from '../logger'
import type { Db } from './db'
import { mapName, shownMap } from './players'
import { storedRaw } from './sampleStore'
import { openingStyles, openingWarnings } from '@shared/units/opening'

/** History length to look through */
const HISTORY = 100
/** Send a progress update every this many games pulled */
const UPDATE_EVERY = 3


/** Unit warnings and opening flags together; the quieter "info" notices go last */
function allWarnings(reads: MatchRead[]): ReturnType<typeof deckWarnings> {
  const d = deckWarnings(reads)
  // Order and colour come from SEVERITY (withTone sorts): opening threats first, notes last
  const w = [...d.warnings, ...openingWarnings(reads)]
  return { ...d, warnings: w }
}

export interface UnitsOpts {
  /** May send requests (otherwise only what's on disk) */
  fetch: boolean
  /** Max full games to pull from BATRACE in this call */
  budget: number
  /** Stop pulling once their current deck has this many full games (games already on disk still count) */
  enough?: number
  map: { id: number | null; name: string } | null
  onUpdate?: (u: RecentUnits) => void
  /** The nation they're playing in this match (1 Russia, 2 USA), when known */
  side?: number | null
  /** Live scouting: only their current deck (same nation and spec combo as their latest game on this side) */
  onlyDeck?: boolean
  /** Player page: also look further back than their last 30 games for games on their other side, so someone who mostly plays USA still gets a Russia tab */
  allNations?: boolean
}

/** Other-side search: stop once this many games are found, look at most this far back, pull at most this many */
const OTHER_WANT = 12
const OTHER_MAX_BACK = 100
const OTHER_BUDGET = 40

export class UnitsService {
  private inflight = new Map<string, Promise<RecentUnits>>()

  constructor(
    private client: BatraceClient,
    private db: Db
  ) {}

  load(pid: string, opts: UnitsOpts): Promise<RecentUnits> {
    const key = pid + (opts.fetch ? ':f' : '') + (opts.allNations ? ':n' : '') + (opts.side ? ':s' + opts.side : '') + (opts.onlyDeck ? ':d' : '')
    const running = this.inflight.get(key)
    if (running) return running
    const p = this.run(pid, opts).finally(() => this.inflight.delete(key))
    this.inflight.set(key, p)
    return p
  }

  /** History newest first: from the long list if we have it, else the 20-game list */
  private async history(pid: string, fetch: boolean): Promise<Candidate[]> {
    let list: MatchEntry[] = []
    const long = this.client.peekRecentHistory(pid)
    if (long && (!fetch || this.client.hasFullHistory(pid))) list = long
    else if (fetch) {
      try {
        list = await this.client.recentHistory(pid, { full: true })
      } catch (e) {
        if (e instanceof BlockedError || e instanceof CaptchaError) throw e
        list = long || []
      }
    }
    if (!list.length) list = this.client.peek<{ matches?: MatchEntry[] }>(`pm:${pid}:20`, 24 * 3600 * 1000)?.matches || []
    const seen = new Set<string>()
    return list
      .map((m) => ({
        fid: String(m.matchId ?? ''),
        at: m.data?.EndTime ? Number(m.data.EndTime) * 1000 : null,
        mapId: m.data?.MapId ?? null
      }))
      .filter((c) => c.fid && !seen.has(c.fid) && seen.add(c.fid))
      .sort((a, b) => (b.at || 0) - (a.at || 0))
  }

  private async run(pid: string, o: UnitsOpts): Promise<RecentUnits> {
    const history = await this.history(pid, o.fetch)
    const stored = storedRaw(this.db, history.map((h) => h.fid))
    let pulled = 0
    let blocked = false
    let budget = o.budget

    /** Full data for one game: from disk, or pulled if allowed and budget remains */
    const full = async (fid: string): Promise<MatchInfo | null> => {
      if (stored[fid]) return stored[fid]
      if (!o.fetch || blocked || pulled >= budget) return null
      pulled++
      try {
        const res = await this.client.matchById(fid)
        const mi = res?.matchInfo
        if (mi?.Data && Object.keys(mi.Data).length) {
          // matchById stored it (sample_match)
          stored[fid] = mi
          return mi
        }
      } catch (e) {
        if (e instanceof BlockedError || e instanceof CaptchaError) blocked = true
      }
      return null
    }

    const base = (): RecentUnits => ({
      pid,
      decks: [],
      map: o.map,
      recentGames: Math.min(30, history.length),
      checked: 0,
      candidates: history.length,
      loading: false,
      budgetHit: false
    })
    if (!history.length) return base()

    // Their latest deck: the newest game that shows a specialization (look at up to 3), on the side they played most recently
    let anchor: MatchRead | null = null
    let firstRead: MatchRead | null = null
    if (o.side) {
      // This match's nation is known: their latest deck is their latest game on that side
      let onSide: MatchRead | null = null
      for (const h of history.slice(0, 30)) {
        const mi = await full(h.fid)
        const r = mi ? readMatch(pid, h.fid, mi) : null
        if (!r || r.faction !== o.side) continue
        onSide ||= r
        if (r.specs.length) {
          anchor = r
          break
        }
      }
      anchor ||= onSide
      firstRead = anchor
      if (!anchor) return { ...base(), side: factionName(o.side), budgetHit: o.fetch && pulled >= budget }
    } else {
      for (const h of history.slice(0, 3)) {
        const mi = await full(h.fid)
        const r = mi ? readMatch(pid, h.fid, mi) : null
        if (!r) continue
        firstRead ||= r
        if (r.specs.length && (firstRead.faction == null || r.faction == null || r.faction === firstRead.faction)) {
          anchor = r
          break
        }
      }
      anchor ||= firstRead
    }
    if (!anchor) return { ...base(), budgetHit: o.fetch && pulled >= o.budget }
    const first = anchor

    const ranked = recentCandidates(history, o.map?.id ?? null)
    type Seen = { r: MatchRead; sameMap: boolean }
    const seen: Seen[] = []
    const latest = new Deck(first.faction, first.specs)
    const side = o.side ?? firstRead?.faction ?? first.faction
    let latestCount = 0

    /** Group every game looked at into decks; the latest game's deck first */
    const result = (loading: boolean): RecentUnits => {
      const groups: { deck: Deck; list: Seen[] }[] = [{ deck: new Deck(latest.faction, latest.specs), list: [] }]
      const others: { deck: Deck; list: Seen[] }[] = []
      for (const x of seen) {
        // Games on the other side go to their own list (player page tabs), never into live scouting
        const pool = side != null && x.r.faction != null && x.r.faction !== side ? others : groups
        const g = pool.find((gr) => gr.deck.accepts(x.r))
        if (g) g.list.push(x)
        else pool.push({ deck: new Deck(x.r.faction, x.r.specs), list: [x] })
      }
      const toDeck = (g: { deck: Deck; list: Seen[] }, isLatest: boolean): DeckUnits => ({
          faction: factionName(g.deck.faction),
          specs: g.deck.specs.map((id) => ({ id, name: specName(id), short: specShort(id) })),
          onMap: o.map?.id != null ? aggregate(g.list.filter((x) => x.sameMap).map((x) => x.r), g.deck) : null,
          all: aggregate(
            g.list.map((x) => x.r),
            g.deck
          ),
          inWindow: g.list.length,
          older: 0,
          lastPlayed: Math.max(...g.list.map((x) => x.r.at || 0)) || null,
          opening: openingStyles(g.list.map((x) => x.r)),
          fids: [...g.list].sort((a, b) => (b.r.at || 0) - (a.r.at || 0)).map((x) => x.r.fid),
          latest: isLatest,
          defaultDeck: defaultDeckCheck(g.list.map((x) => x.r), g.deck.faction, g.deck.specs),
          ...withTone(allWarnings(g.list.map((x) => x.r)), g.list.length < LOW_SAMPLE),
          lowSample: g.list.length < LOW_SAMPLE
        })
      const decks = groups.filter((g) => g.list.length).map((g, i) => toDeck(g, i === 0 && g === groups[0]))
      const [head, ...rest] = decks
      rest.sort((a, b) => b.all.games - a.all.games)
      const otherDecks = (o.onlyDeck ? [] : others)
        .filter((g) => g.list.length)
        .map((g) => toDeck(g, false))
        .sort((a, b) => b.all.games - a.all.games)
        .slice(0, 5)
      return {
        ...base(),
        map: o.map ? { ...o.map, name: o.map.name ? shownMap(o.map.name) : o.map.id != null ? mapName(o.map.id) : '' } : null,
        decks: head ? (o.onlyDeck ? [head] : [head, ...rest].slice(0, 5)) : [],
        otherDecks,
        side: factionName(side ?? null),
        otherScanned: otherDone,
        checked: seen.length,
        loading
      }
    }

    let otherDone = false
    let sinceUpdate = 0
    for (const c of ranked) {
      const before = pulled
      const mi = await full(c.fid)
      if (!mi) continue // not on disk and no budget left: games already stored further down still count
      const r = readMatch(pid, c.fid, mi)
      if (!r) continue
      // This match's nation known: games on the other side aren't read at all (live scouting)
      if (o.side && !o.allNations && r.faction != null && r.faction !== o.side) continue
      // Current deck only: other decks' games aren't read either
      if (o.onlyDeck && !latest.accepts(r)) continue
      seen.push({ r, sameMap: c.sameMap })
      if (latest.accepts(r)) latestCount++
      // Enough games of their current deck: stop pulling, but keep reading what's already on disk
      if (o.enough && latestCount >= o.enough && budget > pulled) budget = pulled
      if (pulled > before && ++sinceUpdate >= UPDATE_EVERY) {
        sinceUpdate = 0
        o.onUpdate?.(result(true))
      }
    }

    // Player page: their last 30 games are (almost) all one side, so keep going back for the other side
    if (o.allNations && side != null) {
      const otherCount = (): number => seen.filter((x) => x.r.faction != null && x.r.faction !== side).length
      const older = history.slice(ranked.length, OTHER_MAX_BACK)
      budget = pulled + OTHER_BUDGET
      let extra = 0
      for (const c of older) {
        if (otherCount() >= OTHER_WANT || blocked) break
        const before = pulled
        const mi = await full(c.fid)
        if (!mi) continue
        const r = readMatch(pid, c.fid, mi)
        // Only the other side's games: their current side stays based on the last 30
        if (r && r.faction != null && r.faction !== side) {
          seen.push({ r, sameMap: o.map?.id != null && c.mapId === o.map.id })
          extra++
        }
        if (pulled > before && ++sinceUpdate >= UPDATE_EVERY) {
          sinceUpdate = 0
          o.onUpdate?.(result(true))
        }
      }
      otherDone = true
      log('INFO', 'units', `${pid}: other side, ${otherCount()} games (${extra} from older history, ${older.length} looked back)`)
    }

    const out = result(false)
    out.budgetHit = o.fetch && (blocked || pulled >= budget) && ranked.length > seen.length && !(o.enough && latestCount >= o.enough)
    log('INFO', 'units', `${pid}: ${seen.length} games looked at, ${out.decks.length} decks, ${pulled} pulled` + (o.enough && latestCount >= o.enough ? ` (stopped at ${o.enough} games of the current deck)` : ''))
    return out
  }
}
