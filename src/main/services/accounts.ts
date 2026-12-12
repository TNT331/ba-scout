// Your accounts on this PC (from the game log): main / smurf, which one the sidebar shows
import type { AccountsState, MyAccount } from '@shared/ipc'
import type { Db } from './db'

interface Stored {
  id: string
  name: string
  elo: number | null
  role: 'main' | 'smurf' | null
  notMine: boolean
  seenAt: number
}

interface Saved {
  list: Stored[]
  active: string | null
  public: boolean
  /** A new account showed up and the main/smurf question hasn't been answered */
  ask: boolean
}

const KEY = 'accounts'

export class AccountStore {
  private s: Saved = { list: [], active: null, public: false, ask: false }

  constructor(
    private db: Db,
    /** Called when the list or the roles change (sync to the server) */
    private onChange: () => void
  ) {
    try {
      const v = JSON.parse(db.meta(KEY) || 'null') as Saved | null
      if (v?.list) this.s = { list: v.list, active: v.active ?? null, public: !!v.public, ask: !!v.ask }
    } catch {
      /* start empty */
    }
  }

  private save(changed = true): void {
    this.db.setMeta(KEY, JSON.stringify(this.s))
    if (changed) this.onChange()
  }

  /** Accounts that are yours (not marked "not my account") */
  mine(): Stored[] {
    return this.s.list.filter((a) => !a.notMine)
  }

  /** A known account (yours or not) with exactly this in-game name */
  byName(name: string): Stored | null {
    return this.s.list.slice().sort((a, b) => b.seenAt - a.seenAt).find((a) => a.name === name) ?? null
  }

  /** The log shows this account playing here. Returns true if the main/smurf question should be asked now. */
  see(id: string, name: string): boolean {
    const a = this.s.list.find((x) => x.id === id)
    if (a) {
      const renamed = a.name !== name
      a.name = name
      a.seenAt = Date.now()
      this.save(renamed)
      return false
    }
    this.s.list.push({ id, name, elo: null, role: null, notMine: false, seenAt: Date.now() })
    if (this.mine().length >= 2) this.s.ask = true
    this.save()
    return this.s.ask
  }

  setElo(id: string, elo: number): void {
    const a = this.s.list.find((x) => x.id === id)
    if (a && a.elo !== elo) {
      a.elo = elo
      this.save(false)
    }
  }

  /** Answer to the main/smurf question (or the manage dialog) */
  setRoles(o: { main: string | null; notMine: string[]; public: boolean }): void {
    const not = new Set(o.notMine)
    for (const a of this.s.list) {
      a.notMine = not.has(a.id)
      a.role = a.notMine ? null : o.main ? (a.id === o.main ? 'main' : 'smurf') : null
    }
    this.s.public = o.public
    this.s.ask = false
    if (this.s.active && not.has(this.s.active)) this.s.active = null
    this.save()
  }

  /** Later: don't ask again until another new account shows up */
  dismiss(): void {
    this.s.ask = false
    this.save(false)
  }

  setActive(id: string | null): void {
    this.s.active = id && this.mine().some((a) => a.id === id) ? id : null
    this.save(false)
  }

  activeId(): string | null {
    return this.s.active
  }

  isPublic(): boolean {
    return this.s.public
  }

  state(currentId: string | null, verified: boolean | null): AccountsState {
    const list: MyAccount[] = this.s.list.map((a) => ({ ...a, current: a.id === currentId }))
    return { accounts: list, active: this.s.active, public: this.s.public, ask: this.s.ask, verified }
  }
}
