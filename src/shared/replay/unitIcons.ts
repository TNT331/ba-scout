// Which game icon a unit in a replay shows (kill feed).
// The replay stores the card's unit ID plus the loadout choices. A squad loadout can turn the card into another
// unit (CAAT Dragon card + option 1844 = CAAT Javelin, ID 408): that unit's icon is used. A few loadouts have
// their own icon (Spartan Spike, AAVP CATFAE, Tu-160 nuke...), and the S-400's two loadouts differ only by cost.
import raw from '../game/combat.json'
import icons from '../game/unitIcons.json'

const GD = raw as unknown as { options: Record<string, { u?: number }> }
const MAP = icons as unknown as {
  units: Record<string, string>
  options: Record<string, string>
  byCost: Record<string, Record<string, string>>
  ratio: Record<string, number>
}

/** The unit a card really fielded, after its loadout choices */
export function realUnitId(unitId: number, options: number[]): number {
  for (const o of options) {
    const u = GD.options?.[String(o)]?.u
    if (typeof u === 'number') return u
  }
  return unitId
}

/** Icon file name (without .png) for a unit with these loadout choices and final cost; null if none known */
export function unitIconOf(unitId: number, options: number[] = [], cost?: number): string | null {
  for (const o of options) {
    const own = MAP.options[String(o)]
    if (own) return own
  }
  const id = realUnitId(unitId, options)
  if (cost != null) {
    const c = MAP.byCost[String(id)]?.[String(Math.round(cost))]
    if (c) return c
  }
  return MAP.units[String(id)] ?? null
}

/** Width / height of an icon file (they are trimmed to the picture) */
export function iconRatio(file: string): number {
  return MAP.ratio[file] ?? 2
}
