// Favourite (pinned) players: a list kept on this PC, shown in the Favourites tab
import type { Db } from './db'

export interface FavEntry {
  id: string
  name: string
  addedAt: number
}

const KEY = 'favourites'
const MAX = 200

export class FavStore {
  private list: FavEntry[] = []

  constructor(private db: Db) {
    try {
      const v = JSON.parse(db.meta(KEY) || '[]') as FavEntry[]
      if (Array.isArray(v)) this.list = v.filter((f) => f && /^\d+$/.test(String(f.id)))
    } catch {
      /* start empty */
    }
  }

  private save(): void {
    this.db.setMeta(KEY, JSON.stringify(this.list))
  }

  all(): FavEntry[] {
    return this.list.slice()
  }

  has(id: string): boolean {
    return this.list.some((f) => f.id === id)
  }

  /** Add or remove; returns whether it is a favourite now */
  toggle(id: string, name: string): boolean {
    if (this.has(id)) {
      this.list = this.list.filter((f) => f.id !== id)
      this.save()
      return false
    }
    this.list.unshift({ id, name, addedAt: Date.now() })
    this.list = this.list.slice(0, MAX)
    this.save()
    return true
  }

  /** Keep the shown name current */
  rename(id: string, name: string): void {
    const f = this.list.find((x) => x.id === id)
    if (f && name && f.name !== name) {
      f.name = name
      this.save()
    }
  }
}
