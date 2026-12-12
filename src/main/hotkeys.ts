// Global hotkeys
import { globalShortcut } from 'electron'
import type { Hotkeys } from '@shared/ipc'

export type HotkeyAction = keyof Hotkeys

export class HotkeyManager {
  private errors: string[] = []
  private suspended = false

  constructor(
    private keys: () => Hotkeys,
    private actions: Record<HotkeyAction, () => void>
  ) {}

  /** Re-register everything from settings */
  apply(): string[] {
    globalShortcut.unregisterAll()
    this.errors = []
    if (this.suspended) return this.errors
    const keys = this.keys()
    const used = new Set<string>()
    for (const action of Object.keys(this.actions) as HotkeyAction[]) {
      const acc = String(keys[action] || '').trim()
      if (!acc || used.has(acc)) continue
      used.add(acc)
      let ok = false
      try {
        ok = globalShortcut.register(acc, () => this.actions[action]())
      } catch {
        ok = false
      }
      if (!ok) this.errors.push(acc)
    }
    return this.errors
  }

  /** While the Settings page is recording a new key, don't fire the old ones */
  suspend(on: boolean): void {
    this.suspended = on
    this.apply()
  }

  failed(): string[] {
    return [...this.errors]
  }

  dispose(): void {
    globalShortcut.unregisterAll()
  }
}
