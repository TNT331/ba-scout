// End-of-game graphs for a replay: one number over time, by team or by player, picked from two drop-downs.
// The graph is also the replay's time line: click or drag on it to move the scoreboard and tables to that moment.
import { useEffect, useMemo, useRef, useState } from 'react'
import type { ReplayView } from '@shared/replay/model'
import { PHASE_SEC, scoreAt, replayStart } from '@shared/replay/model'
import { ZONE_STEP } from '@shared/replay/stream'
import { GRAPH_METRICS, graphSeries, type GraphMetric } from '@shared/replay/graphs'
import { t } from '../lib/i18n'

// Team-only graphs from the recording's scoreboard (the game keeps these per team, not per player)
const TEAM_METRICS = ['score', 'zones'] as const
type TeamMetric = (typeof TEAM_METRICS)[number]
type Metric = GraphMetric | TeamMetric
const isTeamMetric = (m: Metric): m is TeamMetric => (TEAM_METRICS as readonly string[]).includes(m)

const METRIC_LABEL: Record<Metric, string> = {
  score: 'Match points',
  zones: 'Capture zones',
  armyValue: 'Army value (on the map)',
  units: 'Units on the map',
  spent: 'Points spent',
  destroyed: 'Value destroyed',
  lostValue: 'Value lost',
  kills: 'Kills'
}
const METRIC_HINT: Record<Metric, string> = {
  score: 'Points so far, including what the current phase would give if it ended now',
  zones: 'Zone bar steps this phase (0 to 3); it resets at each phase end',
  armyValue: 'Cost of their units on the map at that moment, loadouts included',
  units: 'How many of their units were on the map at that moment',
  spent: 'Total cost of everything deployed so far',
  destroyed: 'Total cost of enemy units they destroyed so far',
  lostValue: 'Total cost of their units destroyed so far',
  kills: 'Enemy units destroyed so far'
}
// Team colours (blue / red) and five shades each for players
const TEAM_COL = ['#4c8dff', '#ff5a5a']
const PLAYER_COL = [
  ['#4c8dff', '#38c6f4', '#7a6bff', '#2fd3a6', '#a9c8ff'],
  ['#ff5a5a', '#ff9b3d', '#ff5fb0', '#f2d24b', '#ffb3a8']
]

const k = (v: number): string => (Math.abs(v) >= 10000 ? Math.round(v / 1000) + 'k' : Math.abs(v) >= 1000 ? (v / 1000).toFixed(1) + 'k' : String(Math.round(v)))
const clock = (s: number): string => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`

interface Line {
  key: string
  name: string
  color: string
  values: number[]
}

export function ReplayGraphs({ r, time, onTime }: { r: ReplayView; time: number; onTime: (t: number) => void }): React.JSX.Element {
  const [metric, setMetric] = useState<Metric>('armyValue')
  const [by, setBy] = useState<'teams' | 'players'>('teams')
  const [muted, setMuted] = useState<Set<string>>(new Set())
  const [hover, setHover] = useState<number | null>(null)
  const [w, setW] = useState(900)
  const box = useRef<HTMLDivElement>(null)
  const drag = useRef(false)
  useEffect(() => {
    const el = box.current
    if (!el) return
    const ro = new ResizeObserver(() => setW(Math.max(300, el.clientWidth)))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const series = useMemo(() => graphSeries(r), [r])
  const hasBoard = !!r.scoreboard
  const teamOnly = isTeamMetric(metric)
  const view = teamOnly ? 'teams' : by
  const teamSeries = useMemo(() => {
    if (!hasBoard) return null
    const sc: [number[], number[]] = [[], []]
    const zn: [number[], number[]] = [[], []]
    for (const tt of series.times) {
      const a = scoreAt(r, tt)
      for (const i of [0, 1]) {
        // The last sample is the final result (a surrender ends the match without scoring the phase)
        sc[i].push(tt >= r.length && r.score ? r.score[i] : a.score[i] + a.pending[i])
        zn[i].push(a.zones ? Math.min(3, a.zones[i] / ZONE_STEP) : 0)
      }
    }
    return { score: sc, zones: zn }
  }, [hasBoard, r, series])
  const lines: Line[] = useMemo(() => {
    if (isTeamMetric(metric))
      return [0, 1].map((tm) => ({ key: 'team' + tm, name: tm ? 'Bravo' : 'Alpha', color: TEAM_COL[tm], values: teamSeries?.[metric][tm] || [] }))
    const m = metric
    if (view === 'teams')
      return [0, 1].map((tm) => {
        const ids = r.players.filter((p) => p.team === tm).map((p) => p.id)
        return {
          key: 'team' + tm,
          name: tm ? 'Bravo' : 'Alpha',
          color: TEAM_COL[tm],
          values: series.times.map((_, i) => ids.reduce((s, id) => s + (series.players.get(id)?.[m][i] || 0), 0))
        }
      })
    const n = [0, 0]
    return r.players.map((p) => ({
      key: p.id,
      name: p.name,
      color: PLAYER_COL[p.team][n[p.team]++ % 5],
      values: series.players.get(p.id)?.[m] || []
    }))
  }, [view, metric, r, series, teamSeries])

  const H = 240
  const pad = { l: 44, r: 12, t: 10, b: 22 }
  const iw = w - pad.l - pad.r
  const ih = H - pad.t - pad.b
  const shown = lines.filter((l) => !muted.has(l.key))
  const max = metric === 'zones' ? 3 : Math.max(1, ...shown.flatMap((l) => l.values))
  const fmt = (v: number): string => (metric === 'zones' ? (Math.round(v * 10) / 10).toString() : k(v))
  const ticks = niceTicks(max)
  const top = ticks[ticks.length - 1] || max
  const s0 = replayStart(r)
  const span = Math.max(1, r.length - s0)
  const x = (s: number): number => pad.l + ((Math.max(s0, s) - s0) / span) * iw
  const y = (v: number): number => pad.t + ih - (v / top) * ih
  const path = (vals: number[]): string => vals.map((v, i) => `${i ? 'L' : 'M'}${x(series.times[i]).toFixed(1)},${y(v).toFixed(1)}`).join('')
  const idxAt = (s: number): number => {
    let i = 0
    while (i < series.times.length - 1 && series.times[i + 1] <= s) i++
    return i
  }
  const timeOf = (e: React.PointerEvent<SVGSVGElement>): number => {
    const rect = e.currentTarget.getBoundingClientRect()
    const px = ((e.clientX - rect.left) / rect.width) * w
    return Math.max(s0, Math.min(r.length, Math.round(s0 + ((px - pad.l) / iw) * span)))
  }
  const phases = [1, 2].map((n) => r.deployment + n * PHASE_SEC).filter((s) => s < r.length)
  const hi = hover != null ? idxAt(hover) : idxAt(time)
  const readAt = hover ?? time

  return (
    <div className="rg">
      <div className="rg-head">
        <select value={metric} onChange={(e) => setMetric(e.target.value as Metric)} aria-label={t('Graph')} title={t(METRIC_HINT[metric])}>
          {[...GRAPH_METRICS, ...(hasBoard ? TEAM_METRICS : [])].map((m) => (
            <option key={m} value={m}>{t(METRIC_LABEL[m])}</option>
          ))}
        </select>
        <select value={view} disabled={teamOnly} onChange={(e) => setBy(e.target.value as 'teams' | 'players')} aria-label={t('Show')}>
          <option value="teams">{t('Teams')}</option>
          <option value="players">{t('Players')}</option>
        </select>
        <span className="rg-time" title={hover != null ? t('Under the pointer') : t('Replay time')}>{clock(readAt)}</span>
      </div>
      {/* Legend: one column per team, highest first, values at the hovered time (or the replay time). Click a name to hide or show its line */}
      <div className="rg-legend">
        <div className="rg-cols">
          {[0, 1].map((tm) => {
            const mine = lines
              .map((l, i) => ({ l, tm: view === 'teams' ? i : r.players.find((p) => p.id === l.key)?.team }))
              .filter((x) => x.tm === tm)
              .sort((a, b) => (b.l.values[hi] || 0) - (a.l.values[hi] || 0))
            return (
              <div key={tm} className={'rg-col ' + (tm ? 'b' : 'a')}>
                {view === 'players' && <div className="rg-col-h">{tm ? 'Bravo' : 'Alpha'}</div>}
                {mine.map(({ l }) => (
                  <button key={l.key} className={'rg-key' + (muted.has(l.key) ? ' off' : '')} onClick={() => setMuted((m) => { const n = new Set(m); if (n.has(l.key)) n.delete(l.key); else n.add(l.key); return n })} title={t('Click to hide or show this line')}>
                    <i style={{ background: l.color }} />
                    <span>{l.name}</span>
                    <b>{fmt(l.values[hi] || 0)}</b>
                  </button>
                ))}
              </div>
            )
          })}
        </div>
      </div>
      <div className="rg-chart" ref={box}>
        <svg
          width={w}
          height={H}
          viewBox={`0 0 ${w} ${H}`}
          onPointerDown={(e) => {
            drag.current = true
            e.currentTarget.setPointerCapture(e.pointerId)
            onTime(timeOf(e))
          }}
          onPointerMove={(e) => {
            const s = timeOf(e)
            setHover(s)
            if (drag.current) onTime(s)
          }}
          onPointerUp={() => (drag.current = false)}
          onPointerLeave={() => setHover(null)}
        >
          {ticks.map((v) => (
            <g key={v}>
              <line className="rg-grid" x1={pad.l} x2={w - pad.r} y1={y(v)} y2={y(v)} />
              <text className="rg-ylab" x={pad.l - 6} y={y(v) + 4} textAnchor="end">{fmt(v)}</text>
            </g>
          ))}
          {/* Deployment ends, then the phases (15 min of match time each) */}
          {[r.deployment, ...phases].map((s, i) => (
            <g key={s}>
              <line className="rg-phase" x1={x(s)} x2={x(s)} y1={pad.t} y2={pad.t + ih} />
              <text className="rg-plab" x={x(s) + 4} y={pad.t + 10}>{t(['Phase 1', 'Phase 2', 'Phase 3'][i])}</text>
            </g>
          ))}
          {[s0, ...Array.from({ length: Math.floor(r.length / 300) + 1 }, (_, i) => i * 300).filter((s) => x(s) - x(s0) > 34)].map((s) => (
            <text key={s} className="rg-xlab" x={x(s)} y={H - 6} textAnchor={s === s0 ? 'start' : 'middle'}>{clock(s)}</text>
          ))}
          {shown.map((l) => (
            <path key={l.key} d={path(l.values)} stroke={l.color} className={'rg-line' + (view === 'teams' ? ' thick' : '')} />
          ))}
          {/* Time now (scoreboard and tables) and, while hovering, the time under the pointer */}
          <line className="rg-now" x1={x(time)} x2={x(time)} y1={pad.t} y2={pad.t + ih} />
          {hover != null && <line className="rg-hover" x1={x(hover)} x2={x(hover)} y1={pad.t} y2={pad.t + ih} />}
          {shown.map((l) => (
            <circle key={l.key} cx={x(series.times[hi])} cy={y(l.values[hi] || 0)} r={3} fill={l.color} />
          ))}
        </svg>
      </div>
    </div>
  )
}

/** 4–5 round gridline values from 0 up to at least `max` */
function niceTicks(max: number): number[] {
  const raw = max / 4
  const mag = Math.pow(10, Math.floor(Math.log10(raw)))
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) || raw
  const out: number[] = []
  for (let v = 0; v <= max + step * 0.999; v += step) out.push(Math.round(v * 100) / 100)
  return out
}
