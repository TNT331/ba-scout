// Player colours in the replay overlays (kill feed, left panels): team shades by player order.
// Placeholders until the game's own player colours are known.
import type { ReplayView } from '@shared/replay/model'

export const PALETTE: [string[], string[]] = [
  ['#5aa9ff', '#7fd0ff', '#4f7dff', '#9bb8ff', '#56d6e0'],
  ['#ff5b4f', '#ff8f45', '#ff5c8a', '#e86a52', '#ffb347']
]

export function playerColors(view: ReplayView | null): Map<string, string> {
  const color = new Map<string, string>()
  const order = [0, 0]
  for (const p of view?.players || []) color.set(p.id, PALETTE[p.team][order[p.team]++ % 5])
  return color
}
