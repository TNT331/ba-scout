// In-game map names (the game's map list, plus the 2 new competitive maps). BATRACE sometimes uses short or old names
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
  'The Dam',
  'Nuclear Lenin',
  'Tallinn Fortress'
] as const

const norm = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]/g, '')

// Other spellings and short names that a contains-match can't find
const ALIASES: Record<string, string> = {
  baltiysk: 'Baltiisk Peninsula',
  airbase: 'Chkalovsk Airbase',
  chkalovsk: 'Chkalovsk Airbase',
  dam: 'The Dam',
  ruda: 'Ruda Forest',
  riga: 'Riga Airport',
  // BATRACE's and the game log's internal names (confirmed with the user)
  coast: 'Black Coast',
  river: 'Meandering River',
  oilrefinery: 'Oil Rush',
  tallinnharbour: 'Cold Harbor',
  centralvillage: 'Dead Center',
  frontiers: 'Highway of Death',
  narva: 'Snow Castle',
  parnu: 'Bay of Winds',
  nuclearlenin: 'Nuclear Lenin'
}

/** BATRACE map id → the game's name. Checked against BATRACE's own names (analysis mapPerformance) and,
 *  for the new maps, full games whose game log named the map (FID 10197520 NuclearLenin = 26, FID 10197640 Tallinn Fortress = 30) */
export const MAP_BY_ID: Record<number, string> = {
  3: 'Baltiisk Peninsula',
  4: 'Black Coast',
  5: 'Riga Airport',
  6: 'Meandering River',
  7: 'The Dam',
  8: 'Cold Harbor',
  9: 'Chkalovsk Airbase',
  10: 'Highway of Death',
  11: 'Dead Center',
  12: 'Oil Rush',
  13: 'Suwalki Gap',
  14: 'Jelgavas Pils',
  15: 'Snow Castle',
  16: 'Klaipeda Rift',
  17: 'Ruda Forest',
  20: 'Bay of Winds',
  21: 'Chernyakhovsky District',
  22: 'Ignalina Powerplant',
  23: 'Kaliningrad',
  25: 'Kadaga Military Base',
  // New competitive maps (game log: NuclearLenin, Tallinn Fortress); in-game names to confirm
  26: 'Nuclear Lenin',
  27: 'Daugavpils',
  28: 'Coal Mountain',
  30: 'Tallinn Fortress'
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
