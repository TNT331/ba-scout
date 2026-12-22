// Your decks on this PC, per Steam account, and copying one to another account.
// Nation, specs and units are read from each deck file (read only).
import { execFile } from 'node:child_process'
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, join } from 'node:path'
import type { DeckAccount, DeckEntry, DecksState } from '@shared/ipc'
import type { Db } from './db'
import { log } from '../logger'

/** Broken Arrow's Steam app id */
const APP_ID = '1604270'
const STEAM64_BASE = 76561197960265728n
const GAME_DIR = ['SteelBalalaikaStudio', 'BrokenArrow', 'Decks']

interface Queued {
  to: string
  file: string
  name: string
  at: number
}

const norm = (s: string): string => s.trim().toLowerCase()

/**
 * The game's deck file: "fhk3s0g3", a 16-byte IV, then AES-256-CBC JSON {name, spec1, spec2, country, set2: {Category: [slots]}}.
 * Format as published by the open-source BA Deck Editor (github.com/Mike-iLeech/ba-deck-editor, GPL-3.0). BA Scout only writes a copy it transfers (with a new deck name); originals are never changed.
 */
const DEK_MAGIC = 'fhk3s0g3'
const DEK_KEY = Buffer.from('09234237536700238099172758697347', 'ascii')
interface DekFile {
  name?: string
  spec1?: number
  spec2?: number
  country?: number
  set2?: Record<string, { unitId?: number; count?: number; tranId?: number | null; tranCount?: number | null; modList?: { optId?: number }[]; modListTr?: { optId?: number }[] }[]>
}
export function readDek(buf: Buffer): DekFile | null {
  try {
    if (buf.subarray(0, 8).toString('latin1') !== DEK_MAGIC || buf.length < 40) return null
    const d = createDecipheriv('aes-256-cbc', DEK_KEY, buf.subarray(8, 24))
    return JSON.parse(Buffer.concat([d.update(buf.subarray(24)), d.final()]).toString('utf8')) as DekFile
  } catch {
    return null
  }
}
/** Same format back: magic, a fresh IV, AES-256-CBC of the JSON as the game writes it (2-space indent, CRLF) */
function writeDek(obj: unknown): Buffer {
  const iv = randomBytes(16)
  const c = createCipheriv('aes-256-cbc', DEK_KEY, iv)
  return Buffer.concat([Buffer.from(DEK_MAGIC, 'latin1'), iv, c.update(Buffer.from(JSON.stringify(obj, null, 2).replace(/\n/g, '\r\n'), 'utf8')), c.final()])
}
const CAT_ORDER = ['Recon', 'Infantry', 'GroundCombatVehicles', 'Support', 'Logistic', 'Helicopters', 'Aircrafts']

export class DeckService {
  private steam: string | null = null
  private base: string | null = null

  constructor(
    private db: Db,
    /** The game's GameLogs folder: its log names the real LocalLow folder (whatever the Windows user name is) */
    private logDir: () => string,
    private dataDir: string,
    private onChange: () => void
  ) {}

  /** The game's Decks folder (the logged-in Steam account's decks): as the game log names it, else the usual place */
  localDir(): string {
    if (!this.base) {
      try {
        const dir = this.logDir()
        const last = readdirSync(dir)
          .filter((f) => /^Gamelog__.*\.log$/i.test(f))
          .sort()
          .reverse()
        for (const f of last.slice(0, 5)) {
          // "Log: C:/Users/<you>/AppData/LocalLow/SteelBalalaikaStudio/BrokenArrow\storage\….dat"
          const head = readFileSync(join(dir, f), 'utf8').slice(0, 60_000)
          const m = /Log: ([A-Za-z]:[\\/][^\r\n]*?SteelBalalaikaStudio[\\/]BrokenArrow)[\\/]storage/.exec(head)
          if (m && existsSync(m[1])) {
            this.base = m[1].replace(/\//g, '\\')
            break
          }
        }
      } catch {
        /* usual place */
      }
      if (!this.base) this.base = join(homedir(), 'AppData', 'LocalLow', 'SteelBalalaikaStudio', 'BrokenArrow')
    }
    return join(this.base, 'Decks')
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

  private queue(): Queued[] {
    try {
      return JSON.parse(this.db.meta('deckQueue') || '[]')
    } catch {
      return []
    }
  }

  private readDecks(dir: string): DeckEntry[] {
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
        // The file itself first (exact); else what your games with this deck showed
        let dek: DekFile | null = null
        try {
          dek = readDek(readFileSync(join(dir, f)))
        } catch {
          dek = null
        }
        const cats = CAT_ORDER.filter((c) => dek?.set2?.[c]?.length)
          .map((c) => ({
            cat: c,
            units: (dek!.set2![c] || [])
              .filter((u) => u.unitId != null)
              .map((u) => ({
                id: Number(u.unitId),
                count: Number(u.count) || 1,
                opts: (u.modList || []).map((m) => Number(m.optId)).filter((x) => x > 0),
                tran: u.tranId != null ? Number(u.tranId) : null,
                tranCount: u.tranCount != null ? Number(u.tranCount) : null,
                tranOpts: (u.modListTr || []).map((m) => Number(m.optId)).filter((x) => x > 0)
              }))
          }))
          .filter((c) => c.units.length)
        const nation: 'US' | 'RU' | null = dek?.country === 2 ? 'US' : dek?.country === 1 ? 'RU' : null
        const specs = [dek?.spec1, dek?.spec2].filter((x): x is number => typeof x === 'number' && x > 0)
        // The deck's own name is stored inside the file (the game shows that one); the file name can differ
        const inner = typeof dek?.name === 'string' && dek.name.trim() ? dek.name.trim() : null
        return { file: f, name: inner ?? name, changed, nation, specs, fromFile: !!dek, cats }
      })
      .sort((a, b) => b.changed - a.changed)
  }

  /** Every Steam account on this PC that has Broken Arrow, with its decks */
  async state(): Promise<DecksState> {
    const steam = await this.steamRoot()
    const active = this.activeId()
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
        decks: this.readDecks(dir),
        waiting: queue.filter((q) => q.to === id).map((q) => q.name)
      }
    })
    accounts.sort((a, b) => Number(b.active) - Number(a.active))
    return { accounts }
  }

  /** Copy a deck to another account: straight into the game's folder if that account is signed in, else held until it is */
  async transfer(from: string, file: string, to: string): Promise<DecksState> {
    // Only account ids and a plain .dek file name from the deck list
    if (!/^\d+$/.test(from) || !/^\d+$/.test(to) || from === to) throw new Error('Unknown account')
    if (file !== basename(file) || !file.toLowerCase().endsWith('.dek')) throw new Error('Not a deck file')
    const known = (await this.state()).accounts
    if (!known.some((a) => a.id === to) || !known.some((a) => a.id === from)) throw new Error('Unknown account')
    const steam = await this.steamRoot()
    const active = this.activeId()
    const src =
      from === active || !steam ? join(this.localDir(), basename(file)) : join(steam, 'userdata', from, APP_ID, 'ac', 'WinAppDataLocalLow', ...GAME_DIR, basename(file))
    if (!existsSync(src)) throw new Error('That deck file is gone')
    const name = basename(file).slice(0, -4)
    if (to === active) {
      const put = placeDeck(readFileSync(src), this.localDir(), name)
      log('INFO', 'decks', `copied "${name}" to the signed-in account as "${put.name}" (${basename(put.dest)})`)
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

  /**
   * Remove a deck of the signed-in account from the game's Decks folder. The file is moved to BA Scout's
   * "removed-decks" folder (not deleted), so it can be put back by hand. Other accounts' decks are left alone: Steam
   * keeps those folders in sync with its cloud, so a removal there may not stick
   */
  async remove(acc: string, file: string): Promise<DecksState> {
    if (acc !== this.activeId()) throw new Error('Sign in to that Steam account to remove its decks')
    const src = join(this.localDir(), basename(file))
    if (!src.toLowerCase().endsWith('.dek') || !existsSync(src)) throw new Error('That deck file is gone')
    const bin = join(this.dataDir, 'removed-decks')
    mkdirSync(bin, { recursive: true })
    const dest = join(bin, `${Date.now()}-${basename(file)}`)
    copyFileSync(src, dest)
    unlinkSync(src)
    log('INFO', 'decks', `removed "${basename(file)}" (kept a copy in removed-decks)`)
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
          const put = placeDeck(readFileSync(x.file), this.localDir(), x.name)
          log('INFO', 'decks', `delivered "${x.name}" to account ${active} as "${put.name}" (${basename(put.dest)})`)
          // Placed: off the queue even if the held copy can't be cleaned up (no second copy)
          try {
            unlinkSync(x.file)
          } catch {
            /* left in deck-transfers */
          }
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

}

/**
 * Put a transferred deck into the game's Decks folder under a new name ("Name (2)", "Name (3)"… not used there yet),
 * set both inside the file and as the file name, so the game lists it without renaming it in the editor.
 * A file that can't be read is copied as it is.
 */
export function placeDeck(srcBuf: Buffer, dir: string, name: string): { dest: string; name: string } {
  mkdirSync(dir, { recursive: true })
  const dek = readDek(srcBuf)
  if (!dek) {
    const dest = freeName(dir, name)
    writeFileSync(dest, srcBuf, { flag: 'wx' })
    return { dest, name }
  }
  const base = (typeof dek.name === 'string' && dek.name.trim()) || name
  const taken = new Set<string>()
  try {
    for (const f of readdirSync(dir)) {
      if (!f.toLowerCase().endsWith('.dek')) continue
      taken.add(f.slice(0, -4).toLowerCase())
      try {
        const n = readDek(readFileSync(join(dir, f)))?.name
        if (typeof n === 'string') taken.add(n.trim().toLowerCase())
      } catch {
        /* unreadable: its file name still counts */
      }
    }
  } catch {
    /* empty folder */
  }
  // A name not used inside any deck, whose file name (made safe for Windows) doesn't exist either: never overwrite
  const safe = (n: string): string => n.replace(/[<>:"/\\|?*]/g, '_')
  let newName = base
  for (let i = 2; taken.has(newName.toLowerCase()) || taken.has(safe(newName).toLowerCase()) || existsSync(join(dir, safe(newName) + '.dek')); i++) newName = `${base} (${i})`
  const dest = join(dir, safe(newName) + '.dek')
  writeFileSync(dest, writeDek({ ...dek, name: newName }), { flag: 'wx' })
  return { dest, name: newName }
}

/** "Name.dek", or "Name (1).dek" … if taken */
function freeName(dir: string, name: string): string {
  mkdirSync(dir, { recursive: true })
  let p = join(dir, name + '.dek')
  for (let i = 1; existsSync(p); i++) p = join(dir, `${name} (${i}).dek`)
  return p
}
