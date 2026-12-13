// Replay scoreboard over the game (test). Alpha on the left, Bravo on the right, score in the middle.
// Drawn on a 1000 x 150 box that scales to the window (the window's size follows the screen height).
import { useEffect, useState } from 'react'
import type { ReplayView } from '@shared/replay/model'
import { KILL_STEP, phaseOf, scoreAt } from '@shared/replay/model'
import { ZONE_STEP } from '@shared/replay/stream'
import { setLang, t } from '../lib/i18n'

type Clock = { t: number; exact: boolean; speed: number }

const BLUE = '#4c8dff'
const RED = '#ff5a5a'

const mmss = (s: number): string => {
  const v = Math.max(0, Math.floor(s))
  const h = Math.floor(v / 3600)
  const m = Math.floor((v % 3600) / 60)
  const sec = String(v % 60).padStart(2, '0')
  return h ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${String(m).padStart(2, '0')}:${sec}`
}

/** Three steps of one row; fill 0..3 (2.5 = two full, the third half). Mirrored for Bravo. */
function Steps(props: { x: number; y: number; fill: number; worth: number; color: string; flip: boolean }): React.JSX.Element {
  const { x, y, fill, worth, color, flip } = props
  const w = 66
  const gap = 4
  return (
    <g>
      {[0, 1, 2].map((i) => {
        const sx = flip ? x - (i + 1) * w - i * gap : x + i * (w + gap)
        const f = Math.max(0, Math.min(1, fill - i))
        return (
          <g key={i}>
            <rect x={sx} y={y} width={w} height={26} rx={2} fill="#0b0f15" stroke="#2c3442" strokeWidth={1} />
            {f > 0 && <rect x={flip ? sx + w * (1 - f) : sx} y={y} width={w * f} height={26} rx={2} fill={color} opacity={f >= 1 ? 0.95 : 0.55} />}
            <text x={sx + w / 2} y={y + 18} textAnchor="middle" fontSize={14} fontWeight={700} fill={f >= 1 ? '#fff' : '#8d97a8'}>
              +{worth || 1}
            </text>
          </g>
        )
      })}
    </g>
  )
}

export default function ReplayBar(): React.JSX.Element | null {
  const [view, setView] = useState<ReplayView | null>(null)
  const [clock, setClock] = useState<{ c: Clock; at: number } | null>(null)
  const [, tick] = useState(0)

  useEffect(() => {
    void window.BA.getConfig().then((c) => setLang(c?.language))
    const off1 = window.BA.on('replayBar:view', (v) => setView(v))
    const off2 = window.BA.on('replayBar:clock', (c) => setClock({ c, at: performance.now() }))
    // Count on smoothly between readings
    const id = setInterval(() => tick((n) => n + 1), 250)
    return () => {
      off1()
      off2()
      clearInterval(id)
    }
  }, [])

  if (!view) return null
  const now = clock ? Math.min(view.length, clock.c.t + ((performance.now() - clock.at) / 1000) * clock.c.speed) : 0
  const s = scoreAt(view, now)
  const phase = phaseOf(view, now)
  const over = now >= view.length - 1
  const worth = s.worth || 1
  // Zone bars: 200 per step; destruction: 1,000 more than the other team per step
  const zoneFill = (v: number | undefined): number => (v == null ? 0 : v / ZONE_STEP)
  const diff = s.destroyed[0] - s.destroyed[1]
  const killFill: [number, number] = [Math.max(0, diff) / KILL_STEP, Math.max(0, -diff) / KILL_STEP]
  const status = over
    ? t('Final')
    : phase == null
      ? t('Deployment')
      : t(`Phase ${phase + 1}`)
  const k = (v: number): string => (v >= 1000 ? (v / 1000).toFixed(1) + 'k' : String(Math.round(v)))

  const side = (team: 0 | 1): React.JSX.Element => {
    const flip = team === 1
    const color = team === 0 ? BLUE : RED
    const edge = flip ? 988 : 12
    const anchor = flip ? 'end' : 'start'
    const stepsX = flip ? 912 : 88
    const boxX = flip ? 618 : 312
    return (
      <g>
        <text x={edge} y={28} textAnchor={anchor} fontSize={16} fontWeight={800} letterSpacing={1} fill={color}>
          {team === 0 ? 'ALPHA' : 'BRAVO'}
        </text>
        <text x={flip ? 912 : 88} y={28} textAnchor={anchor} fontSize={12} fill="#8d97a8">
          {t('Destroyed')} {k(s.destroyed[team])}
        </text>
        <text x={edge} y={60} textAnchor={anchor} fontSize={12} fontWeight={600} fill="#aab3c2">
          {t('Zones')}
        </text>
        <text x={edge} y={96} textAnchor={anchor} fontSize={12} fontWeight={600} fill="#aab3c2">
          {t('Kills')}
        </text>
        <Steps x={stepsX} y={42} fill={zoneFill(s.zones?.[team])} worth={worth} color={color} flip={flip} />
        <Steps x={stepsX} y={78} fill={killFill[team]} worth={worth} color={color} flip={flip} />
        {/* Points this phase gives so far (fixed width, so nothing moves when it changes) */}
        <rect x={boxX} y={42} width={70} height={62} rx={3} fill="#0b0f15" stroke={color} strokeOpacity={0.5} />
        <text x={boxX + 35} y={84} textAnchor="middle" fontSize={26} fontWeight={800} fill={s.pending[team] ? color : '#5d6675'}>
          +{s.pending[team]}
        </text>
      </g>
    )
  }

  return (
    <svg className="rb" viewBox="0 0 1000 150" preserveAspectRatio="xMidYMin meet" width="100%" height="100%">
      <defs>
        <linearGradient id="rbEdge" x1="0" x2="1">
          <stop offset="0" stopColor={BLUE} />
          <stop offset="0.5" stopColor="#2c3442" />
          <stop offset="1" stopColor={RED} />
        </linearGradient>
      </defs>
      <path d="M0 0 H1000 V134 Q1000 146 988 146 H12 Q0 146 0 134 Z" fill="#121821" fillOpacity={0.94} />
      <rect x={0} y={143} width={1000} height={3} fill="url(#rbEdge)" />
      {side(0)}
      {side(1)}
      {/* Middle: phase and clock, score */}
      <rect x={392} y={0} width={216} height={124} fill="#0b0f15" />
      <text x={500} y={26} textAnchor="middle" fontSize={14} fontWeight={600} fill="#cfd6e2">
        {status} · {mmss(now)}
        {clock && !clock.c.exact ? ' ~' : ''}
      </text>
      <text x={470} y={92} textAnchor="end" fontSize={52} fontWeight={800} fill={BLUE}>
        {s.score[0]}
      </text>
      <text x={500} y={88} textAnchor="middle" fontSize={40} fontWeight={800} fill="#cfd6e2">
        :
      </text>
      <text x={530} y={92} textAnchor="start" fontSize={52} fontWeight={800} fill={RED}>
        {s.score[1]}
      </text>
      <text x={500} y={116} textAnchor="middle" fontSize={11} fill="#6d7686">
        BA Scout · {t('replay test')}
      </text>
    </svg>
  )
}
