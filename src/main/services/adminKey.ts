// Your personal cheater-list key (made in the admin panel under Members), kept encrypted by Windows.
// The owner key is never taken: it doesn't start with the personal-key prefix.
import { safeStorage } from 'electron'
import { existsSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { join } from 'path'
import { log } from '../logger'

export const MEMBER_PREFIX = 'bsk_'

export interface KeyStore {
  get(): string | null
  /** false = can't be kept safely on this PC */
  set(key: string): boolean
  clear(): void
}

export function adminKeyStore(dataDir: string): KeyStore {
  const file = join(dataDir, 'admin-key.bin')
  return {
    get() {
      try {
        if (!existsSync(file) || !safeStorage.isEncryptionAvailable()) return null
        return safeStorage.decryptString(readFileSync(file))
      } catch (e) {
        log('WARN', 'global', "couldn't read the saved admin key", String((e as Error)?.message || e))
        return null
      }
    },
    set(key) {
      if (!safeStorage.isEncryptionAvailable()) return false
      writeFileSync(file, safeStorage.encryptString(key))
      return true
    },
    clear() {
      rmSync(file, { force: true })
    }
  }
}
