// Replay time shown in the overlays: never steps back a little (a correction from the next clock reading is
// waited out instead of shown), but a real jump back (a skip back) goes through at once.
export type Clock = { t: number; exact: boolean; speed: number }

export function smoothNow(): (c: Clock, at: number, length: number) => number {
  let shown: number | null = null
  return (c, at, length) => {
    // Count on between readings, at most 1.5 s past the last one (a pause shows up a second late)
    const raw = Math.min(length, c.t + (Math.min(1500, performance.now() - at) / 1000) * c.speed)
    if (shown == null || raw >= shown || raw < shown - (2 + 2 * c.speed)) shown = raw
    return shown
  }
}
