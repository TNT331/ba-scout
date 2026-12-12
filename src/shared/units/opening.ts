// How a player opens: what they deploy in the first 3 minutes, read as named styles (no percentages)
import { num } from '../types/batrace'
import type { Warning } from '../ipc'
import { AA_HELI_OPTIONS, MISSILE_LAUNCHERS, OPENER_TRANSPORTS, isAA, isAntiHeliAA, unitGroup, unitNameOf } from './threats'
import type { MatchRead } from './recent'
import gameData from '../game/combat.json'

/** The opening window: same as the opener flags */
export const OPENING_SEC = 180

export type OpenStyle = 'heliDrop' | 'carRush' | 'ifvRush' | 'infMass' | 'supportStart' | 'airOpener'
export const OPEN_STYLES: OpenStyle[] = ['heliDrop', 'carRush', 'ifvRush', 'infMass', 'supportStart', 'airOpener']
export const STYLE_LABEL: Record<OpenStyle, string> = {
  heliDrop: 'Heli drop',
  carRush: 'Car rush',
  ifvRush: 'IFV rush',
  infMass: 'Infantry mass',
  supportStart: 'Support start',
  airOpener: 'Air opener'
}

/** Fast cars and gun trucks for the car rush */
export const FAST_CARS = new Set([47, 535, 48, 249, 49, 82, 392, 421, 99, 184, 194, 195, 23, 96, 627, 219, 167, 455, 152, 432, 541, 433, 505])

// medium / heavy tanks (for the early-tank flag)

/** Kinetic pen of the main gun's best round needed to count */
export const EARLY_TANK_MIN_PEN = 400
/** Hull front armour needed to count */
export const EARLY_TANK_MIN_FRONT = 500

const GD = gameData as unknown as {
  turrets: Record<string, (string | number)[][]>
  turretWeapons: Record<string, number[][]>
  weaponAmmo: Record<string, number[][]>
  ammo: Record<string, (string | number)[]>
  unitArmor: Record<string, number>
  armors: Record<string, number[]>
}

/** Best kinetic pen (close range) of a unit's main gun, and its hull front armour */
export function tankStats(id: number): { pen: number; front: number } {
  const k = String(id)
  let pen = 0
  for (const t of GD.turrets?.[k] || []) {
    if (t[2] !== 'MainTurret') continue
    for (const w of GD.turretWeapons?.[String(t[0])] || []) {
      for (const a of GD.weaponAmmo?.[`${k}:${w[0]}`] || []) {
        const am = GD.ammo?.[String(a[0])]
        // [name, damage, calibre, pen close, pen far, range, ..., 9: 1 = kinetic]
        if (!am || Number(am[9]) !== 1 || Number(am[2]) < 70) continue
        pen = Math.max(pen, Number(am[3]) || 0)
      }
    }
  }
  const armor = GD.armors?.[String(GD.unitArmor?.[k])]
  return { pen, front: Number(armor?.[1]) || 0 }
}

const mainTankCache = new Map<number, boolean>()

/** A medium or heavy tank, for the early-tank flag */
export function isMainTank(id: number): boolean {
  let v = mainTankCache.get(id)
  if (v === undefined) {
    const s = tankStats(id)
    v = unitGroup(id) === 'tank' && s.pen >= EARLY_TANK_MIN_PEN && s.front >= EARLY_TANK_MIN_FRONT
    mainTankCache.set(id, v)
  }
  return v
}

/** One game's first 3 minutes */
export interface OpeningRead {
  styles: Set<OpenStyle>
  /** Medium / heavy tanks they opened with */
  tanks: number[]
  /** Any AA in the opening: SHORAD, MANPADS, or an AA-armed helicopter */
  hasAA: boolean
  /** Fast cars they opened with (one entry per car deployed) */
  cars: number[]
}

/** The match start for timing: when the clocks line up, else their first deployment (same as the flags) */
function startOf(r: MatchRead): number {
  const spawns = Object.values(r.p.UnitData || {})
    .map((u) => num(u.SpawnTime))
    .filter((t) => t > 0)
  const first = spawns.length ? Math.min(...spawns) : 0
  return r.start && first >= r.start && first - r.start < 1800 ? r.start : first
}

/** Read one game's opening, or null when its timing can't be read */
export function readOpening(r: MatchRead): OpeningRead | null {
  const start = startOf(r)
  if (!start) return null
  const cars: number[] = []
  let ifv = 0
  let inf = 0
  let armour = 0 // IFVs and tanks, for "infantry mass"
  let support = 0
  let air = 0
  let heliDrop = false
  let hasAA = false
  const tanks: number[] = []
  for (const u of Object.values(r.p.UnitData || {})) {
    const t = num(u.SpawnTime)
    if (!t || t - start > OPENING_SEC) continue
    const id = Number(u.Id)
    const opts = (u.OptionIds || []).map(Number)
    const group = unitGroup(id)
    if (OPENER_TRANSPORTS.has(id)) heliDrop = true
    if (FAST_CARS.has(id)) cars.push(id)
    // Anti-heli AA: MANPADS, SHORAD or an AA helicopter (long-range SAMs only cover planes)
    if (isAntiHeliAA(id, opts) || (AA_HELI_OPTIONS[id] && opts.some((o) => AA_HELI_OPTIONS[id].has(o)))) hasAA = true
    if (isAA(id) || MISSILE_LAUNCHERS.has(id)) {
      support++
      continue // MANPADS teams and missile launchers count as support
    }
    switch (group) {
      case 'ifv':
        ifv++
        armour++
        break
      case 'tank':
        armour++
        if (isMainTank(id)) tanks.push(id)
        break
      case 'inf':
        inf++
        break
      case 'arty':
        support++
        break
      case 'bomber':
      case 'cas':
      case 'jet':
      case 'heli':
        air++
        break
    }
  }
  const frontline = inf + armour
  const styles = new Set<OpenStyle>()
  if (heliDrop) styles.add('heliDrop')
  if (cars.length >= 3) styles.add('carRush')
  if (ifv >= 5) styles.add('ifvRush')
  if (inf >= 5 && armour <= 1) styles.add('infMass')
  if (support >= 2 && frontline <= 4) styles.add('supportStart')
  if (air >= 2) styles.add('airOpener')
  return { styles, tanks, hasAA, cars }
}

/** How often each style shows up in their openings with this deck */
export interface OpeningStyles {
  /** Games whose opening could be read */
  games: number
  counts: Record<OpenStyle, number>
  /** Games that matched no style */
  mixed: number
}

export function openingStyles(reads: MatchRead[]): OpeningStyles | null {
  const counts = Object.fromEntries(OPEN_STYLES.map((s) => [s, 0])) as Record<OpenStyle, number>
  let games = 0
  let mixed = 0
  for (const r of reads) {
    const o = readOpening(r)
    if (!o) continue
    games++
    if (!o.styles.size) mixed++
    o.styles.forEach((s) => counts[s]++)
  }
  return games ? { games, counts, mixed } : null
}

/** Always 80%+, usually 60%+, often 40%+, sometimes 20%+ */
export function freqWord(share: number): 'Always' | 'Usually' | 'Often' | 'Sometimes' | null {
  if (share >= 0.8) return 'Always'
  if (share >= 0.6) return 'Usually'
  if (share >= 0.4) return 'Often'
  if (share >= 0.2) return 'Sometimes'
  return null
}

/** Their styles worth naming (20%+ of games), most frequent first, at most `max` */
export function topStyles(o: OpeningStyles | null | undefined, max = 2): { style: OpenStyle; n: number; word: string }[] {
  if (!o) return []
  return OPEN_STYLES.map((style) => ({ style, n: o.counts[style], word: freqWord(o.counts[style] / o.games) }))
    .filter((x): x is { style: OpenStyle; n: number; word: NonNullable<ReturnType<typeof freqWord>> } => !!x.word)
    .sort((a, b) => b.n - a.n)
    .slice(0, max)
}

/** A player's main style for the team line: the most frequent one at 40%+ of games, else mixed */
export function mainStyle(o: OpeningStyles | null | undefined): OpenStyle | 'mixed' | null {
  if (!o) return null
  const best = topStyles(o, 1)[0]
  return best && best.n / o.games >= 0.4 ? best.style : 'mixed'
}

/** Flag thresholds: share of their readable openings */
const FLAG = { earlyTank: 0.4, noAA: 0.6, carRush: 0.4, supportStart: 0.4 }

const ratio = (n: number, of: number): string => `${n}/${of}`

/** The opening flags for one deck (tone is applied with the other warnings, in units.ts) */
export function openingWarnings(reads: MatchRead[]): Warning[] {
  const opens = reads.map(readOpening).filter((o): o is OpeningRead => !!o)
  const n = opens.length
  if (!n) return []
  const out: Warning[] = []
  const tankGames = opens.filter((o) => o.tanks.length).length
  if (tankGames / n >= FLAG.earlyTank) {
    const seen = new Map<number, number>()
    opens.forEach((o) => new Set(o.tanks).forEach((id) => seen.set(id, (seen.get(id) || 0) + 1)))
    const top = [...seen].sort((a, b) => b[1] - a[1]).slice(0, 3)
    const short = (id: number): string => unitNameOf(id).replace(/^M1A2 /, '').replace(/ (Armata|Barbaris)$/, '')
    const names = top.map(([id]) => short(id)).join(', ')
    out.push({ kind: 'earlyTank', level: 'high', short: `Early tanks ${ratio(tankGames, n)}: ${names}`, text: `Early tanks in ${tankGames} of ${n} games: ${names}` })
  }
  const noAA = opens.filter((o) => !o.hasAA).length
  if (noAA / n >= FLAG.noAA) out.push({ kind: 'noAA', level: 'high', short: `No early AA ${ratio(noAA, n)}`, text: `No early AA in ${noAA} of ${n} games: heli target` })
  const rushes = opens.filter((o) => o.styles.has('carRush'))
  const cars = rushes.length
  if (cars / n >= FLAG.carRush) {
    // Which cars: the ones in the most car-rush games
    const seen = new Map<number, number>()
    rushes.forEach((o) => new Set(o.cars).forEach((id) => seen.set(id, (seen.get(id) || 0) + 1)))
    const names = [...seen]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 3)
      .map(([id]) => unitNameOf(id))
      .join(', ')
    out.push({ kind: 'carRush', level: 'high', short: `Car rush ${ratio(cars, n)}: ${names}`, text: `Car rush in ${cars} of ${n} games: ${names}` })
  }
  const sup = opens.filter((o) => o.styles.has('supportStart')).length
  if (sup / n >= FLAG.supportStart) out.push({ kind: 'supportStart', level: 'high', short: `Support start ${ratio(sup, n)}`, text: `Support start in ${sup} of ${n} games` })
  return out
}
