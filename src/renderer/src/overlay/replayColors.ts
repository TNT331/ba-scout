// Player colours in the replay overlays (kill feed, left panels): the normal team blue and red, like the top bar
import type { ReplayView } from '@shared/replay/model'

export const TEAM_COLOR: [string, string] = ['#4c8dff', '#ff5a5a']

export function playerColors(view: ReplayView | null): Map<string, string> {
  const color = new Map<string, string>()
  for (const p of view?.players || []) color.set(p.id, TEAM_COLOR[p.team])
  return color
}
