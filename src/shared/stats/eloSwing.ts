// What a ranked match would do to each player's ELO, checked against ~3,700 real 5v5 games:
// win  = 64 × (1 − E), E = 1 / (1 + 10^((enemy team's average − you) / 400))   (77% within 1 point)
// loss = 64 × E', where E' is against the enemy average after their win is added (they're rated first)  (66% within 1, 85% within 2)
// Big underdogs (winners 300+ above) tend to lose a little less than this; some games are scaled for reasons not in the data.

const K = 64
const expect = (me: number, opp: number): number => 1 / (1 + 10 ** ((opp - me) / 400))
const mean = (a: number[]): number => a.reduce((s, x) => s + x, 0) / a.length

export interface Swing {
  win: number
  loss: number
}

/** Each player's predicted ELO change, by id; null when a team has no known ELO */
export function eloSwings(teams: [{ id: string; elo: number | null }[], { id: string; elo: number | null }[]]): Map<string, Swing> {
  const out = new Map<string, Swing>()
  const known = teams.map((t) => t.map((p) => p.elo).filter((x): x is number => typeof x === 'number' && x > 0))
  if (!known[0].length || !known[1].length) return out
  const avg = known.map(mean)
  for (const i of [0, 1] as const) {
    const me = teams[i]
    const oppAvg = avg[1 - i]
    // If the enemy wins, their average goes up by their own average gain first
    const oppGain = mean(known[1 - i].map((r) => K * (1 - expect(r, avg[i]))))
    for (const p of me) {
      if (typeof p.elo !== 'number' || p.elo <= 0) continue
      out.set(p.id, { win: Math.round(K * (1 - expect(p.elo, oppAvg))), loss: Math.round(K * expect(p.elo, oppAvg + oppGain)) })
    }
  }
  return out
}
