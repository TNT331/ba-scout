// In-game map names (the 22 maps in the game's map list). BATRACE sometimes uses short or old names
// ("Baltiisk", "Riga"); show the game's own name instead.
export const GAME_MAPS = [
  'Baltiisk Peninsula',
  'Bay of Winds',
  'Black Coast',
  'Chernyakhovsky District',
  'Chkalovsk Airbase',
  'Coal Mountain',
  'Cold Harbor',
  'Daugavpils',
  'Dead Center',
  'Highway of Death',
  'Ignalina Powerplant',
  'Jelgavas Pils',
  'Kadaga Military Base',
  'Kaliningrad',
  'Klaipeda Rift',
  'Meandering River',
  'Oil Rush',
  'Riga Airport',
  'Ruda Forest',
  'Snow Castle',
  'Suwalki Gap',
  'The Dam'
] as const

const norm = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]/g, '')

// Other spellings and short names that a contains-match can't find
const ALIASES: Record<string, string> = {
  baltiysk: 'Baltiisk Peninsula',
  airbase: 'Chkalovsk Airbase',
  chkalovsk: 'Chkalovsk Airbase',
  dam: 'The Dam',
  ruda: 'Ruda Forest',
  riga: 'Riga Airport'
}

/** BATRACE map id → the game's name. Checked against BATRACE's own names (analysis mapPerformance) and,
 *  for the new maps, full games whose game log named the map (FID 10197520 NuclearLenin = 26, FID 10197640 Tallinn Fortress = 30) */
export const MAP_BY_ID: Record<number, string> = {
  3: 'Baltiisk Peninsula',
  5: 'Riga Airport',
  7: 'The Dam',
  9: 'Chkalovsk Airbase',
  13: 'Suwalki Gap',
  14: 'Jelgavas Pils',
  16: 'Klaipeda Rift',
  17: 'Ruda Forest',
  21: 'Chernyakhovsky District',
  22: 'Ignalina Powerplant',
  23: 'Kaliningrad',
  25: 'Kadaga Military Base',
  27: 'Daugavpils',
  28: 'Coal Mountain'
}

/** The game's own name for a map name from BATRACE or the game log; unknown names come back unchanged */
export function gameMapName(raw: string): string {
  const k = norm(raw)
  if (!k) return raw
  if (ALIASES[k]) return ALIASES[k]
  const exact = GAME_MAPS.find((m) => norm(m) === k)
  if (exact) return exact
  if (k.length < 4) return raw
  const hits = GAME_MAPS.filter((m) => norm(m).includes(k) || k.includes(norm(m)))
  return hits.length === 1 ? hits[0] : raw
}

/** True when the name is one of the game's own map names */
export function isGameMap(name: string): boolean {
  return GAME_MAPS.some((m) => m === name)
}
