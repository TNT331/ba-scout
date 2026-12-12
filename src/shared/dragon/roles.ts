// Role mix: what a player spent their points on, in one game or over a stretch
import type { CategoryPreference, HighlightUnit, PlayerData, UnitInfo } from '../types/batrace'
import {
  CAT_KEYS,
  MODEL,
  ROLE_KEYS,
  emptyRoles,
  type CatKey,
  type RoleKey,
  type RoleShare,
  type Roles,
  type UnitEntry
} from './model'

/** Unit category + use → our 7 roles */
export function roleKeyOf(categoryType: unknown, role: unknown): RoleKey | null {
  switch (Number(categoryType)) {
    case 0:
      return 'recon'
    case 1:
      return Number(role) === 34 ? 'aa' : 'inf' // 34 = MANPADS
    case 2:
      return 'armor'
    case 3: {
      const r = Number(role)
      if (r === 14) return null // trucks
      if (r === 15 || r === 16) return 'aa'
      return 'arty'
    }
    case 5: {
      const r = Number(role)
      return r === 71 || r === 72 ? null : 'heli' // 71/72 = transport helis
    }
    case 6:
      return Number(role) === 163 ? null : 'jet' // 163 = transport planes
    default:
      return null
  }
}

/** /api/units → { unitId: [role, base cost, name, country, category] } */
export function buildUnitMap(units: UnitInfo[]): Record<string, UnitEntry> {
  const m: Record<string, UnitEntry> = {}
  for (const u of Array.isArray(units) ? units : []) {
    m[u.id] = [
      roleKeyOf(u.category_type, u.role),
      Number(u.cost) || 0,
      u.hud_name || u.name || '',
      Number(u.country_id) || 0,
      Number(u.category_type)
    ]
  }
  return m
}

export type UnitMap = Record<string, UnitEntry>
const unitMapOf = (um?: UnitMap): UnitMap => um || MODEL.units || {}

/** Default split of a spending category into roles (fallback for the fitted one) */
export const DEFAULT_SPLIT: Record<CatKey, Partial<RoleShare>> = {
  recon: { recon: 1 },
  infantry: { inf: 0.9, aa: 0.1 },
  vehicles: { armor: 1 },
  support: { arty: 0.45, aa: 0.55 },
  logistic: {},
  helicopters: { heli: 1 },
  aircrafts: { jet: 1 }
}

function normRoles(acc: RoleShare): Roles | null {
  const sum = ROLE_KEYS.reduce((s, k) => s + acc[k], 0)
  if (!(sum > 0)) return null
  const r = emptyRoles()
  for (const k of ROLE_KEYS) r[k] = acc[k] / sum
  return { ...r, known: true }
}

/** Fallback with no data: the average mix, known: false */
export function defaultRoles(): Roles {
  return { ...MODEL.avgRoles, known: false }
}

/** Units deployed this game → role shares (cost-weighted; only /api/match has UnitData) */
export function rolesFromUnits(player: PlayerData, unitMap?: UnitMap): Roles | null {
  const um = unitMapOf(unitMap)
  const acc = emptyRoles()
  for (const u of Object.values(player?.UnitData || {})) {
    const e = um[u.Id]
    if (e && e[0]) acc[e[0]] += e[1] || 1
  }
  return normRoles(acc)
}

/** Career spending (categoryPreferences) → role shares */
export function rolesFromCareer(
  categoryPreferences?: CategoryPreference[],
  highlightUnits?: HighlightUnit[],
  unitMap?: UnitMap,
  catSplit?: Record<string, Partial<RoleShare>>
): Roles | null {
  const um = unitMapOf(unitMap)
  const split = catSplit || MODEL.catSplit || DEFAULT_SPLIT
  const hl: Record<string, Record<string, number> & { total: number }> = {}
  for (const u of Array.isArray(highlightUnits) ? highlightUnits : []) {
    const e = um[String(u.unitId)]
    const cat = CAT_KEYS[Number(u.categoryType)]
    if (!cat) continue
    const bucket = (hl[cat] ||= { total: 0 })
    const cost = Number(u.totalCost) || 0
    bucket.total += cost
    const role = e ? e[0] : null
    const key = role || '_none'
    bucket[key] = (bucket[key] || 0) + cost
  }
  const acc = emptyRoles()
  for (const c of Array.isArray(categoryPreferences) ? categoryPreferences : []) {
    const spend = Number(c.totalCost) || 0
    const def = split[String(c.categoryKey)] || {}
    const h = hl[String(c.categoryKey)]
    // Top units spending is the observation, the default split the prior (worth 30% of the category)
    const prior = 0.3 * spend
    const denom = (h ? h.total : 0) + prior
    for (const k of ROLE_KEYS) {
      const share =
        denom > 0 ? ((h?.[k] || 0) + prior * (def[k] || 0)) / denom : def[k] || 0
      acc[k] += spend * share
    }
  }
  return normRoles(acc)
}
