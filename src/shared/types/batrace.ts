// BATRACE response shapes

/** One deployment of a unit (a plane sortie: each return and relaunch is a new entry) */
export interface UnitData {
  Id: number
  /** Loadout option IDs (not named in the unit list) */
  OptionIds?: number[]
  SpawnTime?: number
  DeathTime?: number
  TotalDamageDealt?: number
  TotalDamageReceived?: number
  KilledCount?: number
  BuildingDestroyedCount?: number
  /** Refunded: plane returned, truck driven back, sold at the start */
  WasRefunded?: boolean
}

export interface PlayerData {
  Id: number | string
  Name?: string
  /** Missing = team 0 (A); spectators have other values */
  TeamId?: number
  OldRating?: number
  NewRating?: number
  /** Destruction / loss score (points) */
  DestructionScore?: number
  LossesScore?: number
  /** Kills / deaths (counts) */
  Destruction?: number
  Losses?: number
  DamageDealt?: number
  DamageReceived?: number
  ObjectivesCaptured?: number
  TotalSpawnedUnitScore?: number
  TotalRefundedUnitScore?: number
  SupplyPointsConsumed?: number
  SupplyPointsConsumedFromAllies?: number
  SupplyPointsConsumedByAllies?: number
  SupplyCaptured?: number
  SupplyCapturedByEnemy?: number
  SupplyAirdropped?: number
  DestructionFriendlyFireCost?: number
  LossesByFriendlyFireScore?: number
  TotalExp?: number
  Medals?: unknown[]
  /** The game's own deserter flag */
  Deserter?: boolean
  UnitData?: Record<string, UnitData>
}

export interface MatchInfo {
  MapId?: number
  Type?: number
  StartTime?: number
  EndTime?: number
  TotalPlayTimeInSec?: number
  TotalObjectiveZonesCount?: number
  VictoryLevel?: number
  EndMatchReason?: number
  Data?: Record<string, PlayerData>
}

/** One /api/players/matches entry, or a wrapped /api/match matchInfo */
export interface MatchEntry {
  matchId?: number | string
  data?: MatchInfo
}

/** One /api/units entry */
export interface UnitInfo {
  id: number
  name?: string
  hud_name?: string
  cost?: number
  country_id?: number
  category_type?: number
  role?: number
}

/** Category spending from /api/analysis/player */
export interface CategoryPreference {
  categoryKey?: string
  totalCost?: number
}

/** Most used units from /api/analysis/player */
export interface HighlightUnit {
  unitId?: number
  categoryType?: number
  totalCost?: number
}

export const num = (v: unknown): number => Number(v) || 0
