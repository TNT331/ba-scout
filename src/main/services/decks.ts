// Your decks on this PC, per Steam account, and copying one to another account.
// Deck files (.dek) are encrypted by the game, so nation and specs come from your games instead:
// the game log says which deck you picked for each match (by name), and BATRACE's data for that match
// shows the nation and the units used, which give the deck's two specs.
import { execFile } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, unlinkSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, join } from 'node:path'
import type { DeckAccount, DeckEntry, DecksState } from '@shared/ipc'
import { readMatch } from '@shared/units/recent'
import type { BatraceClient } from './batrace'
import type { Db } from './db'
import { sampleMatch, storedRaw } from './sampleStore'
import { log } from '../logger'

/** Broken Arrow's Steam app id */
const APP_ID = '1604270'
const STEAM64_BASE = 76561197960265728n
const GAME_DIR = ['SteelBalalaikaStudio', 'BrokenArrow', 'Decks']

interface Known {
  nation: 'US' | 'RU' | null
  /** Units deployed per spec, over the games read */
  specs: Record<string, number>
  games: number
  at: number
}
interface Played {
  fid: string
  deck: string
  persona: string
}
interface Queued {
  to: string
  file: string
  name: string
  at: number
}

const norm = (s: string): string => s.trim().toLowerCase()
const key = (persona: string, deck: string): string => norm(persona) + '|' + deck.trim()

export class DeckService {
  private steam: string | null = null
  private scanning = false

  constructor(
    private db: Db,
    private client: BatraceClient,
    private logDir: () => string,
    private dataDir: string,
    private onChange: () => void,
    /** Live scouting running: game lookups wait, so scouting keeps its request budget */
    private busy: () => boolean = () => false
  ) {}

  /** The game's Decks folder (the logged-in Steam account's decks) */
  localDir(): string {
    return join(homedir(), 'AppData', 'LocalLow', ...GAME_DIR)
  }

  /** Steam account (32-bit id) the local Decks folder belongs to right now */
  activeId(): string | null {
    try {
      const m = /"accountid"\s+"(\d+)"/.exec(readFileSync(join(this.localDir(), 'steam_autocloud.vdf'), 'utf8'))
      return m ? m[1] : null
    } catch {
      return null
    }
  }

  private async steamRoot(): Promise<string | null> {
    if (this.steam) return this.steam
    const fromReg = await new Promise<string | null>((res) =>
      execFile('reg', ['query', 'HKCU\\Software\\Valve\\Steam', '/v', 'SteamPath'], { windowsHide: true }, (err, out) => {
        const m = !err && /SteamPath\s+REG_SZ\s+(.+)/.exec(String(out))
        res(m ? m[1].trim().replace(/\//g, '\\') : null)
      })
    )
    for (const d of [fromReg, 'C:\\Program Files (x86)\\Steam', 'C:\\Program Files\\Steam']) {
      if (d && existsSync(join(d, 'userdata'))) return (this.steam = d)
    }
    return null
  }

  /** Steam's names for the accounts that signed in on this PC (32-bit id → persona name) */
  private personas(steam: string): Map<string, string> {
    const out = new Map<string, string>()
    try {
      const text = readFileSync(join(steam, 'config', 'loginusers.vdf'), 'utf8')
      for (const m of text.matchAll(/"(7656\d{13})"\s*\{([^}]*)\}/g)) {
        const name = /"PersonaName"\s+"([^"]*)"/.exec(m[2])?.[1]
        if (name) out.set(String(BigInt(m[1]) - STEAM64_BASE), name)
      }
    } catch {
      /* names unknown */
    }
    return out
  }

  private known(): Record<string, Known> {
    try {
      return JSON.parse(this.db.meta('deckInfo') || '{}')
    } catch {
      return {}
    }
  }

  private queue(): Queued[] {
    try {
      return JSON.parse(this.db.meta('deckQueue') || '[]')
    } catch {
      return []
    }
  }

  private readDecks(dir: string, persona: string | null, known: Record<string, Known>): DeckEntry[] {
    let files: string[] = []
    try {
      files = readdirSync(dir).filter((f) => f.toLowerCase().endsWith('.dek'))
    } catch {
      return []
    }
    return files
      .map((f) => {
        const name = f.slice(0, -4)
        let changed = 0
        try {
          changed = statSync(join(dir, f)).mtimeMs
        } catch {
          /* no date */
        }
        const k = persona ? known[key(persona, name)] : undefined
        const nation = k?.nation ?? (/^US_DEFAULT_DECK/i.test(name) ? 'US' : /^RU_DEFAULT_DECK/i.test(name) ? 'RU' : null)
        const specs = k
          ? Object.entries(k.specs)
              .sort((a, b) => b[1] - a[1])
              .slice(0, 2)
              .map(([id]) => Number(id))
              .sort((a, b) => a - b)
          : []
        return { file: f, name, changed, nation, specs, games: k?.games ?? 0 }
      })
      .sort((a, b) => b.changed - a.changed)
  }

  /** Every Steam account on this PC that has Broken Arrow, with its decks */
  async state(): Promise<DecksState> {
    const steam = await this.steamRoot()
    const active = this.activeId()
    const known = this.known()
    const queue = this.queue()
    const names = steam ? this.personas(steam) : new Map<string, string>()
    const ids = new Set<string>()
    if (active) ids.add(active)
    if (steam) {
      try {
        for (const id of readdirSync(join(steam, 'userdata'))) if (existsSync(join(steam, 'userdata', id, APP_ID))) ids.add(id)
      } catch {
        /* none */
      }
    }
    const accounts: DeckAccount[] = [...ids].map((id) => {
      const persona = names.get(id) ?? null
      const isActive = id === active
      const dir = isActive || !steam ? this.localDir() : join(steam, 'userdata', id, APP_ID, 'ac', 'WinAppDataLocalLow', ...GAME_DIR)
      return {
        id,
        persona,
        active: isActive,
        decks: this.readDecks(dir, persona, known),
        waiting: queue.filter((q) => q.to === id).map((q) => q.name)
      }
    })
    accounts.sort((a, b) => Number(b.active) - Number(a.active))
    return { accounts, scanning: this.scanning }
  }

  /** Copy a deck to another account: straight into the game's folder if that account is signed in, else held until it is */
  async transfer(from: string, file: string, to: string): Promise<DecksState> {
    const steam = await this.steamRoot()
    const active = this.activeId()
    const src =
      from === active || !steam ? join(this.localDir(), basename(file)) : join(steam, 'userdata', from, APP_ID, 'ac', 'WinAppDataLocalLow', ...GAME_DIR, basename(file))
    if (!existsSync(src)) throw new Error('That deck file is gone')
    const name = basename(file).slice(0, -4)
    if (to === active) {
      const dest = freeName(this.localDir(), name)
      copyFileSync(src, dest)
      log('INFO', 'decks', `copied "${name}" to the signed-in account as ${basename(dest)}`)
    } else {
      // Held in BA Scout's folder until that account signs in (Steam swaps the Decks folder on sign-in)
      const hold = join(this.dataDir, 'deck-transfers')
      mkdirSync(hold, { recursive: true })
      const held = join(hold, `${Date.now()}-${basename(file)}`)
      copyFileSync(src, held)
      const q = this.queue()
      q.push({ to, file: held, name, at: Date.now() })
      this.db.setMeta('deckQueue', JSON.stringify(q))
      log('INFO', 'decks', `"${name}" waiting for account ${to} to sign in`)
    }
    return this.state()
  }

  /** Drop held decks into the game's folder once their account is the signed-in one */
  deliver(): void {
    const active = this.activeId()
    const q = this.queue()
    if (!active || !q.some((x) => x.to === active)) return
    const left = q.filter((x) => {
      if (x.to !== active) return true
      try {
        if (existsSync(x.file)) {
          const dest = freeName(this.localDir(), x.name)
          copyFileSync(x.file, dest)
          unlinkSync(x.file)
          log('INFO', 'decks', `delivered "${x.name}" to account ${active} as ${basename(dest)}`)
        }
        return false
      } catch (e) {
        log('WARN', 'decks', `couldn't deliver "${x.name}"`, String((e as Error)?.message || e))
        return true
      }
    })
    this.db.setMeta('deckQueue', JSON.stringify(left))
    this.onChange()
  }

  /**
   * Fill in nation and specs from your past games: every game log on disk says which deck you picked
   * before each match ("Deck set to: …", then the match id). Up to 3 games per deck are read.
   */
  async scan(): Promise<void> {
    if (this.scanning) return
    this.scanning = true
    this.onChange()
    try {
      const played = await this.readLogs()
      const known = this.known()
      // Newest games first; at most 3 per deck, and only decks still short of 3
      const byDeck = new Map<string, Played[]>()
      for (const p of played) {
        const k = key(p.persona, p.deck)
        const list = byDeck.get(k) || []
        if (list.length < 3) byDeck.set(k, [...list, p])
      }
      const done = new Set<string>(JSON.parse(this.db.meta('deckFidsRead') || '[]'))
      for (const [k, list] of byDeck) {
        for (const p of list) {
          if (done.has(p.fid)) continue
          // Lowest priority: only when nothing else is asking BATRACE (scouting, profiles, favourites…)
          while (this.busy() || this.client.queued() > 0) await new Promise((r) => setTimeout(r, 3000))
          try {
            await sampleMatch(this.client, this.db, p.fid)
          } catch {
            /* gone from BATRACE: skip */
          }
          const mi = storedRaw(this.db, [p.fid])[p.fid]
          done.add(p.fid)
          if (!mi) continue
          const me = Object.values(mi.Data || {}).find((x) => norm(String(x.Name || '')) === norm(p.persona))
          const r = me ? readMatch(String(me.Id), p.fid, mi) : null
          if (!r) continue
          const cur = known[k] || { nation: null, specs: {}, games: 0, at: 0 }
          cur.nation = r.faction === 2 ? 'US' : r.faction === 1 ? 'RU' : cur.nation
          // Units per spec in this game (readMatch keeps the top 2; count each once per game)
          // Spec 11 is the editor's, not a real spec
          for (const s of r.specs) if (s !== 11) cur.specs[s] = (cur.specs[s] || 0) + 1
          cur.games++
          cur.at = Math.max(cur.at, r.at || 0)
          known[k] = cur
          this.db.setMeta('deckInfo', JSON.stringify(known))
          this.onChange()
        }
      }
      this.db.setMeta('deckFidsRead', JSON.stringify([...done].slice(-3000)))
      log('INFO', 'decks', `deck scan: ${played.length} games in the logs, ${Object.keys(known).length} decks known`)
    } finally {
      this.scanning = false
      this.onChange()
    }
  }

  /** (deck, match id, persona) for every match in the game logs, newest first. Each log is read once (cached by name and size) */
  private async readLogs(): Promise<Played[]> {
    const dir = this.logDir()
    let files: string[] = []
    try {
      files = readdirSync(dir)
        .filter((f) => /^Gamelog__.*\.log$/i.test(f))
        .sort()
        .reverse()
    } catch {
      return []
    }
    let cache: Record<string, { size: number; found: Played[] }> = {}
    try {
      cache = JSON.parse(this.db.meta('deckLogs') || '{}')
    } catch {
      cache = {}
    }
    const out: Played[] = []
    let changed = false
    for (const f of files) {
      let size = 0
      try {
        size = statSync(join(dir, f)).size
      } catch {
        continue
      }
      if (cache[f]?.size === size) {
        out.push(...cache[f].found)
        continue
      }
      let text = ''
      try {
        text = await readFile(join(dir, f), 'utf8')
      } catch {
        continue
      }
      const found = parseLog(text).reverse()
      cache[f] = { size, found }
      changed = true
      out.push(...found)
      await new Promise((r) => setTimeout(r, 0)) // keep the app responsive
    }
    if (changed) this.db.setMeta('deckLogs', JSON.stringify(cache))
    return out
  }
}

/** One game log: the deck picked before each match that got a match id */
function parseLog(text: string): Played[] {
  let persona: string | null = null
  let deck: string | null = null
  let battleDeck: string | null = null
  const found: Played[] = []
  for (const line of text.split(/\r?\n/)) {
    if (!line.startsWith('Log: ')) continue
    let m = /^Log: GetPersonaName\s+(.+)$/.exec(line)
    if (m) {
      persona = m[1].trim()
      continue
    }
    m = /^Log: Deck set to: (.*)$/.exec(line)
    if (m) {
      deck = m[1].trim()
      continue
    }
    if (line.startsWith('Log: Start loading battle')) {
      battleDeck = deck
      continue
    }
    m = /^Log: FID:(\d+)/.exec(line)
    if (m && battleDeck && battleDeck !== 'null' && persona) {
      found.push({ fid: m[1], deck: battleDeck, persona })
      battleDeck = null
    }
  }
  return found
}

/** "Name.dek", or "Name (1).dek" … if taken */
function freeName(dir: string, name: string): string {
  mkdirSync(dir, { recursive: true })
  let p = join(dir, name + '.dek')
  for (let i = 1; existsSync(p); i++) p = join(dir, `${name} (${i}).dek`)
  return p
}
