// Replay scoreboard over the game (test). Score in the middle; Zones and Destroyed bars grow out from the centre.
// Drawn on a 1000 x 140 box that scales to the window (the window's size follows the screen height).
import { useEffect, useMemo, useRef, useState } from 'react'
import type { ReplayView } from '@shared/replay/model'
import { KILL_STEP, PHASE_SEC, phaseOf, replayAt, scoreAt, surrenderedTeam } from '@shared/replay/model'
import { ZONE_STEP } from '@shared/replay/stream'
import { setLang, t, tf } from '../lib/i18n'
import { smoothNow } from './clockSmooth'
import flagUs from '../assets/game/flag-us.png'
import flagRu from '../assets/game/flag-ru.png'

type Clock = { t: number; exact: boolean; speed: number }

const BLUE = '#4c8dff'
const RED = '#ff5a5a'
const COLOR = [BLUE, RED]
/** Bar length for 3 steps, each side */
const BAR = 320

const mmss = (s: number): string => {
  const v = Math.max(0, Math.floor(s))
  const h = Math.floor(v / 3600)
  const m = Math.floor((v % 3600) / 60)
  const sec = String(v % 60).padStart(2, '0')
  return h ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${String(m).padStart(2, '0')}:${sec}`
}
const k = (v: number): string => (v >= 1000 ? (v / 1000).toFixed(1) + 'k' : String(Math.round(v)))

/**
 * Contested bar: Alpha's share fills from the left in blue, Bravo's from the right in red; they meet where the
 * split is. A tick marks the middle (even). Numbers at both ends.
 */
function Tug({ x, w, label, a, b, fmt }: { x: number; w: number; label: string; a: number; b: number; fmt: (v: number) => string }): React.JSX.Element {
  const share = a + b > 0 ? a / (a + b) : 0.5
  const bx = x + 40
  const bw = w - 80
  const split = bx + bw * share
  return (
    <g>
      <text x={x + w / 2} y={70} textAnchor="middle" fontSize={9} letterSpacing={1} fill="#b3bccb">
        {label}
      </text>
      <text x={x + 34} y={85.5} textAnchor="end" fontSize={13} fontWeight={700} fill={a >= b ? '#cfe0ff' : '#8fa6c8'}>
        {fmt(a)}
      </text>
      <text x={x + w - 34} y={85.5} textAnchor="start" fontSize={13} fontWeight={700} fill={b >= a ? '#ffd6d6' : '#c89a9a'}>
        {fmt(b)}
      </text>
      <rect x={bx} y={79} width={bw} height={4} rx={1} fill="#1a212c" />
      <rect className="rb-tug" x={bx} y={79} width={Math.max(0, split - bx)} height={4} fill={BLUE} />
      <rect className="rb-tug" x={split} y={79} width={Math.max(0, bx + bw - split)} height={4} fill={RED} />
      <line x1={bx + bw / 2} x2={bx + bw / 2} y1={76} y2={86} stroke="#7c8697" strokeWidth={1} />
      <rect className="rb-tug" x={split - 1} y={76} width={2} height={10} fill="#fff" />
    </g>
  )
}

/**
 * One side of a row: grows from the centre outward; ticks mark the 3 steps.
 * The fill glides between readings; with fx, arrows run the way it moves (< or >), with a bright edge;
 * emptying also leaves a fading trail of what was lost.
 */
function Half(props: { team: 0 | 1; y: number; share: number; fx?: boolean; trail?: boolean }): React.JSX.Element {
  const { team, y, fx } = props
  // The fading trail of what was lost: zone bars (with fx) and the Destroyed bar
  const fade = fx || props.trail
  const share = Math.max(0, Math.min(1, props.share))
  const prev = useRef(share)
  const [trend, setTrend] = useState<-1 | 0 | 1>(0)
  const [trail, setTrail] = useState<{ from: number; key: number } | null>(null)
  useEffect(() => {
    const was = prev.current
    prev.current = share
    if (share > was + 0.0005) setTrend(1)
    else if (share < was - 0.0005) {
      setTrend(-1)
      // A big drop is a phase reset or a skip: no trail for that
      if (was - share < 0.5) setTrail({ from: was, key: Date.now() })
    } else setTrend(0)
  }, [share])
  useEffect(() => {
    if (!trail) return
    const id = setTimeout(() => setTrail(null), 1200)
    return () => clearTimeout(id)
  }, [trail])
  const left = team === 0
  const x0 = left ? 460 - BAR : 540
  const origin = `${left ? 460 : 540}px ${y}px`
  const grow = { transform: `scaleX(${share})`, transformOrigin: origin }
  const edgeX = left ? 460 - BAR * share : 540 + BAR * share
  const id = `rbc${team}${y}`
  return (
    <g>
      <rect x={x0} y={y} width={BAR} height={10} fill="#141b26" />
      {fade && trail && (
        <rect key={trail.key} className="rb-trail" x={left ? 460 - BAR * trail.from : 540} y={y} width={BAR * trail.from} height={10} fill="#ffffff" />
      )}
      <clipPath id={id}>
        <rect className="rb-grow" x={x0} y={y} width={BAR} height={10} style={grow} />
      </clipPath>
      <g clipPath={`url(#${id})`}>
        <rect x={x0} y={y} width={BAR} height={10} fill={`url(#rb${team})`} />
        {fx && trend !== 0 && (
          // Arrows run the way the bar moves: Alpha grows to the left, Bravo to the right; emptying runs back to the centre
          <Arrows x0={x0} y={y} dir={(trend === 1) === left ? 'L' : 'R'} />
        )}
      </g>
      {fx && share > 0 && trend !== 0 && (
        <rect
          className={trend === 1 ? 'rb-edge up' : 'rb-edge down'}
          x={edgeX - 1.5}
          y={y - 2}
          width={3}
          height={14}
          fill={trend === 1 ? '#ffffff' : '#ff8a8a'}
        />
      )}
      {[1, 2].map((i) => {
        const x = left ? 460 - (BAR * i) / 3 : 540 + (BAR * i) / 3
        return <line key={i} x1={x} y1={y} x2={x} y2={y + 10} stroke="#0e1420" strokeWidth={2} />
      })}
    </g>
  )
}

/** A row of < or > across a bar, sliding the way they point */
function Arrows({ x0, y, dir }: { x0: number; y: number; dir: 'L' | 'R' }): React.JSX.Element {
  const d = dir === 'L' ? 'l-3.5 3.5 l3.5 3.5' : 'l3.5 3.5 l-3.5 3.5'
  const n = BAR / 10 + 2
  return (
    <g className={'rb-run ' + dir} opacity={0.55}>
      {Array.from({ length: n }, (_, i) => (
        <path
          key={i}
          d={`M${x0 - 10 + i * 10 + (dir === 'L' ? 6.5 : 3.5)} ${y + 1.5} ${d}`}
          fill="none"
          stroke="#ffffff"
          strokeWidth={2}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      ))}
    </g>
  )
}

export default function ReplayBar(): React.JSX.Element | null {
  const [view, setView] = useState<ReplayView | null>(null)
  const [clock, setClock] = useState<{ c: Clock; at: number } | null>(null)
  const smooth = useRef(smoothNow())
  const [, tick] = useState(0)

  useEffect(() => {
    void window.BA.getConfig().then((c) => setLang(c?.language))
    const off1 = window.BA.on('replayBar:view', (v) => {
      smooth.current = smoothNow()
      setView(v)
    })
    const off2 = window.BA.on('replayBar:clock', (c) => setClock({ c, at: performance.now() }))
    // Count on smoothly between readings
    const id = setInterval(() => tick((n) => n + 1), 250)
    return () => {
      off1()
      off2()
      clearInterval(id)
    }
  }, [])

  // Count on between readings; small corrections back are waited out, not shown (see clockSmooth)
  const now = view && clock ? smooth.current(clock.c, clock.at, view.length) : 0
  const sec = Math.floor(now)
  // Units alive and their value, per team (worked out once a second)
  const units = useMemo(() => {
    const out = [
      { alive: 0, value: 0 },
      { alive: 0, value: 0 }
    ]
    if (!view) return out
    const at = replayAt(view, sec)
    for (const p of view.players) {
      const a = at.get(p.id)
      if (!a) continue
      out[p.team].alive += a.alive
      out[p.team].value += a.aliveValue
    }
    return out
  }, [view, sec])
  const flags = useMemo(() => {
    const of = (team: 0 | 1): string | null => {
      const c = view?.players.find((p) => p.team === team && p.country)?.country
      return c === 'US' ? flagUs : c === 'RU' ? flagRu : null
    }
    return [of(0), of(1)]
  }, [view])

  if (!view) return null
  const s = scoreAt(view, now)
  const phase = phaseOf(view, now)
  const over = now >= view.length - 1
  // Time left in this phase (or in deployment)
  const phaseEnd = phase == null ? view.deployment : view.deployment + (phase + 1) * PHASE_SEC
  const phaseStart = phase == null ? 0 : phaseEnd - PHASE_SEC
  const left = Math.max(0, Math.min(phaseEnd, view.length) - now)
  const done = Math.max(0, Math.min(1, (now - phaseStart) / (phaseEnd - phaseStart || 1)))
  const gaveUp = surrenderedTeam(view)
  const status = over
    ? gaveUp != null
      ? tf('{team} surrendered', { team: gaveUp === 0 ? 'Alpha' : 'Bravo' })
      : t('Final')
    : phase == null && now < view.deployment
      ? `${t('Deployment')} · ${mmss(left)} ${t('left')}`
      : `${t(`Phase ${(phase ?? 0) + 1}`)} · ${mmss(left)} ${t('left')}`
  const diff = s.destroyed[0] - s.destroyed[1]
  const zone = (team: 0 | 1): number => (s.zones?.[team] ?? 0) / (ZONE_STEP * 3)
  const kill = (team: 0 | 1): number => Math.max(0, team === 0 ? diff : -diff) / (KILL_STEP * 3)

  const side = (team: 0 | 1): React.JSX.Element => {
    const flip = team === 1
    const c = COLOR[team]
    const name = team === 0 ? 'ALPHA' : 'BRAVO'
    const pend = s.pending[team]
    const lead = team === 0 ? diff : -diff
    return (
      <g>
        {flags[team] && <image href={flags[team] as string} x={flip ? 604 : 352} y={14} width={44} height={28} />}
        <text x={flip ? 660 : 340} y={34} textAnchor={flip ? 'start' : 'end'} fontSize={18} fontWeight={800} letterSpacing={1.5} fill={c}>
          {name}
        </text>
        {/* Points this phase gives if it ended now (fixed width, so nothing moves) */}
        <rect x={flip ? 872 : 40} y={62} width={88} height={30} rx={15} fill={pend ? c : 'none'} fillOpacity={pend ? 0.18 : 0} stroke={pend ? c : '#3a4352'} />
        <text x={flip ? 916 : 84} y={83} textAnchor="middle" fontSize={17} fontWeight={800} fill={pend ? '#eef3ff' : '#7c8697'}>
          +{pend}
        </text>

        <Half team={team} y={105} share={zone(team)} fx />
        <Half team={team} y={125} share={kill(team)} trail />
        <g fontSize={11} textAnchor={flip ? 'start' : 'end'}>
          <text x={flip ? 868 : 132} y={115} fill={s.zones?.[team] ? '#cfd6e2' : '#7c8697'}>
            {Math.round(s.zones?.[team] ?? 0)}
          </text>
          <text x={flip ? 868 : 132} y={135} fill={lead > 0 ? '#cfd6e2' : '#7c8697'}>
            {lead > 0 ? '+' + k(lead) : '—'}
          </text>
        </g>
      </g>
    )
  }

  return (
    <div className="rb-wrap">
      {/* Dark backdrop over the game's own top bar (which sits under the middle of this window); its edges fade out */}
      <div className="rb-back" />
    <svg className="rb" viewBox="0 0 1000 140" preserveAspectRatio="xMidYMin meet">
      <defs>
        <linearGradient id="rbBg" x1="0" x2="1">
          {/* Dark over the middle, where the game's own top bar is; fades out toward both ends */}
          <stop offset="0" stopColor="#0b1018" stopOpacity={0} />
          <stop offset="0.04" stopColor="#0b1018" stopOpacity={0.8} />
          <stop offset="0.09" stopColor="#0d131d" stopOpacity={0.96} />
          <stop offset="0.91" stopColor="#0d131d" stopOpacity={0.96} />
          <stop offset="0.96" stopColor="#0b1018" stopOpacity={0.8} />
          <stop offset="1" stopColor="#0b1018" stopOpacity={0} />
        </linearGradient>
        {/* ...and toward the bottom edge */}
        <linearGradient id="rbFadeV" x1="0" x2="0" y1="0" y2="1">
          <stop offset="0.72" stopColor="#fff" stopOpacity={1} />
          <stop offset="1" stopColor="#fff" stopOpacity={0} />
        </linearGradient>
        <mask id="rbFade" maskContentUnits="userSpaceOnUse">
          <rect width={1000} height={140} fill="url(#rbFadeV)" />
        </mask>
        <linearGradient id="rb0" x1="1" x2="0">
          <stop offset="0" stopColor={BLUE} />
          <stop offset="1" stopColor="#9cc0ff" />
        </linearGradient>
        <linearGradient id="rb1" x1="0" x2="1">
          <stop offset="0" stopColor={RED} />
          <stop offset="1" stopColor="#ffa3a3" />
        </linearGradient>
      </defs>
      {/* Middle: score, then replay clock and phase time left */}
      <path d="M410 0 H590 L572 62 H428 Z" fill="#070a10" />
      <text x={470} y={50} textAnchor="end" fontSize={46} fontWeight={800} fill={BLUE}>
        {s.score[0]}
      </text>
      <text x={500} y={46} textAnchor="middle" fontSize={30} fill="#7c8697">
        :
      </text>
      <text x={530} y={50} textAnchor="start" fontSize={46} fontWeight={800} fill={RED}>
        {s.score[1]}
      </text>
      {side(0)}
      {side(1)}
      {/* Contested bars where the "on map" text was: units on the left, value on the right */}
      <Tug x={130} w={260} label={t('UNITS ON MAP')} a={units[0].alive} b={units[1].alive} fmt={String} />
      <Tug x={610} w={260} label={t('VALUE ON MAP')} a={units[0].value} b={units[1].value} fmt={k} />
      <text x={500} y={81} textAnchor="middle" fontSize={13} fill="#cfd6e2">
        <tspan fontWeight={800} fill="#fff">
          {mmss(now)}
          {clock && !clock.c.exact ? '~' : ''}
        </tspan>
        <tspan fill="#7c8697"> | </tspan>
        {status}
      </text>
      <rect x={430} y={89} width={140} height={3} fill="#232b38" />
      <rect x={430} y={89} width={140 * done} height={3} fill="#cfd6e2" />
      <g fontSize={11} fill="#b3bccb" textAnchor="middle">
        <text x={500} y={114}>{t('ZONES')}</text>
        <text x={500} y={134}>{t('DESTROYED')}</text>
      </g>
      <text x={500} y={101} textAnchor="middle" fontSize={9} fill="#7c8697">
        +{s.worth || 1} {t('per step')}
      </text>
    </svg>
    </div>
  )
}
