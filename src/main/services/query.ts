// Roster scouting
import type { MatchNations, PlayerCard, QueryState } from '@shared/ipc'
import type { LogPlayer } from '@shared/log'
import { BlockedError } from './batrace'
import { log } from '../logger'
import type { PlayerService } from './players'

/** Bots, spectators, empty ids: skip */
const skippable = (p: { id?: string; name?: string; team?: string | null }): boolean => {
  const id = String(p.id || '')
  if (!id || !/^\d+$/.test(id)) return true
  if (p.team === 'Spectators') return true
  return /^(AI|Bot)[ _-]/i.test(String(p.name || ''))
}

/** Run `fn` over `items` in order, `n` at a time (one per BATRACE channel) */
export async function inOrder<T>(items: T[], n: number, fn: (item: T) => Promise<unknown> | unknown): Promise<void> {
  let next = 0
  const worker = async (): Promise<void> => {
    while (next < items.length) await fn(items[next++])
  }
  await Promise.all(Array.from({ length: Math.max(1, Math.min(n, items.length)) }, worker))
}

export class QueryService {
  private state: QueryState = { fid: null, map: '', pass: null, done: 0, total: 0, cards: [], startedAt: null }
  private running = false
  /** A scout (or its after-scout units step) is running */
  isRunning(): boolean {
    return this.running
  }
  private cancelled = false

  constructor(
    private players: PlayerService,
    private emit: { state: (s: QueryState) => void; card: (c: PlayerCard) => void },
    private sampleFull: () => boolean,
    /** Runs after the stages (recent units); gets the live cards */
    private after?: (cards: PlayerCard[], isCancelled: () => boolean) => Promise<void>,
    /** The first look is in (enemy team, or everyone if teams aren't known yet): pops the overlay */
    private onBasicDone?: (fid: string | null) => void
  ) {}

  /** Current-deck units for one player (main: same nation + spec combo only) */
  unitsStep?: (card: PlayerCard, enemy: boolean) => Promise<void>

  /** A run's cards are set (main works out the match's nations here) */
  onStart?: () => void

  /** A player's latest full games just landed: read their openings / units from disk (no requests) */
  onOpening?: (card: PlayerCard) => Promise<void>

  /** Progress updates during a run: at most one every 200 ms (each sends every card to both windows) */
  private stateTimer: ReturnType<typeof setTimeout> | null = null
  private lastStateAt = 0
  private emitStateSoon(): void {
    if (this.stateTimer) return
    const wait = 200 - (Date.now() - this.lastStateAt)
    if (wait <= 0) return this.emitStateNow()
    this.stateTimer = setTimeout(() => this.emitStateNow(), wait)
  }
  private emitStateNow(): void {
    if (this.stateTimer) clearTimeout(this.stateTimer)
    this.stateTimer = null
    this.lastStateAt = Date.now()
    this.emit.state(this.current())
  }

  /** This match's nations (set by main once the teams are known) */
  setNations(n: MatchNations | null): void {
    this.state.nations = n
    this.emitStateNow()
  }

  current(): QueryState {
    return { ...this.state, cards: this.state.cards.map((c) => ({ ...c })) }
  }

  /** Update a card in the live roster (e.g. after its units were loaded on demand) */
  patch(id: string, patch: Partial<PlayerCard>): void {
    const card = this.state.cards.find((c) => c.id === id)
    if (!card) return
    Object.assign(card, patch)
    this.emit.card({ ...card })
  }

  /** The match ended: keep the cards up (marked as over) until the next match is scouted */
  markEnded(): void {
    if (!this.state.cards.length || this.state.endedAt) return
    this.state.endedAt = Date.now()
    this.emitStateNow()
  }

  cancel(): void {
    if (this.running) this.cancelled = true
  }

  async run(
    roster: LogPlayer[],
    opts: { fid?: string | null; map?: string; localName?: string | null; refresh?: boolean; ended?: boolean } = {}
  ): Promise<void> {
    if (this.running) {
      this.cancel()
      for (let i = 0; i < 100 && this.running; i++) await new Promise((r) => setTimeout(r, 50))
    }
    const seen = new Set<string>()
    // The game's player list order decides who is Ally 1 / Enemy 1 … (label colours)
    const slotOf = new Map(roster.map((p, i) => [p.id, i]))
    let list = roster.filter((p) => {
      if (skippable(p) || seen.has(p.id)) return false
      seen.add(p.id)
      return true
    })
    list = list.slice(0, 20) // a match has at most 20 players
    // Enemy team first
    const localRow = opts.localName ? list.find((p) => String(p.name) === String(opts.localName)) : null
    if (localRow?.team) {
      const enemy = localRow.team === 'Alpha' ? 'Bravo' : 'Alpha'
      list = [...list.filter((p) => p.team === enemy), ...list.filter((p) => p.team !== enemy)]
    }
    if (!list.length) return

    this.running = true
    this.cancelled = false
    const fid = opts.fid ?? null
    const cards = list.map((p) => {
      // Reuse a fresh stored card so re-entering the same lobby is instant
      const c = (!opts.refresh && this.players.cached(p.id, 20 * 60 * 1000)) || this.players.emptyCard(p.id, p.name, p.team)
      c.name = p.name || c.name
      c.team = p.team ?? null
      c.isMe = !!opts.localName && p.name === opts.localName
      c.slot = slotOf.get(p.id)
      return c
    })
    // Re-scouting a finished match keeps it marked as over
    const endedAt = opts.ended ? this.state.endedAt || Date.now() : null
    this.state = { fid, map: opts.map || '', pass: 1, done: 0, total: cards.length, cards, startedAt: Date.now(), endedAt }
    this.emitStateNow()
    this.onStart?.()

    const t0 = Date.now()
    let stepNo = 0
    const step = async (pass: 1 | 2 | 3 | 4, todo: PlayerCard[], fn: (c: PlayerCard) => Promise<unknown>, save = false, side: 'enemy' | 'ally' | null = null): Promise<boolean> => {
      if (!todo.length) return true
      this.state.pass = pass
      this.state.side = side
      this.state.step = stepNo
      this.state.steps = steps
      this.state.done = 0
      this.state.total = todo.length
      this.emitStateSoon()
      // Two players at once with the second channel, else one; order kept (enemies first)
      let blocked = false
      await inOrder(todo, this.players.parallel(), async (card) => {
        if (this.cancelled || blocked) return
        try {
          await fn(card)
        } catch (e) {
          if (e instanceof BlockedError) {
            if (!blocked) log('WARN', 'scout', `BATRACE blocked us during stage ${pass}; skipping the rest of it`)
            blocked = true
            return
          }
        }
        if (save) this.players.saveCard(card, fid)
        this.state.done++
        this.emit.card({ ...card })
        this.emitStateSoon()
      })
      return !this.cancelled
    }
    // Each helper is one step of the progress label
    const quick = (group: PlayerCard[], side: 'enemy' | 'ally' | null): Promise<boolean> => {
      stepNo++
      return step(1, group.filter((c) => c.basicState !== 'done'), (c) => this.players.loadQuick(c, opts.refresh, true), false, side)
    }
    // Openings: latest 2 full games each → nation flag and opening styles (deployment)
    const openings = (group: PlayerCard[], side: 'enemy' | 'ally' | null): Promise<boolean> => {
      stepNo++
      if (!this.sampleFull()) return Promise.resolve(true)
      return step(
        3,
        group.filter((c) => c.nationState !== 'done'),
        async (c) => {
          await this.players.loadNation(c, opts.refresh, false)
          await this.onOpening?.(c)
        },
        true,
        side
      )
    }
    // Career numbers + level (player info, 1 request), then a name search for levels still missing
    const career = async (group: PlayerCard[], side: 'enemy' | 'ally' | null): Promise<boolean> => {
      stepNo++
      if (!(await step(2, group.filter((c) => c.careerState !== 'done'), (c) => this.players.loadCareer(c, opts.refresh), true, side))) return false
      return step(2, group.filter((c) => c.basic && c.basic.level == null), (c) => this.players.loadLevel(c), false, side)
    }
    // Current deck's units (breakdown, openings, warnings): what the overlay needs most
    const deckUnits = (group: PlayerCard[], side: 'enemy' | 'ally' | null): Promise<boolean> => {
      stepNo++
      if (!this.unitsStep || !group.length) return Promise.resolve(true)
      return step(4, group, (c) => this.unitsStep!(c, side === 'enemy'), false, side)
    }
    // Form details (analysis: favourite units, maps, trend; sharper skill)
    const form = (group: PlayerCard[], side: 'enemy' | 'ally' | null): Promise<boolean> => {
      stepNo++
      return step(2, group.filter((c) => c.infoState !== 'done'), (c) => this.players.loadForm(c, opts.refresh), true, side)
    }
    // Games 21–40 (row numbers out to 40 games), plus nation flags for whoever has none yet
    const rest = (group: PlayerCard[], side: 'enemy' | 'ally' | null): Promise<boolean> => {
      stepNo++
      return step(
        3,
        group,
        async (c) => {
          if (this.sampleFull() && c.nationState !== 'done') {
            await this.players.loadNation(c, opts.refresh)
            await this.onOpening?.(c)
          } else await this.players.loadMore(c, opts.refresh)
        },
        true,
        side
      )
    }

    // What matters during the 60 s deployment comes first, the enemy team before anything of yours
    const enemyTeam = localRow?.team ? (localRow.team === 'Alpha' ? 'Bravo' : 'Alpha') : null
    const enemies = enemyTeam ? cards.filter((c) => c.team === enemyTeam) : []
    const allies = enemyTeam ? cards.filter((c) => c.team !== enemyTeam) : cards
    const ordered = [...enemies, ...allies]
    const steps = enemies.length ? 9 : 5

    try {
      if (enemies.length) {
        if (!(await quick(enemies, 'enemy'))) return
        log('INFO', 'scout', `enemy first look done in ${Math.round((Date.now() - t0) / 1000)}s`)
        this.onBasicDone?.(fid)
        if (!(await openings(enemies, 'enemy'))) return
        log('INFO', 'scout', `enemy openings done in ${Math.round((Date.now() - t0) / 1000)}s`)
        if (!(await deckUnits(enemies, 'enemy'))) return
        log('INFO', 'scout', `enemy current decks done in ${Math.round((Date.now() - t0) / 1000)}s`)
        // Your team next (instant for teammates scouted in the lobby)
        if (!(await quick(allies, 'ally'))) return
        if (!(await deckUnits(allies, 'ally'))) return
        log('INFO', 'scout', `your team done in ${Math.round((Date.now() - t0) / 1000)}s`)
        if (!(await career(ordered, null))) return
        if (!(await form(ordered, null))) return
        if (!(await rest(ordered, null))) return
      } else {
        if (!(await quick(cards, null))) return
        log('INFO', 'scout', `first look done for ${cards.length} players in ${Math.round((Date.now() - t0) / 1000)}s`)
        this.onBasicDone?.(fid)
        if (!(await deckUnits(cards, null))) return
        if (!(await career(cards, null))) return
        if (!(await form(cards, null))) return
        if (!(await rest(cards, null))) return
      }
      log('INFO', 'scout', `stages done at ${Math.round((Date.now() - t0) / 1000)}s`)

      this.state.pass = null
      this.state.side = null
      this.emitStateNow()
      if (this.after) await this.after(cards, () => this.cancelled)
    } finally {
      this.running = false
    }
  }
}
