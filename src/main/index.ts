// Main process
import { APP_VERSION } from './appVersion'
import { app, BrowserWindow, Notification, net, screen, shell } from 'electron'
import { spawn } from 'node:child_process'
import { tmpdir } from 'node:os'
import { cpSync, existsSync, mkdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { LogParser, type LogMatch } from '@shared/log'
import type { AccountsState, AppStatus, EventMap, MatchNations, PlayerCard, RecentUnits, SessionState } from '@shared/ipc'
import { readMatch } from '@shared/units/recent'
import { storedRaw } from './services/sampleStore'
import { Config, detectLogDir } from './services/config'
import { Db, seedFromLegacy } from './services/db'
import { BatraceClient } from './services/batrace'
import { LogWatcher } from './services/logWatcher'
import { PlayerService, loadLogMaps, loadMapNames, resolveMapId } from './services/players'
import { UnitsService } from './services/units'
import { detectGameColors } from './services/gameColors'
import type { GameColors } from '@shared/ipc'
import { QueryService, inOrder } from './services/query'
import { Tracker } from './services/tracker'
import { MarkStore } from './services/marks'
import { adminKeyStore } from './services/adminKey'
import { GlobalList } from './services/globalList'
import { AccountStore } from './services/accounts'
import { FavStore } from './services/favs'
import { GLOBAL_SERVER_URL } from '@shared/globalServer'
import { randomUUID } from 'node:crypto'
import { MatchSync } from './services/matchSync'
import { OverlayController } from './overlay'
import { ReplayBar } from './replayBar'
import { FocusWatch } from './focusWatch'
import { readReplay, replayOfMatch } from './services/replays'
import { HotkeyManager } from './hotkeys'
import { registerIpc } from './ipc'
import { DeckService } from './services/decks'
import { initLog, log, logOnce, setLogInstallId, shortInstallId } from './logger'
import { AutoLaunch, BACKGROUND_ARG } from './autoLaunch'
import { Updater } from './update/updater'
import { readBoot, type Boot } from './update/startup'

// Own data folder
const LEGACY_DIR = join(app.getPath('appData'), 'broken-arrow-log-assistant')
const APPDATA_DIR = join(app.getPath('appData'), 'ba-scout')
app.setPath('userData', portableDataDir() ?? APPDATA_DIR)
/** Taskbar / window icon: build/icon.png, next to out/ both in the project and in the portable app */
const APP_ICON = join(__dirname, '../../build/icon.png')

/** Portable build ("BA Scout.exe" from the portable zip) */
function portableDataDir(): string | null {
  if (!app.isPackaged) return null
  const dir = join(dirname(process.execPath), 'data')
  try {
    if (!existsSync(dir)) {
      if (existsSync(APPDATA_DIR)) cpSync(APPDATA_DIR, dir, { recursive: true })
      else mkdirSync(dir, { recursive: true })
    }
    return dir
  } catch {
    return null // read-only folder (e.g. inside Program Files): fall back to AppData
  }
}

export interface Services {
  config: Config
  db: Db
  parser: LogParser
  watcher: LogWatcher
  client: BatraceClient
  players: PlayerService
  query: QueryService
  tracker: Tracker
  marks: MarkStore
  global: GlobalList
  sync: MatchSync
  /** Recent units for a player; uses the live match's map if they're in it */
  loadUnits: (pid: string, fetch: boolean, budget?: number, allNations?: boolean) => Promise<RecentUnits>
  overlay: OverlayController
  /** Scoreboard over the game while watching a replay (test) */
  replayBar: ReplayBar
  /** Which program is in front */
  focus: FocusWatch
  hotkeys: HotkeyManager
  send: <K extends keyof EventMap>(channel: K, payload: EventMap[K]) => void
  session: () => SessionState
  status: () => AppStatus
  queryRoster: (opts?: { refresh?: boolean }) => void
  detectColors: () => Promise<GameColors>
  showMain: () => void
  restartWatcher: () => void
  autoLaunch: AutoLaunch
  /** Overlay flag click: the enemy team's nation (null: back to the guess) */
  setEnemyNation: (nation: 'US' | 'RU' | null) => void
  accounts: AccountStore
  favs: FavStore
  accountsState: () => AccountsState
  /** Roles or the active account changed: update the sidebar and the server */
  accountsChanged: () => void
  /** Live scouting (match or lobby) is running or about to start */
  scoutBusy: () => boolean
  updater: Updater
  decks: DeckService
}

const gotLock = app.requestSingleInstanceLock()
if (!gotLock) app.quit()
/** Started by the update helper (--update-from / --update-failed): read the flags, write our pid right away */
const updateBoot: Boot | null = gotLock && app.isPackaged ? readBoot(process.argv, dirname(process.execPath), APP_VERSION) : null

let win: BrowserWindow | null = null
let services: Services | null = null

/** Push to both windows */
function send<K extends keyof EventMap>(channel: K, payload: EventMap[K]): void {
  if (win && !win.isDestroyed()) win.webContents.send(channel, payload)
  const ov = services?.overlay.webContents()
  if (ov) ov.send(channel, payload)
}

function createWindow(): void {
  const saved = services?.config.get('windowBounds') || { width: 1320, height: 860 }
  // Fit the screen it opens on (e.g. 1366x768 at 125% leaves ~1090x610): never bigger than its work area
  const wa = screen.getPrimaryDisplay().workArea
  // 1040: narrowest width every page fits without a sideways scrollbar (measured on Live, Player, Game, Search)
  const minW = Math.min(1040, wa.width)
  const minH = Math.min(620, wa.height)
  win = new BrowserWindow({
    width: Math.min(wa.width, Math.max(minW, Number(saved.width) || 1320)),
    height: Math.min(wa.height, Math.max(minH, Number(saved.height) || 860)),
    minWidth: minW,
    minHeight: minH,
    show: false,
    autoHideMenuBar: true,
    backgroundColor: '#0f1115',
    title: 'BA Scout',
    ...(existsSync(APP_ICON) ? { icon: APP_ICON } : {}),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: false,
      contextIsolation: true
    }
  })
  // Started by Windows at sign-in with "open with Broken Arrow" on: stay in the tray until the game runs
  const hidden = startHidden
  startHidden = false
  win.on('ready-to-show', () => {
    if (hidden) log('INFO', 'app', 'started in the background, waiting for Broken Arrow')
    else win?.show()
  })
  // Updater: window shown + 15 s without a renderer crash = started fine
  win.on('show', () => services?.updater.windowShown())
  // Closing the main window quits the app (the hidden overlay window would otherwise keep it alive), unless "open with Broken Arrow" is on
  win.webContents.on('render-process-gone', (_e, d) => {
    log('ERROR', 'ui', `main window renderer gone: ${d.reason} (exit ${d.exitCode})`)
    if (d.reason !== 'clean-exit') services?.updater.rendererCrashed()
    if (d.reason !== 'clean-exit' && win && !win.isDestroyed()) setTimeout(() => win?.reload(), 500)
  })
  win.on('unresponsive', () => log('WARN', 'ui', 'main window not responding'))
  // DevTools (F12 or Ctrl+Shift+I): Quickstart / dev launch, or dev mode in the portable build
  win.webContents.on('before-input-event', (e, input) => {
    if (input.type !== 'keyDown') return
    const want = input.key === 'F12' || (input.control && input.shift && input.key.toLowerCase() === 'i')
    if (!want || !(!app.isPackaged || services?.config.get('devMode'))) return
    e.preventDefault()
    win?.webContents.toggleDevTools()
  })
  win.on('responsive', () => log('INFO', 'ui', 'main window responding again'))
  win.on('closed', () => app.quit())
  win.on('close', (e) => {
    try {
      const b = win?.getBounds()
      if (b && !win?.isMaximized()) services?.config.set({ windowBounds: { width: b.width, height: b.height } })
    } catch {
      /* not critical */
    }
    if (!quitting && services?.autoLaunch.isOn()) {
      e.preventDefault()
      win?.hide()
    }
  })
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) void shell.openExternal(url)
    return { action: 'deny' }
  })
  if (process.env.ELECTRON_RENDERER_URL) void win.loadURL(process.env.ELECTRON_RENDERER_URL)
  else void win.loadFile(join(__dirname, '../renderer/index.html'))
}

let quitting = false
let startHidden = false

/** Broken Arrow started: bring BA Scout up behind it without taking focus from the game */
function onGameStart(): void {
  if (!win || win.isDestroyed()) createWindow()
  if (win && !win.isVisible()) win.showInactive()
}

function showMain(): void {
  if (!win || win.isDestroyed()) createWindow()
  if (!win) return
  if (win.isMinimized()) win.restore()
  win.show()
  win.focus()
}

/** First launch: take the game folder from the old app's settings if it had one */
function legacyPaths(): { gameDir?: string; logDir?: string } {
  try {
    const f = join(LEGACY_DIR, 'settings.json')
    if (!existsSync(f)) return {}
    const s = JSON.parse(readFileSync(f, 'utf8')) as { gameDir?: string; logDir?: string }
    return { gameDir: s.gameDir || undefined, logDir: s.logDir && existsSync(s.logDir) ? s.logDir : undefined }
  } catch {
    return {}
  }
}

function startServices(): Services {
  const dataDir = app.getPath('userData')
  initLog(dataDir)
  log('INFO', 'app', `BA Scout ${APP_VERSION} starting`, { platform: process.platform, electron: process.versions.electron })
  const config = new Config(dataDir)
  log('INFO', 'app', 'settings', { logDir: config.get('logDir'), kdMinMinutes: config.get('kdMinMinutes'), recentGames: 30 })
  if (!config.get('logDir')) {
    const legacy = legacyPaths()
    const detected = legacy.logDir || detectLogDir()
    if (detected) config.set({ logDir: detected, gameDir: legacy.gameDir || join(detected, '..') })
  }

  const dbFile = join(dataDir, 'scout.sqlite')
  const seeded = seedFromLegacy(dbFile, join(LEGACY_DIR, 'dragon.sqlite'))
  const db = new Db(dbFile)
  // Stored full games older than 30 days: deleted now and about once a day
  const pruneSamples = (): void => {
    const n = db.pruneSamples()
    if (n) log('INFO', 'db', `deleted ${n} stored full games older than 30 days`)
  }
  pruneSamples()
  setInterval(pruneSamples, 24 * 3600 * 1000)
  // Shrink the file now (before any scouting) if a lot was freed; at most once a week
  const vac = db.vacuumIfWorth()
  if (vac) log('INFO', 'db', `database compacted: ${vac.freedMb} MB freed in ${vac.ms} ms`)
  loadMapNames(db)
  loadLogMaps(db)
  if (seeded) setTimeout(() => send('toast', { kind: 'info', text: 'Imported your match history from the previous version.' }), 3000)

  const tracker = new Tracker(db)
  const marks = new MarkStore(db)
  // Global cheater list: built-in server (shared/globalServer.ts); dev mode can point it elsewhere
  if (!config.get('installId')) config.set({ installId: randomUUID() })
  setLogInstallId(String(config.get('installId') || ''))
  const global = new GlobalList(db, {
    adminKey: adminKeyStore(dataDir),
    server: () => String((config.get('devMode') && config.get('globalServer')) || GLOBAL_SERVER_URL || ''),
    installId: () => String(config.get('installId') || ''),
    appVersion: APP_VERSION,
    reporter: () => {
      const name = parser.snapshot().localName
      return { pid: localPid(name), name }
    },
    onChange: (changed) => {
      for (const pid of changed) query.patch(pid, { globalMark: global.get(pid) })
      send('global:changed', { state: global.state(), list: global.list() })
      // Newly listed while they're in your match: warn now
      const q = query.current()
      if (changed.length && q.cards.length && !q.endedAt) alertMarked(q.cards.filter((c) => changed.includes(c.id)))
    }
  })
  const favs = new FavStore(db)
  // Your accounts on this PC (main / smurf)
  let verified: boolean | null = null
  const accounts = new AccountStore(db, () => syncAccounts())
  /** The account the game last confirmed (a match roster had its name and id) */
  let lastAccount: string | null = null

  const client = new BatraceClient(
    db,
    // Below 1.2 s only in dev mode (testing faster lookups, agreed with BATRACE); turning dev mode off goes back to at least 1.2 s
    () => {
      const d = Number(config.get('apiDelayMs')) || 1200
      return config.get('devMode') ? Math.max(400, d) : Math.max(1200, d)
    },
    // Second channel (second access code from BATRACE): on unless turned off in Settings
    () => config.get('secondChannel') !== false,
    () => send('app:status', null)
  )
  // Your decks per Steam account: nation and specs from past games, copying between accounts
  const decks = new DeckService(db, () => String(config.get('logDir') || ''), dataDir, () => send('decks:changed', null))
  // Held decks go in once their account signs in
  setInterval(() => decks.deliver(), 20_000)
  const players = new PlayerService(client, db, tracker, () => ({ kdMinMinutes: Number(config.get('kdMinMinutes')) || 20 }), marks, (pid) => global.get(pid))
  const query = new QueryService(
    players,
    {
      state: (s) => send('query:state', s),
      card: (c) => send('query:card', c)
    },
    () => config.get('sampleFullMatches') !== false,
    (cards, cancelled) => afterScout(cards, cancelled),
    // The enemy team's first look is in (everyone's, if teams aren't known yet): pop the overlay once
    () => {
      if (!autoPop) return
      autoPop = false
      if (inReplay()) return
      if (config.get('overlayAutoShow')) {
        log('INFO', 'app', 'basic stats ready, showing overlay')
        overlay.show({ autoHide: true, since: matchLoadedAt })
      }
    }
  )

  const units = new UnitsService(client, db)
  /** Unit lookups for players in the live match prefer that match's map */
  /** `onlyDeck` (default: live match players): only their current deck (same nation + spec combo) */
  function loadUnits(pid: string, fetch: boolean, budget = 30, allNations = false, enough?: number, onlyDeck?: boolean): Promise<RecentUnits> {
    const q = query.current()
    const inMatch = q.cards.some((c) => c.id === pid)
    const mapLabel = inMatch ? q.map || parser.snapshot().current?.map || '' : ''
    const map = mapLabel ? { id: resolveMapId(mapLabel), name: mapLabel } : null
    if (map && map.id == null) logOnce('mapmiss:' + mapLabel, 'WARN', 'data', `couldn't match game-log map "${mapLabel}" to a BATRACE map id yet`)
    query.patch(pid, { unitsState: 'loading' })
    return units
      .load(pid, {
        fetch,
        budget,
        enough,
        map,
        allNations,
        side: inMatch && !allNations ? sideFor(pid) : null,
        onlyDeck: onlyDeck ?? (inMatch && !allNations),
        onUpdate: (u) => {
          query.patch(pid, { units: u })
          send('units:update', u)
        }
      })
      .then((u) => {
        query.patch(pid, { units: u, unitsState: 'done' })
        send('units:update', u)
        // The units lookup saved full games: re-score so skill (overall and per deck) uses them
        const card = query.current().cards.find((c) => c.id === pid)
        if (card?.skill)
          void players
            .rescore(card)
            .then(() => query.patch(pid, { skill: card.skill, dots: card.dots }))
            .catch(() => undefined)
        return u
      })
      .catch((e) => {
        query.patch(pid, { unitsState: 'error' })
        throw e
      })
  }

  // Enemy openings during the scout: read their units from the games just stored (no requests)
  query.onOpening = async (c) => {
    // An enemy's latest games just landed: they sharpen the guess of the enemy team's nation
    if (isEnemy(c.id)) updateNations()
    await loadUnits(c.id, false).catch(() => undefined)
  }

  // This match's nations
  const NAT = { RU: 1, US: 2 } as const
  const natName = (f: number | null | undefined): 'US' | 'RU' | null => (f === 2 ? 'US' : f === 1 ? 'RU' : null)
  let enemyPick: 'US' | 'RU' | null = null
  let nationsFid: string | null | undefined
  const deckMap = (): Record<string, 'US' | 'RU'> => {
    try {
      return JSON.parse(db.meta('deckNations') || '{}')
    } catch {
      return {}
    }
  }
  /** Side of someone's recent games on disk: newest counts double */
  function sideTally(pid: string, max = 10): { US: number; RU: number } {
    const fids = (client.peekRecentHistory(pid) || []).slice(0, max).map((m) => String(m.matchId ?? '')).filter(Boolean)
    const st = storedRaw(db, fids)
    const t = { US: 0, RU: 0 }
    let first = true
    for (const fid of fids) {
      const mi = st[fid]
      const n = mi ? natName(readMatch(pid, fid, mi)?.faction) : null
      if (!n) continue
      t[n] += first ? 2 : 1
      first = false
    }
    return t
  }
  function allyNation(): Pick<MatchNations, 'ally' | 'allyFrom' | 'deck'> {
    const deck = parser.snapshot().currentDeck || parser.snapshot().current?.localDeck || ''
    const d = deck && deck !== 'null' ? deck : null
    if (d && /^US_/i.test(d)) return { ally: 'US', allyFrom: 'deck name', deck: d }
    if (d && /^RU_/i.test(d)) return { ally: 'RU', allyFrom: 'deck name', deck: d }
    const learned = d ? deckMap()[d] : undefined
    if (learned) return { ally: learned, allyFrom: 'learned', deck: d }
    // Not known yet: the side of your latest game
    for (const id of localIds()) {
      const t = sideTally(id, 1)
      if (t.US || t.RU) return { ally: t.US > t.RU ? 'US' : 'RU', allyFrom: 'latest game', deck: d }
    }
    return { ally: null, allyFrom: null, deck: d }
  }
  const myTeam = (): string | null => query.current().cards.find((c) => c.isMe)?.team ?? null
  const isEnemy = (pid: string): boolean => {
    const mine = myTeam()
    const c = query.current().cards.find((x) => x.id === pid)
    return !!mine && !!c?.team && c.team !== mine
  }
  /** The enemy team's nation, guessed: each enemy votes for the side they played most lately */
  function enemyGuess(): MatchNations['votes'] {
    const mine = myTeam()
    if (!mine) return null
    const v = { US: 0, RU: 0 }
    let of = 0
    for (const c of query.current().cards) {
      if (!c.team || c.team === mine) continue
      const t = sideTally(c.id)
      if (!t.US && !t.RU) continue
      of++
      if (t.US > t.RU) v.US++
      else if (t.RU > t.US) v.RU++
    }
    if (!of || v.US === v.RU) return null
    const nation = v.US > v.RU ? 'US' : 'RU'
    return { nation, agree: v[nation], of }
  }
  /** Work out this match's nations; enemies' unit reads are redone from disk if the enemy side changed */
  function updateNations(): void {
    const q = query.current()
    if (q.fid !== nationsFid) {
      nationsFid = q.fid
      enemyPick = null
    }
    const prev = q.nations?.enemy ?? null
    const votes = enemyGuess()
    const n: MatchNations = { ...allyNation(), enemy: enemyPick ?? votes?.nation ?? null, enemySet: !!enemyPick, votes }
    const same = JSON.stringify(n) === JSON.stringify(q.nations ?? null)
    if (!same) query.setNations(n)
    if (prev !== n.enemy && prev != null) redoEnemies(false)
  }
  /** The enemy side changed: their unit reads again (from disk first; pull too if asked) */
  function redoEnemies(fetch: boolean): void {
    const ids = query
      .current()
      .cards.filter((c) => isEnemy(c.id) && (fetch || c.units))
      .map((c) => c.id)
    void inOrder(ids, client.parallel(), (id) => loadUnits(id, fetch, fetch ? 10 : 30, false, fetch ? 15 : undefined).catch(() => undefined))
  }
  /** Nation for one player's unit reads in this match */
  function sideFor(pid: string): number | null {
    const n = query.current().nations
    if (!n || !myTeam()) return null
    const c = query.current().cards.find((x) => x.id === pid)
    if (!c?.team) return null
    const nat = c.team === myTeam() ? n.ally : n.enemy
    return nat ? NAT[nat] : null
  }
  /** Overlay flag click: the enemy team plays this (null: back to the guess) */
  function setEnemyNation(nation: 'US' | 'RU' | null): void {
    enemyPick = nation
    log('INFO', 'scout', nation ? `enemy nation set to ${nation}` : 'enemy nation back to the guess')
    const before = query.current().nations?.enemy ?? null
    updateNations()
    if ((query.current().nations?.enemy ?? null) !== before) redoEnemies(true)
  }
  /** Learn your custom decks' nations from your finished games (once the game's full data is in) */
  function learnDecks(): void {
    let pending: { fid: string; deck: string; at: number }[] = []
    try {
      pending = JSON.parse(db.meta('deckPending') || '[]')
    } catch {
      pending = []
    }
    if (!pending.length) return
    const map = deckMap()
    const left = pending.filter((p) => {
      const mi = storedRaw(db, [p.fid])[p.fid]
      if (!mi) return Date.now() - p.at < 2 * 24 * 3600 * 1000
      for (const id of localIds()) {
        const n = natName(readMatch(id, p.fid, mi)?.faction)
        if (n) {
          if (map[p.deck] !== n) log('INFO', 'scout', `deck "${p.deck}" is ${n}`)
          map[p.deck] = n
          return false
        }
      }
      return false
    })
    db.setMeta('deckNations', JSON.stringify(map))
    db.setMeta('deckPending', JSON.stringify(left))
  }
  setInterval(learnDecks, 2 * 60 * 1000)
  // Current deck units as a scout stage: enemies up to 30 games looked at (stop at 15 of the deck), your team 10
  query.unitsStep = async (c, enemy) => {
    if (!config.get('unitsPrefetchEnemies')) return
    if (enemy) updateNations()
    await loadUnits(c.id, true, enemy ? 30 : 10, false, 15).catch(() => undefined)
  }
  query.onStart = () => {
    learnDecks()
    updateNations()
  }

  /** Request counts when the current lobby's scouting started (for the per-lobby log line) */
  let lobbyUsage: Record<string, number> = {}
  const usageSince = (from: Record<string, number>): Record<string, number> => {
    const now = client.usage()
    return Object.fromEntries(Object.keys(now).map((k) => [k, now[k] - (from[k] || 0)]).filter(([, n]) => (n as number) > 0))
  }

  /** After scouting: units from games already on disk for everyone, then pull the enemy's same-map games */
  async function afterScout(cards: PlayerCard[], cancelled: () => boolean): Promise<void> {
    log('INFO', 'scout', `stats for ${cards.length} players done`, { requests: usageSince(lobbyUsage) })
    // Map names learned from later players' analyses: fill them in for earlier players
    for (const c of cards) {
      players.refreshMapNames(c)
      query.patch(c.id, { basic: c.basic, dots: c.dots })
    }
    // Current decks were read during the scout (stage 4)
    if (!config.get('unitsPrefetchEnemies')) return
    const me = cards.find((c) => c.isMe)
    const isEnemy = (c: PlayerCard): boolean => !!me?.team && !!c.team && c.team !== me.team && c.team !== 'Spectators'
    const enemies = cards.filter(isEnemy)
    const allies = cards.filter((c) => !isEnemy(c) && c.team !== 'Spectators')
    const before = client.usage()
    for (const c of [...enemies, ...allies]) {
      if (cancelled()) return
      await loadUnits(c.id, false, 30, false, undefined, false).catch(() => undefined)
    }
    log('INFO', 'units', `breakdown complete for ${enemies.length + allies.length} players`, { requests: usageSince(before), wholeLobby: usageSince(lobbyUsage) })
  }

  const overlay = new OverlayController(config, (s) => {
    send('overlay:state', s)
    send('app:status', null)
  })

  /** Set when a live match starts; the first query of that match may pop the overlay */
  let autoPop = false
  /** When the live match started loading (null: launched mid-match, so the auto-hide counts from the pop) */
  let matchLoadedAt: number | null = null

  // Overlays only show while Broken Arrow is in front (Windows tells which program is; nothing is read from the game)
  const focus = new FocusWatch()
  /** The screen the game's window is on (from Windows' window position), or null before it's seen */
  const gameDisplay = (): Electron.Display | null => {
    const r = focus.gameRect()
    if (!r) return null
    // Windows gives physical pixels; Electron's screens are in scaled units
    const dip = process.platform === 'win32' ? screen.screenToDipRect(null, r) : r
    return screen.getDisplayMatching(dip)
  }
  // Replays: always the game's screen (the bar reads the game's clock from it); else the Settings screen, else primary
  const replayBar = new ReplayBar(() => {
    const g = gameDisplay()
    if (g) return g
    const id = String(config.get('overlayDisplayId') || '')
    return screen.getAllDisplays().find((d) => String(d.id) === id) || screen.getPrimaryDisplay()
  }, () => config.get('replayOverlay') !== false)
  focus.onChange((v) => {
    overlay.setGameInFront(v)
    replayBar.setGameInFront(v)
  })
  let lastGameScreen: string | null = null
  focus.onGameRect(() => {
    const g = gameDisplay()
    const id = g ? String(g.id) : null
    overlay.gameDisplayId = id
    if (id === lastGameScreen) return
    lastGameScreen = id
    log('INFO', 'focus', `game is on screen ${id}`, g?.bounds)
    overlay.gameScreenChanged()
    replayBar.relayout()
  })
  /** The game is showing a downloaded replay (its id), not a live match: no scouting, no overlay pop, not recorded */
  let replayFid: string | null = null
  /** A replay is on (or its bar is still up while it reloads after a skip): the scouting overlay stays off */
  const inReplay = (): boolean => !!replayFid || !!replayBar.running()
  overlay.blocked = inReplay
  /** Checks the match the log shows now; on a replay, turns scouting off for it and shows the replay bar */
  const checkReplay = (): boolean => {
    const cur = parser.snapshot().current
    const fid = cur ? replayOfMatch(cur.fid, cur.players.map((p) => p.id)) : null
    if (!fid) return false
    if (replayFid !== fid) {
      replayFid = fid
      autoPop = false
      if (queryTimer) clearTimeout(queryTimer)
      queryTimer = null
      if (overlay.state().visible) overlay.hide()
      log('INFO', 'replay', 'the game is showing a replay, not scouting it', { fid })
      try {
        replayBar.start(readReplay(fid))
      } catch (e) {
        log('WARN', 'replay', 'replay bar: ' + (e as Error).message, { fid })
      }
    }
    return true
  }

  const parser = new LogParser((type, data) => {
    send('session:state', session())
    if (type === 'localName' || type === 'roster') noteAccount()
    // Broken Arrow just started on a Steam account BA Scout hasn't seen: find it now, so the "is this yours?" question
    // comes at launch (not after a game) and its decks can be moved right away
    if (type === 'localName' && !watcher.isHistorical()) void identifyAccount(String(data))
    if (type === 'localName') send('app:status', null)
    if (!watcher.isHistorical()) {
      if (type === 'matchStart') log('INFO', 'log', 'match loading', { map: (data as LogMatch)?.map, scenario: (data as LogMatch)?.scenario })
      if (type === 'roster') {
        const r = data as { fid: string | null; map: string; players: { team: string | null }[] }
        log('INFO', 'log', 'roster', { fid: r?.fid, map: r?.map, players: r?.players?.length, teamless: r?.players?.filter((p) => !p.team).length })
      }
      if (type === 'fid') log('INFO', 'log', 'match id ' + String(data))
      if (type === 'matchEnd') log('INFO', 'log', 'match ended', { fid: (data as LogMatch)?.fid, minutes: Math.round(((data as LogMatch)?.durationSec || 0) / 60) })
    }
    if (type === 'matchEnd') {
      const m = data as LogMatch
      if (replayFid && !watcher.isHistorical()) {
        // The game says the replay ended: nothing to record. The bar closes once the replay's clock has been gone
        // from the screen for a while (leaving the replay), not right away
        replayFid = null
        replayBar.endWhenClockGone()
      } else if (!watcher.isHistorical()) {
        sync.recordFromLog(m)
        // Your new rating, once BATRACE has the game
        setTimeout(() => void refreshMe(true), 60_000)
        setTimeout(() => void refreshMe(true), 4 * 60_000)
        // Your deck's nation is learned once this game's full data is in (learnDecks)
        if (m.fid && m.localDeck && m.localDeck !== 'null' && !/^(US|RU)_/i.test(m.localDeck)) {
          try {
            const list = JSON.parse(db.meta('deckPending') || '[]') as { fid: string; deck: string; at: number }[]
            if (!list.some((x) => x.fid === m.fid)) list.push({ fid: m.fid, deck: m.localDeck, at: Date.now() })
            db.setMeta('deckPending', JSON.stringify(list.slice(-20)))
          } catch {
            /* not critical */
          }
        }
        // Keep the match in the main window until the next one starts; it's just flagged as over.
        // The overlay hides (user): F7 brings it back, with the post-game scores
        query.markEnded()
        alerted.clear()
        autoPop = false
        if (overlay.state().visible) {
          overlay.hide()
          log('INFO', 'app', 'match ended: overlay hidden')
        }
      }
    }
    if (watcher.isHistorical()) return
    if (type === 'matchStart') {
      // A new match or replay: find out again which. Skipping ahead in a replay can reload it, so a running replay
      // bar stays up until the log shows a match that isn't a replay (the roster check below)
      if (replayBar.running()) log('INFO', 'replay', 'match loading while the replay bar is up: keeping it until the players show what this is')
      replayFid = null
      autoPop = true
      matchLoadedAt = Date.now()
      // Fresh global list for the new match (skipped if checked in the last 2 minutes)
      void global.refresh(2 * 60 * 1000)
    }
    if (type === 'roster' || type === 'fid') {
      if (checkReplay()) return
      // A real match (not a replay) is loading: the replay bar goes
      if (replayBar.running() && parser.snapshot().current?.players.length) {
        log('INFO', 'replay', 'a match that is not a replay is loading: replay bar off')
        replayBar.stop()
      }
    }
    if (type === 'matchStart' || type === 'roster') {
      lobbyGen++ // a match is loading: stop warming up the lobby
      scheduleQuery()
    }
    if (type === 'lobbyPlayers') scheduleLobby()
  })

  const watcher = new LogWatcher({
    dir: () => String(config.get('logDir') || ''),
    pollMs: () => Number(config.get('pollMs')) || 1500,
    parser,
    onState: () => {
      send('session:state', session())
      send('app:status', null)
    },
    // Launched mid-match: scout now that history has been replayed
    onCatchUpDone: () => {
      if (!watcher.isStale() && parser.snapshot().current?.players.length && !checkReplay()) {
        autoPop = true
        matchLoadedAt = null
        scheduleQuery()
      }
    }
  })

  /** Your BATRACE id(s): the roster entry whose name matches the log's local name */
  const localIds = (): string[] => {
    const snap = parser.snapshot()
    const ids = new Set<string>()
    const known = db.meta('localIds')
    if (known) for (const id of known.split(',')) if (id) ids.add(id)
    if (snap.localName) {
      for (const m of [snap.current, ...parser.archived]) {
        for (const pl of m?.players || []) if (pl.name === snap.localName) ids.add(pl.id)
      }
    }
    const list = [...ids]
    if (list.join(',') !== (known || '')) db.setMeta('localIds', list.join(','))
    return list
  }
  // The old app kept local ids differently; if we seeded from it, derive them from its encounter table
  if (seeded && !db.meta('localIds')) {
    const rows = db.all<{ local_id: string }>('SELECT DISTINCT local_id FROM encounter')
    if (rows.length) db.setMeta('localIds', rows.map((r) => r.local_id).join(','))
  }

  const sync = new MatchSync(client, db, tracker, localIds)

  const session = (): SessionState => ({ snapshot: parser.snapshot(), watcher: watcher.state() })

  // The roster arrives line by line: wait until it's been quiet for 2 s before scouting
  let queryTimer: NodeJS.Timeout | null = null
  function scheduleQuery(): void {
    if (!config.get('autoQuery')) return
    if (queryTimer) clearTimeout(queryTimer)
    queryTimer = setTimeout(() => {
      queryTimer = null
      // A replay (or a skip inside one, before its player list is back in the log): don't scout the old lobby
      if (checkReplay() || inReplay()) return
      queryRoster()
    }, 2000)
  }

  // Lobby: scout teammates before the match
  let lobbyGen = 0
  let lobbyTimer: NodeJS.Timeout | null = null
  const lobbyDone = new Map<string, number>()
  function scheduleLobby(): void {
    if (!config.get('autoQuery')) return
    if (lobbyTimer) clearTimeout(lobbyTimer)
    lobbyTimer = setTimeout(() => {
      lobbyTimer = null
      void warmLobby()
    }, 2000)
  }
  /** Lobby warm-ups running right now */
  let lobbyRuns = 0
  /** Live scouting is running or about to start (match or lobby): background lookups wait */
  const scoutBusy = (): boolean => query.isRunning() || lobbyRuns > 0 || !!queryTimer || !!lobbyTimer
  async function warmLobby(): Promise<void> {
    lobbyRuns++
    try {
      await warmLobbyRun()
    } finally {
      lobbyRuns--
    }
  }
  async function warmLobbyRun(): Promise<void> {
    const snap = parser.snapshot()
    // In a match already: nothing to warm up
    if (snap.current?.players?.length && !snap.current.endTime) return
    const gen = ++lobbyGen
    const me = new Set(localIds())
    const ids = Object.entries(snap.lobbyPlayers || {})
      .filter(([id]) => !me.has(id))
      .filter(([id]) => Date.now() - (lobbyDone.get(id) || 0) > 20 * 60 * 1000 && !players.cached(id, 20 * 60 * 1000))
    if (!ids.length) return
    log('INFO', 'scout', `lobby: scouting ${ids.length} player(s) before the match`, { names: ids.map(([, n]) => n) })
    const stale = (): boolean => gen !== lobbyGen
    // Teammates play your nation: their current deck on it comes right after their row
    const side = ((n) => (n === 'US' ? 2 : n === 'RU' ? 1 : null))(allyNation().ally)
    await inOrder(ids, client.parallel(), async ([id, name]) => {
      if (stale()) return
      const card = players.emptyCard(id, name, null)
      try {
        await players.loadQuick(card, false, true)
        players.saveCard(card, null)
        if (stale()) return
        if (config.get('unitsPrefetchEnemies') !== false)
          await units.load(id, { fetch: true, budget: 30, enough: 15, map: null, side, onlyDeck: !!side }).catch(() => undefined)
        if (stale()) return
        await players.loadCareer(card)
        if (stale()) return
        await players.loadForm(card)
        if (stale()) return
        if (config.get('sampleFullMatches') !== false) await players.loadNation(card)
        else await players.loadMore(card)
        if (stale()) return
        players.saveCard(card, null)
        lobbyDone.set(id, Date.now())
      } catch (e) {
        log('WARN', 'scout', `lobby: ${name} failed`, String((e as Error)?.message || e))
      }
    })
    if (!stale()) log('INFO', 'scout', `lobby: ${ids.length} player(s) ready`)
  }

  /** Lobby lines only list *other* clients; add yourself back using your known id */
  function localPid(name: string | null): string | null {
    if (!name) return null
    const snap = parser.snapshot()
    for (const m of [snap.current, ...parser.archived]) {
      const hit = m?.players?.find((p) => p.name === name)
      if (hit?.id) return hit.id
    }
    // A known account with this exact name; never a guess (a new account is confirmed by its first game)
    return accounts.byName(name)?.id ?? null
  }

  function queryRoster(opts: { refresh?: boolean } = {}): void {
    const snap = parser.snapshot()
    const cur = snap.current
    const last = query.current()
    // "Scout again" after the match ended: same players, same match (the lobby list is gone by then)
    if (!cur?.players?.length && last.endedAt && last.cards.length && opts.refresh) {
      const roster = last.cards.map((c) => ({ id: c.id, name: c.name, team: c.team ?? null }))
      alertMarked(roster)
      lobbyUsage = client.usage()
      void query.run(roster, { fid: last.fid, map: last.map, localName: snap.localName, refresh: true, ended: true })
      return
    }
    let roster = cur?.players?.length ? [...cur.players] : []
    if (!roster.length) {
      // Not started yet: use the lobby (Incoming client ids are BATRACE ids)
      roster = Object.entries(snap.lobbyPlayers || {}).map(([id, name]) => ({ id, name, team: null }))
    }
    const name = snap.localName
    if (name && !roster.some((p) => p.name === name)) {
      const me = localPid(name)
      if (me && !roster.some((p) => p.id === me)) roster.push({ id: me, name, team: null })
    }
    if (!roster.length) return
    // Only you so far (the player list isn't in the log yet, or a replay is loading): nothing worth scouting or showing
    const mine = new Set(localIds())
    if (roster.every((p) => mine.has(p.id) || (!!name && p.name === name))) {
      log('INFO', 'scout', 'only you in the player list so far: waiting for the others')
      return
    }
    alertMarked(roster)
    lobbyUsage = client.usage()
    void query.run(roster, { fid: cur?.fid ?? null, map: cur?.map || '', localName: snap.localName, ...opts })
  }

  /** Already alerted in this lobby / match, per player and source (cleared when a match ends) */
  const alerted = new Set<string>()
  /** Someone you marked, or someone on the global list (Cheater / Suspected), is in the lobby or match */
  function alertMarked(roster: { id: string; name: string }[]): void {
    const me = new Set(localIds())
    const lines: string[] = []
    let loud = false
    for (const p of roster) {
      if (me.has(p.id)) continue
      const m = marks.get(p.id)
      const g = global.get(p.id)
      const who = p.name || p.id
      if (m && !alerted.has('p:' + p.id)) {
        alerted.add('p:' + p.id)
        marks.seen(p.id, p.name)
        const renamed = m.name && p.name && m.name !== p.name ? ` (marked as ${m.name})` : ''
        lines.push(`${who}${renamed}: your mark, ${m.kind === 'cheater' ? 'cheater' : 'suspicious'}${m.note ? ' — ' + m.note : ''}`)
        if (m.kind === 'cheater') loud = true
      }
      if (g && !alerted.has('g:' + g.status + ':' + p.id)) {
        alerted.add('g:' + g.status + ':' + p.id)
        lines.push(g.status === 'cheater' ? `${who}: listed cheater (global list)${g.note ? ' — ' + g.note : ''}` : `${who}: suspected, open cheating report`)
        if (g.status === 'cheater') loud = true
      }
    }
    if (!lines.length) return
    const title = lines.length === 1 ? 'Flagged player in your match' : `${lines.length} flagged players in your match`
    log('INFO', 'marks', title, lines)
    if (config.get('markAlerts') !== false && Notification.isSupported()) new Notification({ title: 'BA Scout: ' + title, body: lines.join('\n') }).show()
    send('toast', { kind: loud ? 'error' : 'warn', text: title + ': ' + lines.join('; ') })
  }

  let gameColors: GameColors = { found: false, source: null, colors: null, candidates: [] }
  const detectColors = async (): Promise<GameColors> => {
    try {
      gameColors = await detectGameColors()
    } catch (e) {
      log('WARN', 'data', 'colour detection failed', String((e as Error)?.message || e))
    }
    send('app:status', null)
    return gameColors
  }
  setTimeout(() => void detectColors(), 1500)

  const hotkeys = new HotkeyManager(() => config.get('hotkeys'), {
    breakdownPage: () => {
      if (inReplay()) return
      if (!overlay.state().visible) overlay.show()
      send('overlay:breakdownPage', null)
    },
    // During a replay F7 shows / hides the replay bar; the scouting overlay stays off
    overlayToggle: () => (replayBar.running() ? replayBar.toggleHidden() : overlay.toggle()),
    overlayInteract: () => overlay.setInteractive(),
    showWindow: () => showMain(),
    refresh: () => {
      if (!inReplay()) queryRoster({ refresh: true })
    }
  })

  // You: name + rating in the sidebar (a button to your profile; a switcher with 2+ accounts)
  /** The account the game log shows playing right now */
  function currentId(): string | null {
    return localPid(parser.snapshot().localName)
  }
  function noteAccount(): void {
    const name = parser.snapshot().localName
    const id = currentId()
    if (!id || !name) return
    // Playing on a different account now: the sidebar follows the game again
    if (lastAccount && id !== lastAccount && accounts.activeId()) accounts.setActive(null)
    lastAccount = id
    if (accounts.see(id, name)) send('accounts:prompt', accountsState())
    send('app:status', null)
  }
  /** A new account's BATRACE id from its exact name (only when exactly one player has that name; else its first game tells) */
  const identifying = new Set<string>()
  async function identifyAccount(name: string): Promise<void> {
    if (!name || localPid(name) || identifying.has(name)) return
    identifying.add(name)
    try {
      const res = await client.searchPlayers(name, 20)
      const exact = (res?.players || []).filter((p) => String(p.name) === name)
      if (exact.length !== 1) {
        log('INFO', 'accounts', `game started on "${name}": ${exact.length} players have that exact name, waiting for its first game to know which`)
        return
      }
      const id = String(exact[0].id)
      log('INFO', 'accounts', `game started on a new account: "${name}" (${id})`)
      if (accounts.see(id, name)) send('accounts:prompt', accountsState())
      send('app:status', null)
    } catch (e) {
      log('WARN', 'accounts', `couldn't look up "${name}"`, String((e as Error)?.message || e))
    } finally {
      identifying.delete(name)
    }
  }
  // BA Scout started while the game was already open on a new account: same check once the log has been read
  setTimeout(() => {
    const n = parser.snapshot().localName
    if (n) void identifyAccount(n)
  }, 20_000)
  function accountsState(): AccountsState {
    return accounts.state(currentId(), verified)
  }
  function syncAccounts(): void {
    const mine = accounts.mine()
    void global.syncAccounts(mine.map((a) => ({ pid: a.id, name: a.name, role: a.role })), accounts.isPublic()).then((v) => {
      if (v != null) verified = v
    })
  }
  function me(): AppStatus['me'] {
    const mine = accounts.mine()
    // Picked in the switcher, else the account in the game, else the last one the game confirmed
    const pick =
      mine.find((a) => a.id === accounts.activeId()) ||
      mine.find((a) => a.id === currentId()) ||
      mine.slice().sort((a, b) => b.seenAt - a.seenAt)[0]
    const id = pick?.id || localIds()[0]
    const name = pick?.name || parser.snapshot().localName
    if (!id || !name) return null
    const elo = pick?.elo ?? players.cached(id, 24 * 3600 * 1000)?.basic?.elo ?? null
    return { id, name, elo, role: pick?.role ?? null, accounts: mine.length }
  }
  async function refreshMe(force: boolean): Promise<void> {
    noteAccount()
    const ids = new Set([currentId(), accounts.activeId()].filter((x): x is string => !!x))
    if (!ids.size && localIds()[0]) ids.add(localIds()[0])
    for (const id of ids) {
      try {
        const hist = await client.recentHistory(id, { full: false, force })
        for (const m of hist) {
          const p = Object.values(m.data?.Data || {}).find((x) => String(x.Id) === id)
          if (typeof p?.NewRating === 'number') {
            accounts.setElo(id, Math.round(p.NewRating))
            break
          }
        }
      } catch {
        /* offline: keep the last one */
      }
    }
    send('app:status', null)
  }

  const status = (): AppStatus => {
    const w = watcher.state()
    const logDir = String(config.get('logDir') || '')
    return {
      version: APP_VERSION,
      dev: !app.isPackaged,
      logDir,
      logFound: !!logDir && existsSync(logDir),
      watching: w.listening,
      stale: w.stale,
      localName: parser.snapshot().localName,
      me: me(),
      api: client.health(),
      overlay: overlay.state(),
      hotkeyErrors: hotkeys.failed(),
      gameColors,
      pcId: shortInstallId(String(config.get('installId') || '')) || null,
      update: updater.state()
    }
  }

  // App updates (GitHub releases repo): own server, never touches BATRACE's pacing
  const env = process.env
  const updater = new Updater({
    current: APP_VERSION,
    appDir: dirname(process.execPath),
    packaged: app.isPackaged,
    platform: process.platform,
    tempDirs: [tmpdir(), app.getPath('temp'), env.TEMP || '', env.TMP || ''],
    programDirs: [env.ProgramFiles || '', env['ProgramFiles(x86)'] || '', env.ProgramW6432 || ''],
    fetch: (url, init) => net.fetch(url, init),
    autoCheck: () => config.get('updateCheck') !== false,
    getSkip: () => config.get('updateSkip') ?? null,
    getChannel: () => (config.get('devMode') && config.get('updateChannel') === 'nightly' ? 'nightly' : 'official'),
    setSkip: (v) => {
      config.set({ updateSkip: v })
      send('config:changed', config.all())
    },
    meta: { get: (k) => db.meta(k), set: (k, v) => db.setMeta(k, v) },
    // A live match: started loading, not ended, and the game is still writing its log
    inMatch: () => {
      const cur = parser.snapshot().current
      return !!cur && !cur.endTime && !watcher.isStale()
    },
    scoutBusy,
    push: (st) => send('update:state', st),
    openExternal: (url) => void shell.openExternal(url),
    spawnHelper: (script, cwd, extra) =>
      new Promise<void>((ok, bad) => {
        // A hidden PowerShell starts the helper as its own hidden process (Start-Process -WindowStyle Hidden)
        // and exits; the helper keeps running after BA Scout closes. Fully detached PowerShell quits at once.
        const ps = join(env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
        const q = (x: string): string => x.replace(/'/g, "''")
        const file = join(cwd, script)
        const inner =
          `Start-Process -FilePath '${q(ps)}' -WindowStyle Hidden -WorkingDirectory '${q(cwd)}' ` +
          `-ArgumentList '-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-WindowStyle','Hidden','-File','"${q(file)}"'`
        // Encoded (UTF-16LE base64): no quoting trouble with spaces, & or ' in the folder path
        const encoded = Buffer.from(inner, 'utf16le').toString('base64')
        const child = spawn(ps, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden', '-EncodedCommand', encoded], {
          cwd,
          env: { ...env, ...extra },
          windowsHide: true,
          stdio: 'ignore'
        })
        child.once('error', bad)
        child.once('exit', (code) => (code === 0 ? ok() : bad(new Error('helper launcher exited with code ' + code))))
      }),
    quit: () => app.quit(),
    log: (level, msg, data) => log(level, 'update', msg, data),
    boot: updateBoot
  })
  updater.start()

  watcher.start()
  // Global cheater list: first check a few seconds after start, then every 15 minutes
  setTimeout(() => global.start(), 4000)
  hotkeys.apply()
  setTimeout(() => void client.probe().then(() => client.checkSecond()).then(() => send('app:status', null)), 3000)
  setTimeout(() => void refreshMe(false), 8000)
  if (config.get('matchSyncEnabled')) {
    setTimeout(() => void sync.run().catch(() => undefined), 20000)
    sync.start()
  }

  const autoLaunch = new AutoLaunch({
    icon: APP_ICON,
    lang: () => (config.get('language') === 'ja' ? 'ja' : 'en'),
    onGameStart,
    showMain,
    quit: () => app.quit()
  })
  autoLaunch.apply(config.get('launchWithGame') === true)

  // Linked accounts: make sure the server has them, and learn whether this PC is verified
  setTimeout(() => {
    if (accounts.mine().length >= 2) syncAccounts()
    void global.mine().then((r) => {
      if (!('error' in r)) verified = r.trusted
    })
  }, 6000)

  return {
    config,
    db,
    parser,
    watcher,
    client,
    players,
    query,
    tracker,
    marks,
    global,
    sync,
    loadUnits,
    overlay,
    replayBar,
    focus,
    hotkeys,
    send,
    session,
    status,
    queryRoster,
    detectColors,
    showMain,
    restartWatcher: () => watcher.restart(),
    autoLaunch,
    setEnemyNation,
    accounts,
    favs,
    accountsState,
    accountsChanged: () => send('app:status', null),
    scoutBusy,
    updater,
    decks
  }
}

app.on('second-instance', () => showMain())

process.on('uncaughtException', (e) => log('ERROR', 'app', 'uncaught exception', String((e as Error)?.stack || e)))
process.on('unhandledRejection', (e) => log('ERROR', 'app', 'unhandled rejection', String((e as Error)?.stack || e)))

void app.whenReady().then(() => {
  services = startServices()
  registerIpc(services)
  startHidden = process.argv.includes(BACKGROUND_ARG) && services.config.get('launchWithGame') === true
  createWindow()
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

// The overlay is a window too; quit when the main window closes
app.on('window-all-closed', () => app.quit())

app.on('before-quit', () => {
  quitting = true
  services?.autoLaunch.dispose()
  services?.hotkeys.dispose()
  services?.focus.stop()
  services?.replayBar.stop()
  services?.overlay.destroy()
  services?.sync.stop()
  services?.updater.stop()
  services?.watcher.stop()
  services?.db.close()
})

