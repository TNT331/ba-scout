// Player colours like the game's Label colors
import type { AppStatus, PlayerCard, PlayerColors, Settings } from '@shared/ipc'

/** Without the game's colours (no export pasted, none found): plain blue for your team, red for the enemy */
export const DEFAULT_COLORS: PlayerColors = {
  player: '#6cb4ff',
  transferred: '#6cb4ff',
  allies: ['#6cb4ff', '#6cb4ff', '#6cb4ff', '#6cb4ff'],
  enemies: ['#ff8a5c', '#ff8a5c', '#ff8a5c', '#ff8a5c', '#ff8a5c']
}

/** The game's colours when found (and allowed), else the ones set in BA Scout; gaps filled from defaults */
export function palette(config: Settings | null, status: AppStatus | null): PlayerColors {
  const own = config?.playerColors || DEFAULT_COLORS
  const game = config?.colorsFromGame !== false && status?.gameColors?.found ? status.gameColors.colors : null
  const pick = (a: string | undefined, b: string | undefined, c: string): string => a || b || c
  return {
    player: pick(game?.player, own.player, DEFAULT_COLORS.player),
    transferred: pick(game?.transferred, own.transferred, DEFAULT_COLORS.transferred),
    allies: DEFAULT_COLORS.allies.map((d, i) => pick(game?.allies?.[i], own.allies?.[i], d)),
    enemies: DEFAULT_COLORS.enemies.map((d, i) => pick(game?.enemies?.[i], own.enemies?.[i], d))
  }
}

/** Player id → colour */
export function slotColors(cards: PlayerCard[], p: PlayerColors): Map<string, string> {
  const out = new Map<string, string>()
  const me = cards.find((c) => c.isMe)
  const myTeam = me?.team && me.team !== 'Spectators' ? me.team : 'Alpha'
  const bySlot = (a: PlayerCard, b: PlayerCard): number => (a.slot ?? 99) - (b.slot ?? 99)
  if (me) out.set(me.id, p.player)
  const allies = cards.filter((c) => c !== me && c.team === myTeam).sort(bySlot)
  const enemies = cards.filter((c) => c.team && c.team !== myTeam && c.team !== 'Spectators').sort(bySlot)
  allies.forEach((c, i) => out.set(c.id, p.allies[i % p.allies.length]))
  enemies.forEach((c, i) => out.set(c.id, p.enemies[i % p.enemies.length]))
  return out
}

/** Text version of a slot colour: very dark ones (e.g. Ally 2's dark green) are lifted so names stay readable */
export function readable(hex: string | undefined): string | undefined {
  if (!hex || !/^#[0-9a-f]{6}$/i.test(hex)) return hex
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16))
  const lum = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255
  if (lum >= 0.38) return hex
  const t = Math.min(0.55, 0.38 - lum + 0.25)
  const mix = (c: number): number => Math.round(c + (255 - c) * t)
  return '#' + [mix(r), mix(g), mix(b)].map((c) => c.toString(16).padStart(2, '0')).join('')
}
