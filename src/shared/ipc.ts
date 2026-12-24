// Main process <-> UI contract
import type { DragonScore } from './dragon'
import type { LogSnapshot } from './log'
import type { OpeningStyles } from './units/opening'

export type LoadState = 'idle' | 'loading' | 'done' | 'error'

/** "Played with before": your history with this player, from the local database */
export interface Met {
  pid: string
  name: string
  /** Games you were both in */
  matches: number
  together: number
  against: number
  withWin: number
  withLose: number
  /** Your W/L when they were on the other team */
  vsWin: number
  vsLose: number
  firstSeen: number | null
  lastSeen: number | null
  /** Names they've used */
  names: string[]
}

export interface RecentMatch {
  matchId: string | number
  win: boolean
  eloAfter: number | null
  eloDelta: number | null
  kd: number | null
  destruction: number
  losses: number
  objectives: number
  endTime: number
}

/** One player in a game breakdown */
export interface GamePlayer {
  id: string
  name: string
  team: 0 | 1
  side: string | null
  specs: string[]
  /** Specialization ids, same order as specs (for the icons) */
  specIds: number[]
  /** One of your own accounts */
  mine?: boolean
  eloBefore: number | null
  eloAfter: number | null
  eloDelta: number | null
  /** Points destroyed / lost / spent (deployed minus refunds) */
  destroyed: number
  lost: number
  spent: number
  kd: number | null
  kills: number
  deaths: number
  zones: number
  /** AFK or disconnected: no game score */
  inactive: boolean
  /** 0-10 against the others in this game */
  score: number | null
  /** 1 to 10 by game score across both teams (1 = MVP); null when AFK */
  place: number | null
  units: { id: number; name: string; count: number; group: string }[]
  /** Detailed breakdown: units per type, categories, supply (older saved games may lack it) */
  deep?: import('./stats/breakdown').PlayerDeep
}

/** A finished game, both teams */
export interface GameView {
  fid: string
  map: string
  mapId: number | null
  endTime: number
  minutes: number
  /** Team that gained rating (null: unrated or unknown) */
  winner: 0 | 1 | null
  teams: [GamePlayer[], GamePlayer[]]
}

export interface PlayerInfo {
  stbid: string
  elo: number | null
  matchCount: number
  /** Win rate over the analysed trend window, 0–100 */
  winRate: number
  wins: number
  losses: number
  kd: number | null
  favUnits: { name: string; damage: number; spawns: number }[]
  /** Spending by unit category, % */
  categories: { key: string; pct: number }[]
  mapStats: { mapId: number; name: string; matchCount: number; winRate: number }[]
  /** Newest first */
  recentMatches: RecentMatch[]
}

/** A unit the player deployed with their current deck */
export interface RecentUnit {
  id: number
  name: string
  /** armor / inf / recon / arty / aa / heli / jet, null = transport or logistics */
  role: string | null
  /** Specialization it belongs to (short name); null = core unit (any deck of that faction) */
  spec: string | null
  /** Priority group: bombers first, transports/AA/recon last ("other") */
  group: UnitGroup
  /** T-14, T-15, SEP v3, SEP v2, FEP */
  heavy: boolean
  /** Average deployed per game, over the games in this scope */
  perGame: number
  /** Games (in this scope) it was deployed in */
  games: number
  /** Times deployed (each aircraft sortie counts) */
  deployed: number
  lost: number
  kills: number
  damage: number
}

export type UnitGroup = 'bomber' | 'cas' | 'tank' | 'ifv' | 'heli' | 'jet' | 'arty' | 'inf' | 'other'

/** Something worth knowing about a player's (or a team's) likely play */
export interface Warning {
  kind: string
  /** Short, for the overlay: "Heavy tanks 8/12" */
  short: string
  /** One line with detail, for tooltips and the drop-down */
  text: string
  /** Severity, set by kind (see SEVERITY in units/threats.ts), shown and sorted in this order */
  level: 'high' | 'med' | 'weak' | 'info'
  /** Based on fewer than 5 games with the deck: same colour, shown faded with a dashed edge */
  thin?: boolean
}

/** Numbers the team-level warnings need, per deck */
export interface DeckStats {
  /** Share of games (0–1) where the Harrier II Plus went out in the first 4 minutes */
  harrierOpener: number
}

/** Units from a set of games */
export interface UnitScope {
  /** Every game with the deck */
  games: number
  /** Games of 20+ minutes: the only ones the unit list, per-game numbers and usage warnings count (in a shorter game they may not have had the chance to bring their usual units) */
  fullGames?: number
  /** Short games counted anyway, because there were too few long ones (low data) */
  shortCounted?: number
  units: RecentUnit[]
}

/** One deck (faction + specializations) seen in their recent games, with the units they used in it */
export interface DeckUnits {
  faction: string | null
  /** How they open (first 3 min): how often each opening style shows up */
  opening?: OpeningStyles | null
  /** The games this deck was seen in (newest first), to score their skill with it */
  fids?: string[]
  specs: { id: number; name: string; short: string }[]
  /** Same map as the live match */
  onMap: UnitScope | null
  /** Any map */
  all: UnitScope
  /** Games with this deck inside / older than the window */
  inWindow: number
  older: number
  lastPlayed: number | null
  /** The deck of their latest game: the best guess for what they're using now */
  latest: boolean
  /** Premade combo only (VDV + Guard Tank, Armored + Airborne) */
  defaultDeck?: { likely: boolean; games: number; custom: string[] } | null
  /** Fewer than 5 games with this deck: take the numbers with a pinch of salt */
  lowSample: boolean
  warnings: Warning[]
  stats: DeckStats
}

/** Units from the player's recent games, grouped by deck */
export interface RecentUnits {
  pid: string
  /** Decks on the side they played most recently: the only ones live scouting looks at */
  decks: DeckUnits[]
  /** Their decks on the other side, for the player page's USA / Russia tabs */
  otherDecks?: DeckUnits[]
  /** Side of `decks` ('USA' / 'Russia'), null when not known */
  side?: string | null
  /** The player page's deeper search for other-side games has run */
  otherScanned?: boolean
  /** Map of the match being scouted (null outside a match or when the map isn't known) */
  map: { id: number | null; name: string } | null
  /** Recent games considered (their last 30, or fewer) */
  recentGames: number
  /** Games with full unit data looked at */
  checked: number
  /** Games in their history that were candidates */
  candidates: number
  /** Still pulling games (partial result) */
  loading: boolean
  /** Stopped because the request budget ran out before enough games were found */
  budgetHit: boolean
}

/** One recent game, for the coloured last-10 squares and the game list */
export interface GameDot {
  fid: string
  /** ms */
  at: number | null
  mapId: number | null
  /** Map name, when BATRACE has told us (learned from player analyses) */
  mapName?: string
  /** null = result unknown (unrated game) */
  win: boolean | null
  /** Major / minor victory or defeat, when BATRACE says (null = not known) */
  victory: 'major' | 'minor' | null
  minutes: number
  /** Ended before the K/D cutoff (early surrender): K/D ignored */
  early: boolean
  /** Destruction ÷ losses (points) */
  kd: number | null
  eloDelta: number | null
  /** Performance vs. what's normal at their ELO (z-score from the skill model), null until worked out */
  perf: number | null
  /** -1 (awful loss) … +1 (dominant win): drives the colour */
  score: number | null
}

/** The row's main numbers */
export interface BasicStats {
  level: number | null
  elo: number | null
  eloAvg: number | null
  /** Where eloAvg came from, and how many rated games it covers */
  eloAvgFrom: 'career' | 'history' | null
  eloAvgGames: number
  /** ELO change over their recent rated games (up to 30) */
  eloChange: number | null
  winRate: number | null
  wins: number
  games: number
  winFrom: 'career' | 'history' | null
  /** Destruction ÷ losses over games that lasted at least the cutoff */
  kd: number | null
  kdGames: number
  /** BATRACE's own career K/D, if it has one (includes short games) */
  kdCareer: number | null
  /** Their last 30 games (fewer if that's all there is); `rated` = how many of them were rated */
  recent: { games: number; rated: number; winRate: number | null; kd: number | null; kdGames: number; eloChange: number | null }
  /** Win rate by map over their history (rated games) */
  maps: { mapId: number; name: string; games: number; winRate: number }[]
  /** Games in the history we looked at */
  historyGames: number
}

export interface Nation {
  /** Side of their latest game with full data */
  current: 'US' | 'RU' | null
  /** Share of their recent full games played as US (0–1) */
  usShare: number | null
  games: number
}

/** Everything the UI shows about one player */
export interface PlayerCard {
  id: string
  name: string
  /** Team from the game log (Alpha / Bravo / Spectators); search results have none */
  team?: string | null
  isMe?: boolean
  /** Position in the game's player list (decides Ally 1 / Enemy 1 … colours) */
  slot?: number
  /** Profile from /api/analysis/player */
  info: PlayerInfo | null
  /** Skill score (0–10, relative to their ELO bracket) from the last 20 rated games */
  skill: DragonScore | null
  infoState: LoadState
  skillState: LoadState
  /** Row numbers: first from their last 20 games, then career numbers + level */
  basic?: BasicStats | null
  basicState?: LoadState
  /** Career numbers (player info) are in; until then the row's numbers come from recent games */
  careerState?: LoadState
  /** Recent games (up to 30), newest last; the row shows the last 10 */
  dots?: GameDot[]
  nation?: Nation | null
  nationState?: LoadState
  error?: string | null
  met?: Met | null
  /** Recent units for their current specialization (filled after scouting, or when expanded) */
  units?: RecentUnits | null
  unitsState?: LoadState
  /** BATRACE leaderboard rank, from their profile */
  rank?: number | null
  /** No recent games on BATRACE (empty match list and no analysis): only the profile's ELO, rank, level and rated games are known */
  inactive?: boolean
  /** Inactive player whose numbers come from old games found by ID in their profile: how many, and when the newest ended (ms) */
  oldGames?: { count: number; at: number | null } | null
  /** From search: old profile ELO (fallback only) and account level */
  staleElo?: number | null
  level?: number | null
  updatedAt?: number
  /** Your own cheater / suspicious mark on this account (local, follows renames) */
  mark?: PlayerMark | null
  /** On the shared global list: Cheater (approved) or Suspected (open cheating report) */
  globalMark?: GlobalStatus | null
}

/** The global list, shared by every BA Scout */
export interface GlobalStatus {
  pid: string
  name: string
  status: 'cheater' | 'suspected'
  /** Admin's public note (cheaters) */
  note: string
  /** Listed since / first open report */
  since: number
  /** Suspected: how many people reported it */
  reports?: number
  /** In-game names of the reporters (when BA Scout knew who was signed in) */
  reportedBy?: string[]
  /** Cheater: the admin who approved it (or added it by hand) */
  approvedBy?: string | null
  /** Cheater added by hand, without a report */
  manual?: boolean
  /** Suspected: shown automatically because a verified reporter reported it */
  auto?: boolean
}

/** One of your accounts on this PC */
export interface MyAccount {
  id: string
  name: string
  elo: number | null
  role: 'main' | 'smurf' | null
  /** Someone else's account on a shared PC: not linked, not shown as you */
  notMine: boolean
  /** The account the game log shows right now */
  current: boolean
  seenAt: number
}

export interface AccountsState {
  accounts: MyAccount[]
  /** Picked in the sidebar switcher (null: follow the game log) */
  active: string | null
  /** Other BA Scout users can see these accounts are linked */
  public: boolean
  /** A new account showed up: ask which is the main */
  ask: boolean
  /** This PC's reports count as a verified reporter's (null: not known yet) */
  verified: boolean | null
}

/** A pinned player, with their last loaded card (null until loaded) */
export interface FavPlayer {
  id: string
  name: string
  addedAt: number
  card: PlayerCard | null
  /** When the card was loaded */
  checkedAt: number | null
}

/** Accounts a player chose to show as linked (one person) */
export interface LinkedAccount {
  pid: string
  name: string
  role: 'main' | 'smurf' | null
}

export interface GlobalState {
  /** A server is set (built in or dev override) */
  enabled: boolean
  server: string
  cheaters: number
  suspected: number
  /** Last successful check */
  checkedAt: number | null
  error: string | null
  contact: string
}

/** You as a cheater-list admin (from your saved personal key) */
export interface AdminState {
  name: string
  /** mod: reviews reports only; admin / owner: can edit the cheater list */
  role: 'owner' | 'admin' | 'mod'
  /** Set when the saved key stopped working */
  error?: string
}

export interface GlobalReportInput {
  type: 'mark' | 'unmark'
  pid: string
  name: string
  /** Short description of what happened */
  reason: string
  /** Replay / match id (required for cheating reports) */
  replay?: string
  /** When in the match, e.g. 12:40 (required for cheating reports) */
  when?: string
  evidence?: string
  /** No link: evidence goes to the admin by Discord DM */
  discord?: boolean
  fid?: string | null
}

export interface MyReports {
  reports: MyReport[]
  /** You're a verified reporter: your cheating reports show the player as Suspected right away */
  trusted: boolean
  blocked: boolean
}

export interface MyReport {
  id: number
  type: 'mark' | 'unmark'
  pid: string
  name: string
  status: 'pending' | 'approved' | 'rejected'
  /** Admin's note on the decision */
  note: string
  at: number
  decidedAt: number | null
}

export type MarkKind = 'cheater' | 'suspicious'

/** A mark you put on an account */
export interface PlayerMark {
  pid: string
  /** Name when marked (and the latest seen) */
  name: string
  kind: MarkKind
  note: string
  at: number
  updatedAt: number
  /** Where an imported mark came from (file name); empty for your own */
  source?: string
}

/** The nations in this match: each team plays one (both can be the same: mirror matches happen) */
export interface MatchNations {
  /** Your team's nation: your deck's (the game log names your deck) */
  ally: 'US' | 'RU' | null
  /** How your team's nation is known */
  allyFrom: 'deck name' | 'learned' | 'latest game' | null
  /** Your deck's name, from the game log */
  deck: string | null
  /** The enemy team's nation: your pick (click on the overlay), else a guess */
  enemy: 'US' | 'RU' | null
  /** You picked it */
  enemySet: boolean
  /** The guess: how many enemies played this nation most in their recent games, out of how many known */
  votes: { nation: 'US' | 'RU'; agree: number; of: number } | null
}

export interface QueryState {
  fid: string | null
  map: string
  /** 1 = basic stats, 2 = recent form + skill, 3 = nation, 4 = current decks (units), null = idle */
  pass: 1 | 2 | 3 | 4 | null
  /** Whose players the current pass is reading (enemy first); null when the teams aren't known */
  side?: 'enemy' | 'ally' | null
  /** Position in the whole scouting run, for the progress label */
  step?: number
  steps?: number
  done: number
  total: number
  cards: PlayerCard[]
  startedAt: number | null
  /** Set when the match ended: the cards stay up until the next match starts */
  endedAt?: number | null
  /** Each team's nation in this match (unit reads use only games of that nation) */
  nations?: MatchNations | null
}

export interface WatcherState {
  file: string | null
  listening: boolean
  mtime: number | null
  stale: boolean
}

export interface SessionState {
  snapshot: LogSnapshot
  watcher: WatcherState
}

export interface OverlayState {
  enabled: boolean
  visible: boolean
  /** Interactive = clickable/draggable; otherwise mouse clicks pass through to the game */
  interactive: boolean
  /** Showing sample players so you can position it outside a match */
  preview: boolean
  /** New on every simulate / preview press: the simulated lobby is generated from it */
  previewSeed?: number
}

/** Dev-only rate limit test (Settings): sends requests faster and faster until BATRACE answers 429 */
export interface LimitTest {
  /** Requests answered before the first 429 (or all of them, if none came) */
  sent: number
  /** First request to the 429 (or to the last answer) */
  ms: number
  /** Got a 429 within the test's limits */
  hit: boolean
  /** The pace when the 429 came (or the fastest tried), requests per minute */
  atPace: number
  /** Requests answered in the minute before the 429: BATRACE's cap per minute (a lower bound if !hit) */
  perMinute: number
  /** Retry-After from the 429, seconds */
  retryAfter: number | null
  /** Budget BA Scout now paces itself to, requests per minute */
  budget: number
  /** Request spacing that stays under the measured cap, ms */
  safeSpacingMs: number
  /** Stopped early (403, CAPTCHA, no connection) */
  error?: string
  /** Each channel's result (the fields above are channel Alpha's) */
  channels?: LimitTestChannel[]
  /** Both channels hit the limit together: BATRACE counts them as one (null: only one channel tested) */
  shared?: boolean | null
  /** Full games (/api/match): their own, stricter limit, shared by both channels (null: skipped) */
  games?: { sent: number; hit: boolean; atPace: number; perMinute: number; retryAfter: number | null; budget: number; error?: string } | null
}

export interface LimitTestChannel {
  channel: 1 | 2
  clientId: string
  sent: number
  hit: boolean
  atPace: number
  perMinute: number
  retryAfter: number | null
  budget: number
  error?: string
}

/** Updater (see swarm contract): red = major, yellow = minor */
export type UpdateLevel = 'major' | 'minor'
export interface UpdateNote {
  version: string
  level: UpdateLevel
  date: number | null
  text: string[]
  ja?: string[]
}
export interface UpdateError {
  code: 'offline' | 'server' | 'badFile' | 'disk' | 'blocked' | 'locked' | 'noHash' | 'other'
  during: 'check' | 'download' | 'install'
  needMb?: number
  detail?: string
}
export interface UpdateState {
  phase: 'idle' | 'checking' | 'none' | 'available' | 'downloading' | 'verifying' | 'ready' | 'restarting' | 'error'
  current: string
  latest: string | null
  /** lastMajor rule already applied */
  level: UpdateLevel | null
  /** Every version newer than the installed one, newest first */
  notes: UpdateNote[]
  size: number | null
  progress: { got: number; total: number } | null
  canInstall: boolean
  /** Why it can't install here: show "Download manually" */
  why: 'readonly' | 'temp' | 'dev' | 'space' | 'minVersion' | null
  error: UpdateError | null
  checkedAt: number | null
  inMatch: boolean
  /** Download waiting for the match to end */
  queued: boolean
  /** Where updates come from */
  channel: 'official' | 'nightly'
  /** What's new in the version you're running (null: not listed in the release info) */
  currentNotes: UpdateNote | null
  /** Shown once after a restart */
  last: { kind: 'updated' | 'rolledBack'; from: string; to: string; reason?: string; notes?: UpdateNote[] } | null
}

export interface AppStatus {
  version: string
  logDir: string
  logFound: boolean
  watching: boolean
  /** Log hasn't changed for 2 min → the game probably isn't running */
  stale: boolean
  localName: string | null
  /** You on BATRACE (from the game log): opens your profile from the sidebar */
  me?: { id: string; name: string; elo: number | null; role?: 'main' | 'smurf' | null; accounts?: number } | null
  /** Updater state (also pushed as update:state) */
  update?: UpdateState
  api: {
    ok: boolean | null
    at: number | null
    message: string | null
    requests: number
    /** Requests per minute BATRACE allows, as learned from its 429s */
    perMin?: number
    /** A rate limit has been seen, so perMin is learned rather than the starting guess */
    paced?: boolean
    /** Channels in use right now (2 = second channel on) */
    channels?: number
    /** Full games' learned budget, shared by both channels */
    gamesPerMin?: number
    /** Each channel's status: channel Alpha, then channel Beta */
    ch?: {
      n: 1 | 2
      clientId: string
      state: 'idle' | 'ok' | 'paused' | 'bad' | 'off'
      message: string | null
      requests: number
      perMin: number
    }[]
  }
  /** Running from source (Quickstart.bat / dev launch), not the portable build */
  dev?: boolean
  overlay: OverlayState
  /** Hotkeys that failed to register (taken by another app) */
  hotkeyErrors: string[]
  gameColors: GameColors
  /** This PC's id on the cheater server: first 8 characters only */
  pcId: string | null
}

/** In-game label colours, one per slot (Settings → Label colors in Broken Arrow) */
export interface PlayerColors {
  player: string
  transferred: string
  /** Ally 1–4 */
  allies: string[]
  /** Enemy 1–5 */
  enemies: string[]
}

/** What BA Scout found when looking for the game's own colour settings */
export interface GameColors {
  found: boolean
  /** Where they came from (registry key or file), when found */
  source: string | null
  colors: PlayerColors | null
  /** Places that mention colours, for the diagnostics report */
  candidates: string[]
}

export type OverlayCorner = 'top-left' | 'top-center' | 'top-right' | 'bottom-left' | 'bottom-right'

export interface Hotkeys {
  /** Show / hide the overlay */
  overlayToggle: string
  /** Switch the overlay's breakdown between the enemy and your team */
  breakdownPage: string
  /** Make the overlay clickable (to drag it or open a player) */
  overlayInteract: string
  /** Bring the main window to the front */
  showWindow: string
  /** Re-scout the current match, bypassing the cache */
  refresh: string
}

export interface Settings {
  /** Check GitHub for app updates (on by default) */
  updateCheck: boolean
  /** A version not to offer again (it was rolled back) */
  updateSkip: string | null
  /** Where updates come from: official releases, or nightly test builds too (dev mode) */
  updateChannel: 'official' | 'nightly'
  gameDir: string
  logDir: string
  pollMs: number
  /** Minimum gap between BATRACE requests */
  apiDelayMs: number
  /** Second BATRACE channel (second access code): two lookups at once, twice as fast */
  secondChannel: boolean
  /** Scout the roster automatically when a match starts */
  autoQuery: boolean
  /** Also pull each player's last 3 full matches for a more accurate skill score */
  sampleFullMatches: boolean
  /** Sync your own recent matches hourly (fills "played with before") */
  matchSyncEnabled: boolean
  /** Hidden developer options (tap the version at the bottom of Settings 7 times) */
  devMode: boolean
  /** Recent units: games from this many days back count as recent (14 / 21 / 30) */
  unitsWindowDays: number
  /** After scouting, pull the enemy team's same-map games so their units are ready */
  unitsPrefetchEnemies: boolean
  /** Games shorter than this (minutes) are left out of K/D: early surrenders */
  kdMinMinutes: number

  overlayEnabled: boolean
  /** Pop the overlay up when a roster appears */
  overlayAutoShow: boolean
  /** Windows notification when someone you marked is in your lobby or match */
  markAlerts: boolean
  /** Dev override for the global list server ('' = the built-in one) */
  globalServer: string
  /** Random id of this install, sent with global-list reports so you can see their status */
  installId: string
  /** Auto-shown overlay hides this many seconds after the match starts loading (0 = stay until you hide it) */
  overlayAutoHideSec: number
  overlayCorner: OverlayCorner
  /** Custom position after dragging (null = use the corner) */
  overlayPos: { x: number; y: number } | null
  overlayScale: number
  /** Background opacity of the overlay panels (text stays fully opaque) */
  overlayOpacity: number
  /** Which display (Electron display id, '' = primary) */
  overlayDisplayId: string
  /** Which columns the overlay shows */
  overlayColumns: { skill: boolean; elo: boolean; kd: boolean; winRate: boolean; form: boolean; met: boolean; nation: boolean }

  hotkeys: Hotkeys
  /** Show the enemy / ally breakdown under the overlay */
  overlayBreakdown: boolean
  /** Colour names by slot like the game does */
  playerColors: PlayerColors
  /** Use the colours from the game's settings when they can be found */
  colorsFromGame: boolean
  windowBounds: { width: number; height: number }
  /** Interface language */
  language: 'en' | 'ja'
  /** First-launch setup (language, player colours, startup) finished or skipped */
  setupDone: boolean
  /** Start hidden with Windows, wait in the tray, open when Broken Arrow starts */
  launchWithGame: boolean
  /** Winter look in December and early January */
  winterTheme?: boolean
  /** Replay overlay (bar, kill feed, side panels) shown when a replay starts; the overlay hotkey shows / hides it any time */
  replayOverlay?: boolean
  /** Bumped when a release changes defaults that existing users should get too */
  settingsVersion: number
}

export interface DisplayChoice {
  id: string
  label: string
  primary: boolean
}

/** invoke channels: [argument, return value] */
export interface IpcMap {
  'config:get': [void, Settings]
  'config:set': [Partial<Settings>, Settings]
  'config:selectDir': [void, Settings | { error: string } | null]
  'config:detectDir': [void, Settings | { error: string }]
  'config:openLogDir': [void, void]
  'config:displays': [void, DisplayChoice[]]
  'app:status': [void, AppStatus]
  'api:probe': [void, boolean]
  /** Dev only: measure BATRACE's per-minute limit (speeds up until the first 429) */
  'dev:limitTest': [void, LimitTest | { error: string }]
  /** Set the enemy team's nation (overlay flag click); null goes back to the guess */
  'query:setEnemyNation': [{ nation: 'US' | 'RU' | null }, void]
  'session:get': [void, SessionState]
  'players:search': [string, PlayerCard[]]
  'player:card': [{ stbid: string; name?: string; refresh?: boolean }, PlayerCard]
  'player:met': [string, Met | null]
  /** fetch = pull full matches from BATRACE as needed (otherwise only what's on disk) */
  'player:units': [{ id: string; fetch?: boolean; allNations?: boolean }, RecentUnits | { error: string }]
  'match:query': [{ refresh?: boolean } | void, void]
  'match:state': [void, QueryState]
  /** A finished game's breakdown (1 request if it isn't saved yet) */
  'game:get': [{ fid: string }, GameView | { error: string }]
  /** A player's ELO now: saved card first, else page 1 of their history (1 request at the normal pace) */
  'game:eloNow': [string, number | null]
  /** Replays the game downloaded (its Replays folder), newest first */
  'replays:list': [void, import('./replay/model').ReplayFile[]]
  /** One downloaded replay, read from its summary */
  'replay:get': [string, import('./replay/model').ReplayView | { error: string }]
  /** Unit movement, shots and zone owners of one downloaded replay, for the replay map */
  'replay:scene': [string, import('./replay/scene').ReplayScene | { error: string }]
  /** A file of the replay map data shipped with the app (maps/<slug>/<file>), or null */
  'replay:mapFile': [string, Uint8Array | null]
  'replays:openFolder': [void, void]
  /** Scoreboard over the game while you watch this replay (fid), or off (null); answers the fid now shown */
  'replayBar:set': [string | null, string | null]
  'replayBar:get': [void, string | null]
  /** Which of these games one of your accounts played in (from games you scouted and saved full games; no requests) */
  'games:withMe': [string[], string[]]
  'overlay:toggle': [boolean | void, OverlayState]
  'overlay:interactive': [boolean | void, OverlayState]
  'overlay:openPlayer': [{ id: string; name?: string }, void]
  'overlay:resize': [{ width: number; height: number }, void]
  'overlay:state': [void, OverlayState]
  /** Mouse over the close button: take clicks there even in click-through mode */
  'overlay:hover': [boolean, void]
  'overlay:resetPosition': [void, Settings]
  'overlay:preview': [void, OverlayState]
  /** Show a simulated 5v5 lobby on the overlay, click-through like a real match */
  'overlay:simulate': [void, OverlayState]
  /** While dragging the overlay's edge: apply this size now (saved with config:set on release) */
  'overlay:scaleLive': [number, void]
  'hotkeys:suspend': [boolean, void]
  /** Write the diagnostics zip to the Desktop; returns its path */
  'diag:save': [void, { file: string } | { error: string }]
  'diag:openLogs': [void, void]
  /** Look for the game's colour settings again */
  'colors:detect': [void, GameColors]
  /** UI errors go into the same log */
  'log:renderer': [{ level: 'error' | 'warn' | 'info'; msg: string }, void]
  'window:show': [void, void]
  'marks:list': [void, PlayerMark[]]
  /** kind null = remove the mark */
  'marks:set': [{ pid: string; name: string; kind: MarkKind | null; note?: string }, PlayerMark | null]
  /** Save your marks to a JSON file to share */
  'marks:export': [void, { file: string; count: number } | { error: string } | null]
  /** Add marks from a shared JSON file; your own marks are never overwritten */
  'marks:import': [void, { added: number; skipped: number; file: string } | { error: string } | null]
  'global:state': [void, GlobalState]
  'global:list': [void, GlobalStatus[]]
  'global:refresh': [number | void, GlobalState]
  /** trusted: sent by a verified reporter, so the player shows as Suspected right away */
  'global:report': [GlobalReportInput, { id: number; duplicate?: boolean; trusted?: boolean } | { error: string }]
  'global:mine': [void, MyReports | { error: string }]
  /** Accounts a player chose to show as linked (null: none) */
  'global:linked': [string, LinkedAccount[] | null]
  /** Your admin status (null = no personal key saved) */
  'global:admin': [void, AdminState | null]
  'global:adminKey': [string, AdminState | { error: string }]
  'global:adminClear': [void, void]
  /** Admins: list a player as a cheater (or edit the note), or remove them, without a report */
  'global:adminMark': [{ pid: string; name: string; note: string; remove?: boolean }, { ok: true } | { error: string }]
  /** Open the cheater-list admin panel: in an app window, or the browser */
  'admin:open': [{ external?: boolean }, { error: string } | null]
  'update:check': [void, UpdateState]
  /** force: "Try again" for a version that was rolled back */
  'update:download': [{ force?: boolean } | void, UpdateState]
  'update:cancel': [void, UpdateState]
  'update:restart': [void, { error: string } | null]
  'update:dismiss': [void, void]
  'update:openReleases': [void, void]
  /** Re-score a player's skill from the full games now stored (no new requests); null if not loaded */
  'player:rescore': [string, PlayerCard | null]
  'favs:list': [void, FavPlayer[]]
  /** Pin or unpin; returns the new list */
  'favs:toggle': [{ id: string; name: string }, FavPlayer[]]
  /** Reload the favourites' cards that are older than 30 min (one at a time, within the request pace) */
  'favs:refresh': [{ force?: boolean } | void, void]
  'accounts:get': [void, AccountsState]
  'accounts:save': [{ main: string | null; notMine: string[]; public: boolean }, AccountsState]
  'accounts:later': [void, AccountsState]
  /** Sidebar switcher: which account the profile button shows (null: follow the game log) */
  'accounts:setActive': [{ id: string | null }, AccountsState]
  /** Your decks per Steam account on this PC */
  'decks:get': [void, DecksState]
  /** Copy a deck to another account (now if it's signed in, else when it signs in) */
  'decks:transfer': [{ from: string; file: string; to: string }, DecksState]
  /** Remove a deck of the signed-in account (moved to BA Scout's removed-decks folder, not deleted) */
  'decks:remove': [{ acc: string; file: string }, DecksState]
}

export interface DeckEntry {
  file: string
  name: string
  /** Last changed (ms) */
  changed: number
  nation: 'US' | 'RU' | null
  /** Spec ids (battlegroups 1 and 2) */
  specs: number[]
  /** The deck file could be read (nation, specs, units) */
  fromFile: boolean
  /** The deck's units by category, from the file */
  cats: { cat: string; units: { id: number; count: number; opts: number[]; tran: number | null; tranCount: number | null; tranOpts: number[] }[] }[]
}
export interface DeckAccount {
  /** Steam account id (32-bit) */
  id: string
  /** Steam name */
  persona: string | null
  /** Signed in to Steam now (its decks are in the game's folder) */
  active: boolean
  decks: DeckEntry[]
  /** Decks copied here, waiting for this account to sign in */
  waiting: string[]
}
export interface DecksState {
  accounts: DeckAccount[]
}

/** push events: main → UI */
export interface EventMap {
  /** Replay scoreboard window: the replay to show */
  'replayBar:view': import('./replay/model').ReplayView
  /** Replay scoreboard window: where the replay is (read from the screen) */
  'replayBar:clock': { t: number; exact: boolean; speed: number }
  /** Replay left panel to show (0 = hidden; 2 Overview, 3 Units, 4 Lost, 5 Kills) */
  'replayBar:panel': number
  'session:state': SessionState
  'query:state': QueryState
  'query:card': PlayerCard
  'app:status': null
  'overlay:state': OverlayState
  /** Breakdown hotkey pressed: flip between enemy and ally pages */
  'overlay:breakdownPage': null
  'config:changed': Settings
  /** Open a player's page in the main window (clicked in the overlay) */
  'nav:player': { id: string; name?: string }
  toast: { kind: 'info' | 'warn' | 'error'; text: string }
  /** Recent units for a player, sent as games come in */
  'units:update': RecentUnits
  'marks:changed': PlayerMark[]
  'global:changed': { state: GlobalState; list: GlobalStatus[] }
  'update:state': UpdateState
  'favs:changed': FavPlayer[]
  /** A second account was seen: ask which is the main */
  'accounts:prompt': AccountsState
  /** Decks changed (scan progress, a transfer delivered) */
  'decks:changed': null
}
