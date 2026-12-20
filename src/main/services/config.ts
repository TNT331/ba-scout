// Settings live in <userData>/settings.json
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { Settings } from '@shared/ipc'

export const DEFAULTS: Settings = {
  gameDir: '',
  logDir: '',
  pollMs: 1500,
  apiDelayMs: 1200,
  secondChannel: true,
  autoQuery: true,
  sampleFullMatches: true,
  matchSyncEnabled: true,
  devMode: false,
  unitsWindowDays: 21,
  unitsPrefetchEnemies: true,
  kdMinMinutes: 20,

  overlayEnabled: true,
  overlayAutoShow: true,
  markAlerts: true,
  globalServer: '',
  installId: '',
  // New installs: hide 3 min after the match starts loading (saved settings keep their value)
  overlayAutoHideSec: 180,
  updateCheck: true,
  updateSkip: null,
  updateChannel: 'official',
  overlayCorner: 'top-right',
  overlayPos: null,
  overlayScale: 1,
  overlayOpacity: 0.5,
  overlayDisplayId: '',
  // "form" = the Last 10 squares: off on the overlay by default (still on the main window)
  overlayColumns: { skill: true, elo: true, kd: true, winRate: true, form: false, met: true, nation: true },

  hotkeys: { overlayToggle: 'F7', overlayInteract: 'F8', breakdownPage: 'F6', showWindow: '', refresh: '' },
  overlayBreakdown: true,
  // Plain blue for your team, red for the enemy, until you pick the game's Label colors (first setup or Settings)
  playerColors: {
    player: '#4c8dff',
    transferred: '#4c8dff',
    allies: ['#4c8dff', '#4c8dff', '#4c8dff', '#4c8dff'],
    enemies: ['#ff5a5a', '#ff5a5a', '#ff5a5a', '#ff5a5a', '#ff5a5a']
  },
  colorsFromGame: false,
  language: 'en',
  setupDone: false,
  launchWithGame: false,
  // Snow, lights and a hat in December and early January
  winterTheme: true,
  // Replay overlay on when a replay starts (the overlay hotkey hides / shows all of it)
  replayOverlay: true,
  windowBounds: { width: 1320, height: 860 },
  settingsVersion: 8
}

/** The plain blue / red of 3.14, before names were shifted away from the warning red */
const BLUE_RED_314 = JSON.stringify({
  player: '#4f9cf0',
  transferred: '#4f9cf0',
  allies: ['#4f9cf0', '#4f9cf0', '#4f9cf0', '#4f9cf0'],
  enemies: ['#ff5a4a', '#ff5a4a', '#ff5a4a', '#ff5a4a', '#ff5a4a']
})

/** The light blue / coral defaults of 3.15–3.33 */
const LIGHT_315 = JSON.stringify({
  player: '#6cb4ff',
  transferred: '#6cb4ff',
  allies: ['#6cb4ff', '#6cb4ff', '#6cb4ff', '#6cb4ff'],
  enemies: ['#ff8a5c', '#ff8a5c', '#ff8a5c', '#ff8a5c', '#ff8a5c']
})

/** The colours earlier versions filled in by default (3.6–3.13) */
const OLD_DEFAULT_COLORS = JSON.stringify({
  player: '#1990e7',
  transferred: '#69d0f1',
  allies: ['#16b957', '#006a51', '#00c3ac', '#24d101'],
  enemies: ['#e52c23', '#ee10a3', '#ec6b65', '#ff5721', '#e59925']
})

const KNOWN = Object.keys(DEFAULTS) as (keyof Settings)[]

export class Config {
  readonly file: string
  private data: Settings

  constructor(dataDir: string) {
    this.file = join(dataDir, 'settings.json')
    this.data = structuredClone(DEFAULTS)
    this.load()
  }

  private load(): void {
    try {
      if (!existsSync(this.file)) return
      const before = (JSON.parse(readFileSync(this.file, 'utf8')) as { settingsVersion?: number }).settingsVersion || 1
      this.loadFile()
      // 3.5: overlay moved to the top right and made more see-through for everyone
      if (before < 2) {
        this.data.overlayCorner = 'top-right'
        this.data.overlayPos = null
      }
      // 3.6: "opacity" now means the background only, and the default is much lighter
      if (before < 3) this.data.overlayOpacity = 0.5
      // 3.13: the overlay's Last 10 squares are hidden by default (turn back on in Settings)
      if (before < 4) this.data.overlayColumns = { ...this.data.overlayColumns, form: false }
      // 3.14: the default colours are plain blue / red; replace the old defaults if never changed
      if (before < 5 && JSON.stringify(this.data.playerColors) === OLD_DEFAULT_COLORS) this.data.playerColors = structuredClone(DEFAULTS.playerColors)
      // 3.15: default names coral / light blue, so they don't look like warnings
      if (before < 6 && JSON.stringify(this.data.playerColors) === BLUE_RED_314) this.data.playerColors = structuredClone(DEFAULTS.playerColors)
      // 3.31: minimum game length back to 20 min for everyone (skill and K/D comparable across players)
      if (before < 7) this.data.kdMinMinutes = 20
      // 3.33: plain blue / red by default, and the game's own colours only when chosen. Colours never changed
      // (still a built-in default) also stop following the game's settings, which used to be on by default
      if (before < 8) {
        const pc = JSON.stringify(this.data.playerColors)
        if (pc === LIGHT_315 || pc === BLUE_RED_314 || pc === OLD_DEFAULT_COLORS) {
          this.data.playerColors = structuredClone(DEFAULTS.playerColors)
          this.data.colorsFromGame = false
        }
      }
      if (before < 8) {
        this.data.settingsVersion = 8
        this.save()
      }
    } catch {
      /* broken file: run on defaults */
    }
  }

  private loadFile(): void {
    try {
      if (!existsSync(this.file)) return
      const raw = JSON.parse(readFileSync(this.file, 'utf8')) as Record<string, unknown>
      for (const k of KNOWN) {
        if (raw[k] === undefined) continue
        const def = DEFAULTS[k]
        // Nested objects: merge so a newer default key isn't lost
        if (def && typeof def === 'object' && !Array.isArray(def) && raw[k] && typeof raw[k] === 'object') {
          ;(this.data as unknown as Record<string, unknown>)[k] = { ...(def as object), ...(raw[k] as object) }
        } else {
          ;(this.data as unknown as Record<string, unknown>)[k] = raw[k]
        }
      }
    } catch {
      /* broken file: run on defaults */
    }
  }

  all(): Settings {
    return structuredClone(this.data)
  }
  get<K extends keyof Settings>(k: K): Settings[K] {
    return this.data[k]
  }

  set(patch: Partial<Settings>): Settings {
    for (const [k, v] of Object.entries(patch)) {
      if ((KNOWN as string[]).includes(k)) (this.data as unknown as Record<string, unknown>)[k] = v
    }
    this.save()
    return this.all()
  }

  private save(): void {
    try {
      mkdirSync(dirname(this.file), { recursive: true })
      let onDisk: Record<string, unknown> = {}
      try {
        if (existsSync(this.file)) onDisk = JSON.parse(readFileSync(this.file, 'utf8')) as Record<string, unknown>
      } catch {
        onDisk = {}
      }
      writeFileSync(this.file, JSON.stringify({ ...onDisk, ...this.data }, null, 2), 'utf8')
    } catch {
      /* can't write (permissions / disk full): change lives in memory only */
    }
  }
}

/** Common Steam install locations, for auto-detect */
const STEAM_ROOTS = ['C:\\Program Files (x86)\\Steam', 'C:\\Program Files\\Steam', 'D:\\Steam', 'E:\\Steam', 'F:\\Steam', 'D:\\SteamLibrary', 'E:\\SteamLibrary']

/** Given a folder, is it the game root (or its GameLogs)? */
export function resolveGameDir(dir: string): { gameDir: string; logDir: string } | null {
  if (!dir) return null
  for (const d of [dir, join(dir, '..')]) {
    if (existsSync(join(d, 'BrokenArrow.exe')) || existsSync(join(d, 'GameLogs'))) {
      return { gameDir: d, logDir: join(d, 'GameLogs') }
    }
  }
  return null
}

/** Find broken_arrow/GameLogs: common Steam roots first, then libraries listed in libraryfolders.vdf */
export function detectLogDir(): string | null {
  const tries: string[] = []
  for (const root of STEAM_ROOTS) {
    tries.push(join(root, 'steamapps', 'common', 'broken_arrow', 'GameLogs'))
    const vdf = join(root, 'steamapps', 'libraryfolders.vdf')
    try {
      if (existsSync(vdf)) {
        const text = readFileSync(vdf, 'utf8')
        for (const m of text.matchAll(/"path"\s+"([^"]+)"/g)) {
          tries.push(join(m[1].replace(/\\\\/g, '\\'), 'steamapps', 'common', 'broken_arrow', 'GameLogs'))
        }
      }
    } catch {
      /* skip this library */
    }
  }
  for (const t of tries) if (existsSync(t)) return t
  return null
}
