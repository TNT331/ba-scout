// What to watch out for
import type { DeckStats, DeckUnits, UnitGroup, Warning } from '../ipc'
import raw from '../game/combat.json'
import { MODEL } from '../dragon/model'
import optionNames from '../game/optionNames.json'
import { num } from '../types/batrace'
import type { MatchRead } from './recent'

const DB = raw as unknown as { units: Record<string, (string | number)[]> }
const U_NAME = 0
const U_CAT = 7
const U_ROLE = 8

// unit groups

/** Display order: what hurts most first */
export const GROUP_ORDER: UnitGroup[] = ['bomber', 'cas', 'tank', 'ifv', 'heli', 'jet', 'arty', 'inf', 'other']

export const GROUP_LABEL: Record<UnitGroup, string> = {
  bomber: 'Bombers and missiles',
  cas: 'CAS planes',
  tank: 'Tanks',
  ifv: 'IFVs and fighting vehicles',
  heli: 'Attack helicopters',
  jet: 'Fighters',
  arty: 'Artillery and support',
  inf: 'Infantry',
  other: 'Other: transports, AA, recon'
}

/** Base point cost from the game data (0 when unknown) */
/** Fixed-wing aircraft (game category 6); helicopters are not planes */
export function isPlane(id: number): boolean {
  return Number(DB.units?.[id]?.[U_CAT]) === 6
}

export function unitCost(id: number): number {
  return Number(DB.units?.[id]?.[1]) || 0
}

/** AA units: AA vehicles (support 15/16) and MANPADS teams (infantry 34) */
export function isAA(id: number): boolean {
  const cat = Number(DB.units?.[id]?.[U_CAT])
  const role = Number(DB.units?.[id]?.[U_ROLE])
  return (cat === 3 && (role === 15 || role === 16)) || (cat === 1 && role === 34)
}

/** Long-range SAMs: only for planes (agreed with the player), so they don't stop a player being a heli target */
export const LONG_RANGE_SAM = new Set([231, 156, 466, 225, 227, 163, 448, 251, 508, 545, 389])
/** Transports that become anti-heli AA with a MANPADS loadout: unit → those loadout options */
const MANPADS_LOADOUT: Record<number, number[]> = {
  200: [449], // MT-LB with Igla-N
  142: [1433], // BTR-MDM with Igla-S
  628: [3072], // Uran-9 with Igla-S (its default)
  433: [2076] // Baltic G-Wagen with RBS 70
}
const ANTI_HELI_EXTRA = new Set([206]) // BTR-ZD Skrezhet: ZU-23 AA carrier

const MANPADS = /Stinger|Igla|Verba|Strela|Piorun|Mistral|RBS.?70|Starstreak|Grom/i
const manpadsCache = new Map<number, boolean>()
/** Does this squad carry a MANPADS? */
function squadHasManpads(id: number): boolean {
  let v = manpadsCache.get(id)
  if (v === undefined) {
    v = (GD.squad?.[String(id)] || []).some((m) => [m[0], m[1]].some((w) => w && MANPADS.test(String(GD.weapons?.[String(w)]?.[0] ?? ''))))
    manpadsCache.set(id, v)
  }
  return v
}
/** A unit's default loadout options (what it spawns with when the log lists none) */
const defaultOptsOf = (id: number): number[] =>
  (GD.unitOptions?.[String(id)] || []).flatMap(([, l]) => l.filter((o) => o[1]).map((o) => o[0]))

/** Anti-heli AA for the "no early AA: heli target" flag (agreed with the player): MANPADS teams and SHORAD platforms, not long-range SAMs */
export function isAntiHeliAA(id: number, opts: number[] = []): boolean {
  if (ANTI_HELI_EXTRA.has(id)) return true
  // Infantry: any squad carrying a MANPADS (Spetsnaz GRU Mix with Verba, BARS with Igla...), also when a squad loadout swaps in such a variant (Pararescue → STT with Stinger)
  if (squadHasManpads(id)) return true
  const chosen = opts.length ? opts : defaultOptsOf(id)
  if (chosen.some((o) => { const v = GD.options?.[String(o)]?.u; return v != null && squadHasManpads(v) })) return true
  const want = MANPADS_LOADOUT[id]
  if (want) return chosen.some((o) => want.includes(o))
  return isAA(id) && !LONG_RANGE_SAM.has(id)
}

/** Category / role codes from the game data (combat.json) → group */
export function unitGroup(id: number): UnitGroup {
  if (HEAVY_TANKS.has(id)) return 'tank' // T-15 is filed as an IFV in the game data
  if (id === 457) return 'arty' // M1150 Assault Breacher: a support vehicle (mine clearing), not a gun tank
  if (id === 24) return 'tank' // Stryker MGS: plays as a light tank
  if (AT_VEHICLES.has(id)) return 'other' // stand-off AT vehicles: they don't hold a frontline
  if (id === HARRIER_PLUS) return 'jet' // used as a cheap early fighter, not CAS
  const u = DB.units?.[id]
  if (!u) return 'other'
  const cat = Number(u[U_CAT])
  const role = Number(u[U_ROLE])
  if (cat === 6) return role === 162 || role === 161 ? 'bomber' : role === 160 ? 'cas' : role === 164 ? 'jet' : 'other' // 163 = transport planes
  if (cat === 3) return role === 132 ? 'bomber' : role >= 130 ? 'arty' : 'other' // 132 = Iskander / Tochka; 14 trucks, 15/16 AA
  if (cat === 2) return role === 11 ? 'tank' : role === 10 ? 'ifv' : role === 133 ? 'arty' : 'other' // 12 APCs, 13 ATGM carriers
  if (cat === 5) return role === 73 || role === 70 ? 'heli' : 'other' // 71/72 transport helicopters
  if (cat === 1) return role === 34 ? 'other' : 'inf' // 34 = MANPADS
  // Recon infantry (scouts, snipers, Spetsnaz, Force Recon...) counts as infantry; recon vehicles and drones stay hidden with the rest of recon
  if (cat === 0) {
    if (RECON_TANKS.has(id)) return 'tank'
    if (RECON_FIGHTING.has(id)) return 'ifv'
    return RECON_INF_ROLES.has(role) ? 'inf' : 'other'
  }
  return 'other' // 4 logistics
}

/** AT / stand-off vehicles: in "Other" and not counted in openings, since they don't make a frontline */
export const AT_VEHICLES = new Set([6, 25, 30, 151, 187, 197, 201, 213, 252, 450, 542])
/** Ballistic missile launchers (in the bombers-and-missiles group): count as support in openings */
export const MISSILE_LAUNCHERS = new Set([226, 373]) // 9K720 Iskander, Tochka-U

/** Recon-category tanks that fight like tanks: M1A2 SEP v2 TUA, T-90M Razvedchik (Nakidka) */
const RECON_TANKS = new Set([2, 237])
/** Recon-category fighting vehicles shown with IFVs: BRM-3K, BRM-1K, BTR-90, M3A3 CFV, M3A2 CFV, Stryker RV, M-ATV, Scimitar, Spartan */
const RECON_FIGHTING = new Set([209, 215, 383, 37, 387, 21, 467, 543, 499])

/** Recon category roles that are infantry: 32 scouts / recon teams, 33 snipers, 36 special forces */
const RECON_INF_ROLES = new Set([32, 33, 36])

/** The heavy / expensive tanks people worry about */
export const HEAVY_TANKS = new Set([13, 255, 191, 243, 54]) // T-14 Armata, T-15 Barbaris, M1A2 SEP v3, M1A2 SEP v2, M1A1 FEP

const MIG31 = new Set([315, 318, 702])
/** Loadout options carrying KAB-1500 guided bombs (data.json options) */
const KAB1500 = new Set([1167, 1169, 1376, 1381, 1397, 1400, 1418, 1423])
const RESERVISTS = new Set([118, 604, 629]) // Reservisty (Defense Forces)
const HARRIER_PLUS = 288 // AV-8B Harrier II Plus: cheap early air superiority
/** Heavy CAS: AV-8B Night attack, A-10C, AC-130, Su-25SM, Su-25T */
const HEAVY_CAS = new Set([160, 282, 307, 374, ...Object.keys(DB.units || {}).map(Number).filter((id) => DB.units[id]?.[0] === 'AC-130')])
const OPENER_SEC = 240

/** Heavy transport helicopters: lift well above the light 3,000–4,000 kg transports (UH-60, Mi-8, Ka-29...) */
export const HEAVY_TRANSPORT = new Set([261, 275, 153, 17, 274, 268, 80, 259])
/** Transports that count for the heli drop opener: large transports only (agreed with the player) */
export const OPENER_TRANSPORTS = new Set([...HEAVY_TRANSPORT])
/** Openers (heli drop, Osprey, AA heli, early attack heli): deployed within the first 3 minutes */
const HELI_OPENER_SEC = 180
/** AA loadouts that make a gunship an air-superiority opener */
export const AA_HELI_OPTIONS: Record<number, Set<number>> = { 105: new Set([3337, 3051]), 87: new Set([323]), 100: new Set([357]) }

// helicopter loadouts: read from the weapons each option fits
const GOOD_AT = /9M120|Vikhr|LMUR|Hermes|Hellfire|JAGM|Kh-25/i
const ROCKET = /S-8|S-13|S-24|Hydra|Zuni|APKWS|DAGR/i

const GD = raw as unknown as {
  options: Record<string, { t?: Record<string, number>; u?: number }>
  squad: Record<string, number[][]>
  weapons: Record<string, (string | number)[]>
  unitOptions: Record<string, [string, [number, number][]][]>
  turrets: Record<string, (string | number)[][]>
  turretWeapons: Record<string, number[][]>
  weaponAmmo: Record<string, number[][]>
  ammo: Record<string, (string | number)[]>
}

/** Ammo names a set of turrets fires, for this unit */
function ammoOf(unit: number, turretIds: number[]): string[] {
  const out: string[] = []
  for (const tid of turretIds)
    for (const w of GD.turretWeapons?.[String(tid)] || [])
      for (const a of GD.weaponAmmo?.[`${unit}:${w[0]}`] || []) out.push(String(GD.ammo?.[String(a[0])]?.[0] ?? ''))
  return out
}
const kindOf = (names: string[]): 'AT' | 'rockets' | null =>
  names.some((n) => GOOD_AT.test(n)) ? 'AT' : names.some((n) => ROCKET.test(n)) ? 'rockets' : null

const optKindCache = new Map<string, 'AT' | 'rockets' | null>()
/** What one loadout option adds: a modern AT missile, rockets, or neither */
function optionKind(unit: number, opt: number): 'AT' | 'rockets' | null {
  const key = unit + ':' + opt
  if (!optKindCache.has(key)) optKindCache.set(key, kindOf(ammoOf(unit, Object.values(GD.options?.[String(opt)]?.t || {}))))
  return optKindCache.get(key) ?? null
}
/** The options a unit spawns with when the game log lists none (its default loadout) */
const defaultOpts = (unit: number): number[] =>
  (GD.unitOptions?.[String(unit)] || []).flatMap(([, list]) => list.filter((o) => o[1]).map((o) => o[0]))
/** A unit with no loadout options at all: whatever its turrets carry */
const fixedKind = (unit: number): 'AT' | 'rockets' | null =>
  kindOf(ammoOf(unit, (GD.turrets?.[String(unit)] || []).map((t) => Number(t[0]))))

/** The name players know: BATRACE's unit list first (the in-game HUD names), then the bundled game data, without internal tags like "DLC3 " / "BALT " or variant numbers ("FSB Snaipery 2") */
export function unitNameOf(id: number): string {
  const raw = String(MODEL.units[String(id)]?.[2] || DB.units?.[id]?.[U_NAME] || '').trim()
  if (!raw) return 'Unit #' + id
  return raw.replace(/^(DLC\d+|BALT)\s+/i, '').replace(/\s+\d$/, '').trim() || raw
}

/** Loadouts that rename their unit, e.g. unit 407 with "Modern" (1842) is "Marines", with 1841 "Reserve Marines" */
const OPTION_NAMES = optionNames as Record<string, string>

/** The name as deployed: a loadout that renames the unit wins (the game shows the loadout's name), else the unit's own name */
export function deployedName(id: number, optionIds?: number[] | null): string {
  for (const o of optionIds || []) {
    const n = OPTION_NAMES[String(o)]
    if (n) return n
  }
  return unitNameOf(id)
}

const isBmpBmd = (id: number): boolean => {
  const u = DB.units?.[id]
  return !!u && Number(u[U_CAT]) === 2 && Number(u[U_ROLE]) === 10 && /^BM[PD]-\d/.test(String(u[U_NAME]))
}

// one deck

export const LOW_SAMPLE = 5
const T = {
  mig31Kab: 0.3, // share of games
  bmpPerGame: 7,
  reservistsPerGame: 10,
  heavyShare: 0.4,
  casShare: 0.4,
  harrierOpener: 0.5,
  heavyTransport: 0.4, // share of games with a heavy transport helicopter (a quieter notice)
  heliDropOpener: 0.2, // share of games with an opener transport in the first 3 minutes (same as "sometimes heli drop" in the breakdown, so the two always match)
  aaHeliOpener: 0.4, // Akula / Supercobra / Mi-24P with AA missiles in the first 3 minutes
  earlyAttackHeli: 0.33 // attack helicopter with AT missiles or rockets in the first 3 minutes
}

/** Attack helicopters (agreed with the player) */
const ATTACK_HELI_ADD = new Set([107, 273, 143]) // Mi-24K, Ka-29, Mi-8AMTSh-VN Sapsan
const ATTACK_HELI_SKIP = new Set([106, 87]) // AH-6 Killer Egg, AH-1W Supercobra (AA heli only)
const isAttackHeli = (id: number): boolean =>
  !ATTACK_HELI_SKIP.has(id) && (ATTACK_HELI_ADD.has(id) || (DB.units?.[id]?.[U_CAT] === 5 && Number(DB.units?.[id]?.[U_ROLE]) === 73))

/** Helicopters that only count with one kind of loadout (agreed with the player) */
const atOnly = (k: ('AT' | 'rockets' | null)[]): 'AT' | null => (k.includes('AT') ? 'AT' : null)
const STRIKE_ONLY: Record<number, (kinds: ('AT' | 'rockets' | null)[], opts: number[]) => 'AT' | 'rockets' | null> = {
  273: (k) => (k.includes('rockets') ? 'rockets' : null), // Ka-29
  143: (_k, o) => (o.includes(3315) ? 'AT' : null), // Sapsan: LMUR pylons
  272: atOnly, // MH-60M DAP
  100: atOnly, // Mi-24P Fantom
  102: atOnly, // Mi-24VP Krokodil
  269: atOnly, // Mi-24PN
  263: atOnly // Mi-35M
}

/** What an attack helicopter carries against ground targets: modern AT missiles, rockets, or neither */
function strikeKind(id: number, opts: number[]): 'AT' | 'rockets' | null {
  const hasOptions = !!GD.unitOptions?.[String(id)]?.length
  if (!hasOptions) return fixedKind(id)
  const list = opts.length ? opts : defaultOpts(id)
  const kinds = list.map((o) => optionKind(id, o))
  const only = STRIKE_ONLY[id]
  if (only) return only(kinds, list)
  return kinds.includes('AT') ? 'AT' : kinds.includes('rockets') ? 'rockets' : null
}

/** Games shorter than this don't count toward which units they use, per-game numbers or usage warnings (they may not have had the chance to bring them) */
export const FULL_GAME_MIN = 20
/** A game long enough to count for units (unknown length counts) */
export const isFullGame = (r: MatchRead): boolean => r.minutes == null || r.minutes >= FULL_GAME_MIN

/** The games that count for units and usage warnings: their 20+ minute games, unless that leaves fewer than LOW_SAMPLE (5) */
export function unitGames<T extends MatchRead>(reads: T[]): T[] {
  const full = reads.filter(isFullGame)
  return full.length >= LOW_SAMPLE ? full : reads
}

const ratio = (n: number, of: number): string => `${n}/${of}`

/** Short unit names for warning lines: "SEP v3", "T-14", "Chinook" */
function shortName(id: number): string {
  return unitNameOf(id)
    .replace(/^M1A2 /, '')
    .replace(/ (Armata|Barbaris|Thunderbolt II|Super Stallion|King Stallion|Korova)$/, '')
}

/** Warnings for one deck from its games (all played with that deck) */
export function deckWarnings(reads: MatchRead[]): { warnings: Warning[]; stats: DeckStats } {
  // Opener flags count every game (an opening happens in any game)
  const n = reads.length
  const counted = new Set(unitGames(reads).map((r) => r.fid))
  const nf = counted.size
  const warnings: Warning[] = []
  if (!n) return { warnings, stats: { harrierOpener: 0 } }
  let migGames = 0
  let bmp = 0
  let reserv = 0
  let heavyGames = 0
  let casGames = 0
  let harrierGames = 0
  let harrierEarly = 0
  let transportGames = 0
  let dropOpener = 0
  let aaHeliOpener = 0
  let attackEarly = 0
  /** Early attack helis by "unit|AT" / "unit|rockets", to name the loadout in the warning */
  const attackKinds = new Map<string, number>()
  const heavySeen = new Map<number, number>()
  const casSeen = new Map<number, number>()
  const transportSeen = new Map<number, number>()
  const dropSeen = new Map<number, number>()
  const aaHeliSeen = new Map<number, number>()
  const attackSeen = new Map<number, number>()
  for (const r of reads) {
    const full = counted.has(r.fid)
    const units = Object.values(r.p.UnitData || {})
    // Opener timing: from match start when the clocks line up; otherwise from their first deployment
    const spawns = units.map((u) => num(u.SpawnTime)).filter((t) => t > 0)
    const first = spawns.length ? Math.min(...spawns) : 0
    const start = r.start && first >= r.start && first - r.start < 1800 ? r.start : first
    let mig = false
    let heavy = false
    let cas = false
    let harrier = false
    let early = false
    const heavyHere = new Set<number>()
    const casHere = new Set<number>()
    const transportHere = new Set<number>()
    const dropHere = new Set<number>()
    const aaHeliHere = new Set<number>()
    const attackHere = new Set<number>()
    const kindsHere = new Set<string>()
    for (const u of units) {
      const id = Number(u.Id)
      const opts = (u.OptionIds || []).map(Number)
      // Seconds after the start, or null when the clocks can't be lined up
      const at = start && num(u.SpawnTime) ? num(u.SpawnTime) - start : null
      if (full && HEAVY_TRANSPORT.has(id)) transportHere.add(id)
      if (OPENER_TRANSPORTS.has(id) && at != null && at <= HELI_OPENER_SEC) dropHere.add(id)
      if (AA_HELI_OPTIONS[id] && at != null && at <= HELI_OPENER_SEC && opts.some((o) => AA_HELI_OPTIONS[id].has(o))) aaHeliHere.add(id)
      if (isAttackHeli(id) && at != null && at <= HELI_OPENER_SEC) {
        const k = strikeKind(id, opts)
        if (k) {
          attackHere.add(id)
          kindsHere.add(id + '|' + k)
        }
      }
      if (!full) {
        if (id === HARRIER_PLUS && start && num(u.SpawnTime) && num(u.SpawnTime) - start <= OPENER_SEC) early = true
        continue
      }
      if (MIG31.has(id) && (u.OptionIds || []).some((o) => KAB1500.has(Number(o)))) mig = true
      if (isBmpBmd(id)) bmp++
      if (RESERVISTS.has(id)) reserv++
      if (HEAVY_TANKS.has(id)) {
        heavy = true
        heavyHere.add(id)
      }
      if (HEAVY_CAS.has(id)) {
        cas = true
        casHere.add(id)
      }
      if (id === HARRIER_PLUS) {
        harrier = true
        if (start && num(u.SpawnTime) && num(u.SpawnTime) - start <= OPENER_SEC) early = true
      }
    }
    if (mig) migGames++
    if (heavy) heavyGames++
    if (cas) casGames++
    if (harrier) harrierGames++
    if (early) harrierEarly++
    if (transportHere.size) transportGames++
    if (dropHere.size) dropOpener++
    if (aaHeliHere.size) aaHeliOpener++
    if (attackHere.size) attackEarly++
    kindsHere.forEach((k) => attackKinds.set(k, (attackKinds.get(k) || 0) + 1))
    const count = (m: Map<number, number>, here: Set<number>): void => here.forEach((id) => m.set(id, (m.get(id) || 0) + 1))
    count(heavySeen, heavyHere)
    count(casSeen, casHere)
    count(transportSeen, transportHere)
    count(dropSeen, dropHere)
    count(aaHeliSeen, aaHeliHere)
    count(attackSeen, attackHere)
  }
  const top = (m: Map<number, number>, max = 3): string =>
    [...m]
      .sort((a, b) => b[1] - a[1])
      .slice(0, max)
      .map(([id]) => shortName(id))
      .join(', ')

  // Usage flags: out of their 20+ minute games (nf)
  if (nf && heavyGames / nf >= T.heavyShare)
    warnings.push({ kind: 'heavy', level: 'high', short: `Heavy tanks ${ratio(heavyGames, nf)}: ${top(heavySeen)}`, text: `Heavy tanks in ${heavyGames} of ${nf} games: ${top(heavySeen)}` })
  if (nf && migGames / nf >= T.mig31Kab)
    warnings.push({ kind: 'mig31', level: 'high', short: `MiG-31 KAB-1500 ${ratio(migGames, nf)}`, text: `MiG-31 KAB-1500 in ${migGames} of ${nf} games` })
  if (nf && casGames / nf >= T.casShare)
    warnings.push({ kind: 'cas', level: 'high', short: `Heavy CAS ${ratio(casGames, nf)}`, text: `Heavy CAS in ${casGames} of ${nf} games: ${top(casSeen)}` })
  const bmpAvg = nf ? bmp / nf : 0
  if (bmpAvg >= T.bmpPerGame)
    warnings.push({ kind: 'bmp', level: 'med', short: `BMP/BMD spam ~${Math.round(bmpAvg)}/game`, text: `~${Math.round(bmpAvg)} BMP/BMD per game` })
  const resAvg = nf ? reserv / nf : 0
  if (resAvg >= T.reservistsPerGame)
    warnings.push({ kind: 'reserve', level: 'med', short: `Reservist spam ~${Math.round(resAvg)}/game`, text: `~${Math.round(resAvg)} reservists per game` })
  const opener = harrierEarly / n
  if (opener >= T.harrierOpener)
    warnings.push({ kind: 'harrier', level: 'med', short: `Harrier II+ opener ${ratio(harrierEarly, n)}`, text: `Harrier II+ opener in ${harrierEarly} of ${n} games` })
  // Heli drop opener: large transports only (heavy-lift helicopters and Ospreys)
  if (dropOpener / n >= T.heliDropOpener)
    warnings.push({ kind: 'heliDrop', level: 'high', short: `Heli drop opener ${ratio(dropOpener, n)}: ${top(dropSeen, 4)}`, text: `Heli drop opener in ${dropOpener} of ${n} games: ${top(dropSeen, 4)}` })
  if (aaHeliOpener / n >= T.aaHeliOpener)
    warnings.push({ kind: 'aaHeli', level: 'high', short: `AA heli opener ${ratio(aaHeliOpener, n)}: ${top(aaHeliSeen)}`, text: `AA heli opener in ${aaHeliOpener} of ${n} games: ${top(aaHeliSeen)}` })
  if (attackEarly / n >= T.earlyAttackHeli) {
    // Name each with its loadout, AT missiles first: "AH-64D Apache (AT), Ka-52 Alligator (rockets)"
    const named = [...attackKinds]
      .sort((a, b) => (a[0].endsWith('|AT') === b[0].endsWith('|AT') ? b[1] - a[1] : a[0].endsWith('|AT') ? -1 : 1))
      .slice(0, 3)
      .map(([k]) => {
        const [id, kind] = k.split('|')
        return `${shortName(Number(id))} (${kind})`
      })
      .join(', ')
    warnings.push({ kind: 'attackHeli', level: 'high', short: `Early attack helis ${ratio(attackEarly, n)}: ${named}`, text: `Early attack helis in ${attackEarly} of ${n} games: ${named}` })
  }
  void attackSeen
  // Second-tier notice, listed last: they bring heavy transports a lot (big drops, supply runs)
  if (nf && transportGames / nf >= T.heavyTransport)
    warnings.push({ kind: 'transport', level: 'info', short: `Heavy transport helis ${ratio(transportGames, nf)}: ${top(transportSeen)}`, text: `Heavy transport helicopters in ${transportGames} of ${nf} games: ${top(transportSeen)}` })
  void harrierGames
  return { warnings, stats: { harrierOpener: Math.round(opener * 100) / 100 } }
}

/** Warning colour follows the sample: yellow under 5 games with the deck, red otherwise */
// severity
export const SEVERITY: [string, Warning['level']][] = [
  ['teamHeliDrop', 'high'],
  ['usmc', 'high'],
  ['heliDrop', 'high'],
  ['aaHeli', 'high'],
  ['attackHeli', 'high'],
  ['earlyTank', 'high'],
  ['carRush', 'high'],
  ['harrier', 'high'],
  ['airborne', 'med'],
  ['heavy', 'med'],
  ['mig31', 'med'],
  ['cas', 'med'],
  ['bmp', 'med'],
  ['reserve', 'med'],
  ['noAA', 'weak'],
  ['supportStart', 'weak'],
  ['transport', 'info']
]
const SEV = new Map(SEVERITY.map(([k, l], i) => [k, { l, i }]))
export const severityOf = (kind: string): Warning['level'] => SEV.get(kind)?.l || 'med'

/** Most severe first, in the order of SEVERITY */
export function sortWarnings(ws: Warning[]): Warning[] {
  return [...ws].sort((a, b) => (SEV.get(a.kind)?.i ?? 50) - (SEV.get(b.kind)?.i ?? 50))
}

/** Sets each warning's severity by kind, marks it thin when the deck has fewer than 5 games, sorts */
export function withTone<T extends { warnings: Warning[] }>(r: T, lowSample: boolean): T {
  return { ...r, warnings: sortWarnings(r.warnings.map((w) => ({ ...w, level: severityOf(w.kind), thin: lowSample || undefined }))) }
}

// team

const AIRBORNE_SPECS: Record<number, number> = { 5: 1, 7: 1, 13: 0.5 } // Airborne, VDV, SOF counts half
const USMC = 3

/** Team-level warnings from each player's latest deck */
export function teamWarnings(players: { name: string; deck: DeckUnits | null }[]): Warning[] {
  const out: Warning[] = []
  // 2+ players who open with a heli drop (their own "Heli drop opener" warning): listed first, it hits earliest
  const droppers = players.filter((p) => p.deck?.warnings.some((w) => w.kind === 'heliDrop'))
  if (droppers.length >= 2) {
    out.push({
      kind: 'teamHeliDrop',
      level: 'high',
      thin: droppers.some((p) => p.deck?.lowSample) || undefined,
      short: `${droppers.length} heli drop openers`,
      text: `${droppers.length} heli drop openers; ${droppers.map((p) => p.name).join(', ')}`
    })
  }
  let air = 0
  for (const p of players) for (const s of p.deck?.specs || []) air += AIRBORNE_SPECS[s.id] || 0
  if (air > 2) {
    const n = Number.isInteger(air) ? String(air) : air.toFixed(1)
    const thin = players.some((p) => p.deck?.specs.some((s) => AIRBORNE_SPECS[s.id]) && p.deck.lowSample)
    out.push({ kind: 'airborne', level: 'med', thin: thin || undefined, short: `${n} airborne decks: heavy air`, text: `${n} airborne decks: heavy air pressure` })
  }
  const marines = players.filter((p) => p.deck?.specs.some((s) => s.id === USMC))
  const openers = marines.filter((p) => (p.deck?.stats.harrierOpener || 0) >= T.harrierOpener)
  // Team line only when 2+ players open with the Harrier; a single opener already has their own warning
  if (openers.length >= 2) {
    out.push({
      kind: 'usmc',
      level: 'high',
      thin: openers.some((p) => p.deck?.lowSample) || undefined,
      short: `${openers.length} Harrier II+ openers`,
      text: `${openers.length} Harrier II+ openers; ${openers.map((p) => p.name).join(', ')}`
    })
  }
  return sortWarnings(out)
}

// default decks

/** The game's premade deck combos: VDV + Guard Tank (Russia), Armored + Airborne (USA) */
const DEFAULT_COMBOS = [
  [7, 8],
  [4, 5]
]
/** More games than this with the premade combo = they play it on purpose, not a default deck */
export const DEFAULT_MAX_GAMES = 3

/** Units the premade decks don't have, for their combo (agreed with the player) */
const NOT_IN_DEFAULT: Record<number, { units: Set<number>; withOption: [unit: number, option: number][] }> = {
  1: { units: new Set([198, 224, 210, 232, 13, 240, 317, 169, 115, 348, 170, 111, 109, 640]), withOption: [[237, 557]] },
  2: { units: new Set([182, 187, 243, 245, 148, 149, 69, 440, 414, 415, 41, 376, 190, 388, 50, 17, 283, 293]), withOption: [] }
}
/** The premade combo for each side: Russia VDV + Guard Tank, USA Armored + Airborne */
const DEFAULT_COMBO_OF: Record<number, number[]> = { 1: [7, 8], 2: [4, 5] }

/** Is this deck (its games) the default deck? */
export function defaultDeckCheck(reads: MatchRead[], faction: number | null, specs: number[]): { likely: boolean; games: number; custom: string[] } | null {
  const combo = faction != null ? DEFAULT_COMBO_OF[faction] : undefined
  const list = faction != null ? NOT_IN_DEFAULT[faction] : undefined
  if (!combo || !list || !specs.length || !specs.every((id) => combo.includes(id))) return null
  const custom = new Set<string>()
  for (const r of reads) {
    for (const u of Object.values(r.p?.UnitData || {})) {
      const id = Number(u.Id)
      if (list.units.has(id)) custom.add(unitNameOf(id))
      for (const [uid, opt] of list.withOption) if (id === uid && (u.OptionIds || []).includes(opt)) custom.add(unitNameOf(id) + ' (Nakidka)')
    }
  }
  return { likely: reads.length > 0 && custom.size === 0, games: reads.length, custom: [...custom] }
}

/** Their latest deck looks like a premade one they don't normally play (VDV + Guard Tank or Armored + Airborne, 3 or fewer times in their recent games): maybe the default deck, so their usual deck is a better guess */
export function defaultDeckHint(decks: DeckUnits[]): { maybeDefault: boolean; usual: DeckUnits | null; byUnits?: boolean } {
  const latest = decks.find((d) => d.latest) || decks[0]
  if (!latest || !latest.specs.length) return { maybeDefault: false, usual: null }
  // Read from their units: a premade combo never fielded with a unit the default deck lacks
  if (latest.defaultDeck !== undefined) {
    if (!latest.defaultDeck?.likely) return { maybeDefault: false, usual: null, byUnits: true }
    const usual = decks.filter((d) => d !== latest).sort((a, b) => b.all.games - a.all.games)[0] || null
    return { maybeDefault: true, usual: usual && usual.all.games > latest.all.games ? usual : null, byUnits: true }
  }
  const ids = latest.specs.map((s) => s.id)
  const combo = DEFAULT_COMBOS.some((c) => ids.every((id) => c.includes(id)))
  if (!combo) return { maybeDefault: false, usual: null }
  const rare = latest.all.games <= DEFAULT_MAX_GAMES
  if (!rare) return { maybeDefault: false, usual: null }
  const usual = decks.filter((d) => d !== latest).sort((a, b) => b.all.games - a.all.games)[0] || null
  return { maybeDefault: true, usual: usual && usual.all.games > latest.all.games ? usual : null }
}
