// A simulated 5v5 lobby for the overlay preview / "Simulate a full lobby"
import type { DragonScore } from '@shared/dragon'
import type { GameDot, PlayerCard, RecentUnit, UnitGroup, Warning } from '@shared/ipc'
import { dotScore } from '@shared/stats/basic'
import raw from '@shared/game/combat.json'
import { MODEL } from '@shared/dragon/model'
import { skillOf } from '@shared/dragon/rating/dragon3'
import { HEAVY_TANKS, OPENER_TRANSPORTS, severityOf, sortWarnings, unitGroup, unitNameOf } from '@shared/units/threats'
import { specName, specShort } from '@shared/units/recent'
import { isMainTank } from '@shared/units/opening'

const DB = raw as unknown as { units: Record<string, (string | number)[]>; unitSpecs: Record<string, number | number[] | null> }

/** Seeded random numbers, so one press gives one stable lobby */
function rng(seed: number): () => number {
  let s = seed % 2147483647 || 1
  return () => {
    s = (s * 48271) % 2147483647
    return s / 2147483647
  }
}

const NAME_WORDS = [
  'Kestrel', 'Varga', 'Mudlark', 'Kline', 'Nightjar', 'Tamsin', 'Okafor', 'Ironsides', 'Halvard', 'Sable', 'Wraith', 'Brick',
  'Vortex', 'Lynx', 'Grizzly', 'Comet', 'Falk', 'Raven', 'Toad', 'Gunny', 'Rook', 'Pike', 'Moss', 'Ash', 'Echo', 'Bramble',
  'Dusk', 'Volk', 'Sokol', 'Medved', 'Kraken', 'Badger', 'Mako', 'Juniper', 'Quill', 'Basalt', 'Tundra', 'Saber', 'Otter', 'Flint'
]
const NAME_FORMS = [
  (w: string) => w,
  (w: string, n: number) => `${w}_${n}`,
  (w: string) => `zz_${w.toLowerCase()}`,
  (w: string) => `Sgt. ${w}`,
  (w: string) => `${w}BA`,
  (w: string) => `Oberst ${w}`,
  (w: string) => w.toLowerCase(),
  (w: string) => `[${w.slice(0, 3).toUpperCase()}] ${w}`
]

const US_SPECS = [3, 4, 5, 6, 13, 16]
const RU_SPECS = [7, 8, 9, 10, 12, 15]
const MAPS = ['Riga Airport', 'Black Coast', 'Bay of Winds', 'Suwalki Gap', 'Baltiisk Peninsula', 'Chkalovsk Airbase', 'Oil Rush', 'Dead Center', 'Daugavpils', 'Coal Mountain']

/** Units a deck of that side and those specs can field, by group (real game data, ranked units only) */
function unitPool(country: number, specs: number[]): Record<UnitGroup, number[]> {
  const pool: Record<UnitGroup, number[]> = { bomber: [], cas: [], tank: [], ifv: [], heli: [], jet: [], arty: [], inf: [], other: [] }
  for (const [k, u] of Object.entries(DB.units)) {
    const id = Number(k)
    if (!MODEL.units[k] || Number(u[9]) !== country || Number(u[7]) === 4) continue
    const sp = DB.unitSpecs?.[k]
    const ids = Array.isArray(sp) ? sp : sp == null ? [] : [sp]
    if (ids.length && !ids.some((x) => specs.includes(x))) continue
    pool[unitGroup(id)].push(id)
  }
  return pool
}

export function demoCards(seed = 1): PlayerCard[] {
  const r = rng(seed)
  const pick = <T,>(a: readonly T[]): T => a[Math.floor(r() * a.length)]
  const shuffle = <T,>(a: readonly T[]): T[] => [...a].sort(() => r() - 0.5)
  const between = (a: number, b: number): number => a + r() * (b - a)
  const r2 = (x: number): number => Math.round(x * 100) / 100

  // Names: 10 unique invented ones
  const words = shuffle(NAME_WORDS)
  const names = words.slice(0, 10).map((w) => pick(NAME_FORMS)(w, Math.floor(between(2, 99))))

  // One side USA, the other Russia; you're on the allied side
  const allyUS = r() < 0.5
  const map = pick(MAPS)

  return names.map((name, i) => {
    const ally = i < 5
    const us = ally === allyUS
    const country = us ? 2 : 1
    const specs = shuffle(us ? US_SPECS : RU_SPECS).slice(0, 2)
    const pool = unitPool(country, specs)
    const faction = us ? 'USA' : 'Russia'

    // A plausible unit list: tanks, IFVs, infantry, a heli, air, artillery and a couple of others
    const take = (g: UnitGroup, n: number): number[] => shuffle(pool[g]).slice(0, n)
    const ids = [...take('tank', 2), ...take('ifv', 2), ...take('inf', 2), ...take('heli', 1), ...take(r() < 0.5 ? 'jet' : 'cas', 1), ...take(r() < 0.3 ? 'bomber' : 'jet', 1), ...take('arty', 1), ...take('other', 2)]
    const games = r() < 0.2 ? Math.floor(between(2, 5)) : Math.floor(between(6, 20))
    const kind = r()
    const smurf = kind < 0.1
    const tactician = !smurf && kind < 0.17

    // Skill history: 30 rated 20+ minute games (performance vs. their ELO, a z-score)
    const base = smurf ? between(0.35, 0.6) : (between(-0.75, 0.45) + between(-0.75, 0.45)) / 2
    const deckShift = between(-0.25, 0.25)
    const deckRated = Math.min(games, Math.max(1, Math.round(games * between(0.6, 1))))
    const rows = Array.from({ length: 30 }, (_, j) => ({
      fid: `${seed}-${i}-g${j}`,
      perf: r2(base + (j < deckRated ? deckShift : 0) + between(-0.9, 0.9)),
      minutes: Math.round(between(20, 50)),
      full: true
    }))
    const deckFids = rows.slice(0, deckRated).map((x) => x.fid)
    const overall = skillOf(rows.map((x) => ({ d: x.perf, minutes: x.minutes, full: x.full })))
    const all: RecentUnit[] = ids.map((id, j) => {
      const sp = DB.unitSpecs?.[String(id)]
      const sid = Array.isArray(sp) ? sp.find((x) => specs.includes(x)) : sp
      const inGames = Math.max(1, Math.round(games * between(0.3, 1)))
      const perGame = r2(between(0.5, j < 6 ? 4 : 2))
      return {
        id,
        name: unitNameOf(id),
        role: null,
        spec: sid != null ? specShort(Number(sid)) : null,
        group: unitGroup(id),
        heavy: HEAVY_TANKS.has(id),
        perGame,
        games: inGames,
        deployed: Math.round(perGame * inGames),
        lost: Math.round(perGame * inGames * between(0.3, 0.9)),
        kills: Math.round(between(2, 30)),
        damage: Math.round(between(10000, 120000))
      } as unknown as RecentUnit
    })
    const unitNames = (want: (id: number) => boolean, n = 2): string =>
      ids
        .filter(want)
        .slice(0, n)
        .map((id) => unitNameOf(id))
        .join(', ')

    // Warnings: drawn from the real flag types, fitted to this player's units and games
    const g = games
    const some = (): number => Math.max(1, Math.round(g * between(0.4, 0.9)))
    const pool2: Warning[] = []
    const add = (kind: string, short: string, text: string): void => {
      pool2.push({ kind, level: 'high', short, text })
    }
    let n = some()
    const tanks = unitNames((id) => isMainTank(id))
    if (tanks) add('earlyTank', `Early tanks ${n}/${g}: ${tanks}`, `Early tanks in ${n} of ${g} games: ${tanks}`)
    n = some()
    add('noAA', `No early AA ${n}/${g}`, `No early AA in ${n} of ${g} games: heli target`)
    const heavy = unitNames((id) => HEAVY_TANKS.has(id))
    n = some()
    if (heavy) add('heavy', `Heavy tanks ${n}/${g}: ${heavy}`, `Heavy tanks in ${n} of ${g} games: ${heavy}`)
    n = some()
    add('carRush', `Car rush ${n}/${g}: Humvee GMV, M1301 ISV`, `Car rush in ${n} of ${g} games: Humvee GMV, M1301 ISV`)
    n = some()
    add('supportStart', `Support start ${n}/${g}`, `Support start in ${n} of ${g} games`)
    if (!us) {
      n = some()
      add('mig31', `MiG-31 KAB-1500 ${n}/${g}`, `MiG-31 KAB-1500 in ${n} of ${g} games`)
      const b = Math.round(between(7, 14))
      pool2.push({ kind: 'bmp', level: 'med', short: `BMP/BMD spam ~${b}/game`, text: `~${b} BMP/BMD per game` })
    }
    if (specs.includes(3)) {
      n = some()
      add('harrier', `Harrier II+ opener ${n}/${g}`, `Harrier II+ opener in ${n} of ${g} games`)
    }
    const cas = unitNames((id) => unitGroup(id) === 'cas', 1)
    n = some()
    if (cas) add('cas', `Heavy CAS ${n}/${g}`, `Heavy CAS in ${n} of ${g} games: ${cas}`)
    // 0–3 of them; under 5 games they're the yellow low-sample kind
    const warnings = shuffle(pool2)
      .slice(0, Math.floor(between(0, 3.99)))
      .map((w) => ({ ...w }))
    // Now and then the quieter second-tier notice
    if (r() < 0.2) {
      const tr = unitNames((id) => OPENER_TRANSPORTS.has(id), 1) || (us ? 'CH-47 Chinook' : 'Mi-26 Korova')
      const k = some()
      warnings.push({ kind: 'transport', level: 'info', short: `Heavy transport helis ${k}/${g}: ${tr}`, text: `Heavy transport helicopters in ${k} of ${g} games: ${tr}` })
    }

    // Opening styles: 0–2 habits of random strength
    const counts = { heliDrop: 0, carRush: 0, ifvRush: 0, infMass: 0, supportStart: 0, airOpener: 0 }
    const styles = shuffle(Object.keys(counts)).slice(0, Math.floor(between(0, 2.99)))
    styles.forEach((k) => (counts[k as keyof typeof counts] = Math.max(1, Math.round(g * between(0.2, 0.95)))))
    const opening = { games: g, counts, mixed: styles.length ? Math.round(g * between(0, 0.3)) : g }
    // Heli drop in the breakdown always comes with its warning box, first, naming the helicopters
    if (counts.heliDrop >= Math.max(1, Math.ceil(g * 0.2))) {
      const helis = shuffle([...OPENER_TRANSPORTS].filter((id) => Number(DB.units[String(id)]?.[9]) === country))
        .slice(0, r() < 0.5 ? 1 : 2)
        .map((id) => unitNameOf(id))
        .join(', ')
      const k = counts.heliDrop
      warnings.unshift({ kind: 'heliDrop', level: 'high', short: `Heli drop opener ${k}/${g}: ${helis}`, text: `Heli drop opener in ${k} of ${g} games: ${helis}` })
    }

    const deck = {
      faction,
      specs: specs.map((id) => ({ id, name: specName(id), short: specShort(id) })),
      onMap: { games: Math.min(6, g), units: all.slice(0, 8).map((u) => ({ ...u, games: Math.min(u.games, Math.min(6, g)) })) },
      all: { games: g, fullGames: g, units: all },
      inWindow: Math.min(g, 12),
      older: Math.max(0, g - 12),
      lastPlayed: Date.now() - 3600e3 * between(1, 60),
      latest: true,
      lowSample: g < 5,
      fids: deckFids,
      // Same as the app: severity by kind, thin under 5 games, most severe first
      warnings: sortWarnings(warnings.map((w) => ({ ...w, level: severityOf(w.kind), thin: g < 5 || undefined }))),
      opening,
      stats: { harrierOpener: specs.includes(3) ? r2(between(0, 0.8)) : 0 }
    }
    const units = {
      pid: String(i),
      decks: [deck],
      otherDecks: [],
      side: faction,
      map: { id: 1, name: map },
      recentGames: 30,
      checked: 30,
      candidates: 60,
      loading: false,
      budgetHit: false
    }

    // Stats: mostly ordinary players, sometimes a smurf or an abnormally high K/D
    const elo = Math.round(between(1300, 2300))
    const wins = Array.from({ length: 10 }, () => r() > (smurf ? 0.25 : 0.5))
    const careerKd = smurf ? r2(between(1.5, 1.9)) : tactician ? r2(between(2.0, 2.4)) : r2(between(0.55, 1.35))
    const career = smurf ? Math.round(between(20, 60)) : Math.round(between(80, 700))
    const wr = smurf ? Math.round(between(64, 76)) : Math.round(between(38, 62))
    const level = smurf ? Math.round(between(8, 28)) : Math.round(between(20, 180))
    const s = {
      stbid: String(i),
      value: overall.value,
      tier: overall.tier,
      range: overall.range,
      matchCount: 30,
      roles: { known: true, armor: 0.3, inf: 0.2, recon: 0.05, arty: 0.15, aa: 0.1, heli: 0.1, jet: 0.1 },
      summary: { kdAgg: careerKd, winRate: wins.filter(Boolean).length / 10 },
      rows
    } as unknown as DragonScore
    const dots: GameDot[] = wins.map((w, j) => {
      const minutes = r() < 0.1 ? Math.round(between(8, 19)) : Math.round(between(21, 50))
      const kd = r2(w ? between(0.8, 1.7) : between(0.45, 1.05))
      const d: GameDot = {
        fid: `${seed}-${i}-${j}`,
        at: Date.now() - (10 - j) * 3600e3 * between(3, 12),
        mapId: 1 + (j % 3),
        win: w,
        victory: r() > 0.5 ? 'major' : 'minor',
        minutes,
        early: minutes < 20,
        kd,
        eloDelta: w ? Math.round(between(8, 20)) : -Math.round(between(8, 20)),
        perf: r2(between(-1.5, 1.5)),
        score: null
      }
      d.score = dotScore(d)
      return d
    })
    const metN = r() < 0.25 ? Math.ceil(between(1, 6)) : 0
    return {
      basic: {
        level,
        elo,
        eloAvg: Math.round(elo + between(-150, 120)),
        eloAvgFrom: 'career' as const,
        eloAvgGames: career,
        eloChange: Math.round(between(-70, 70)),
        winRate: wr,
        wins: Math.round((wr / 100) * career),
        games: career,
        winFrom: 'career' as const,
        kd: careerKd,
        kdGames: Math.min(career, 60),
        kdCareer: r2(careerKd + between(-0.1, 0.1)),
        recent: {
          games: 30,
          rated: 28,
          winRate: smurf ? Math.round(between(66, 78)) : wins.filter(Boolean).length * 10,
          kd: smurf || tactician ? r2(careerKd + between(0, 0.2)) : r2(careerKd + between(-0.15, 0.15)),
          kdGames: 12,
          eloChange: null
        },
        maps: shuffle(MAPS)
          .slice(0, 3)
          .map((m, j) => ({ mapId: j + 1, name: m, games: Math.round(between(5, 35)), winRate: Math.round(between(30, 70)) })),
        historyGames: 100
      },
      basicState: 'done' as const,
      dots,
      nation: { current: us ? ('US' as const) : ('RU' as const), usShare: us ? r2(between(0.6, 1)) : r2(between(0, 0.4)), games: 2 },
      nationState: 'done' as const,
      units,
      unitsState: 'done' as const,
      id: `76561198${String(seed).padStart(10, '0').slice(-8)}${i}`,
      name,
      team: ally ? 'Alpha' : 'Bravo',
      isMe: i === 0,
      slot: i,
      info: {
        stbid: String(i),
        elo,
        matchCount: career,
        winRate: wr,
        wins: 0,
        losses: 0,
        kd: null,
        favUnits: ids.slice(0, 1).map((id) => ({ name: unitNameOf(id), damage: 0, spawns: 0 })),
        categories: [],
        mapStats: [],
        recentMatches: wins.map((w, j) => ({ matchId: j, win: w, eloAfter: elo, eloDelta: w ? 12 : -11, kd: 1, destruction: 0, losses: 0, objectives: 0, endTime: 0 }))
      },
      skill: s,
      infoState: 'done',
      skillState: 'done',
      met: metN
        ? { pid: '', name, matches: metN, together: Math.ceil(metN / 2), against: Math.floor(metN / 2), withWin: 1, withLose: 0, vsWin: 1, vsLose: 1, firstSeen: null, lastSeen: Date.now() - 86400000 * between(1, 30), names: [name] }
        : null
    } as unknown as PlayerCard
  })
}

