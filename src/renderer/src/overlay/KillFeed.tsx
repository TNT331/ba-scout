// Replay kill feed (right edge of the screen): "killer [unit] ⌖ [unit] victim", newest on top.
// Kills appear as the replay clock passes them, stay 15 real seconds, at most 15 at once.
// A jump in the replay clears the feed instead of flooding it with every kill in between.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { ReplayView } from '@shared/replay/model'
import { iconRatio, unitIconOf } from '@shared/replay/unitIcons'
import { playerColors } from './replayColors'
import { smoothNow } from './clockSmooth'

interface Clock {
  t: number
  exact: boolean
  speed: number
}

interface Side {
  name: string
  color: string
  icon: string | null
  unit: string
}
interface Row {
  key: string
  at: number
  killer: Side | null
  victim: Side
}

const SHOW_MS = 15_000
const FADE_MS = 1_500
const MAX_ROWS = 15
/** More replay seconds than this between two looks = a jump (skip forward or back) */
const JUMP_SEC = 12
const FADE_ANIM = `kf-in 0.25s ease-out, kf-out ${FADE_MS}ms linear ${SHOW_MS - FADE_MS}ms forwards`

/** Name in a fixed-width box: shrink to fit, then wrap to two lines */
function Name({ text, color, align }: { text: string; color: string; align: 'left' | 'right' }): React.JSX.Element {
  const ref = useRef<HTMLSpanElement>(null)
  useLayoutEffect(() => {
    const e = ref.current
    if (!e) return
    const unit = (window.innerHeight / 720) * 0.68
    const max = 190 * unit
    e.style.whiteSpace = 'nowrap'
    e.style.webkitLineClamp = '1'
    e.style.width = max + 'px'
    let f = 21
    e.style.fontSize = f * unit + 'px'
    while (e.scrollWidth > e.clientWidth && f > 16) {
      f--
      e.style.fontSize = f * unit + 'px'
    }
    if (e.scrollWidth > e.clientWidth) {
      e.style.whiteSpace = 'normal'
      e.style.webkitLineClamp = '2'
      e.style.fontSize = 16 * unit + 'px'
    }
    e.style.width = 'max-content'
  }, [text])
  return (
    <span ref={ref} className="kf-name" style={{ color, textAlign: align }}>
      {text}
    </span>
  )
}

function Icon({ side }: { side: Side }): React.JSX.Element {
  if (!side.icon) return <span className="kf-unit" style={{ color: side.color }}>{side.unit}</span>
  const w = Math.min(3, iconRatio(side.icon))
  return (
    <i
      className="kf-icon"
      title={side.unit}
      style={{ width: `calc(var(--kf-ih) * ${w})`, background: side.color, WebkitMaskImage: `url(unit-icons/${side.icon}.png)` }}
    />
  )
}

export default function KillFeed(): React.JSX.Element | null {
  const [view, setView] = useState<ReplayView | null>(null)
  const clock = useRef<{ c: Clock; at: number } | null>(null)
  const prevT = useRef<number | null>(null)
  const smooth = useRef(smoothNow())
  const [rows, setRows] = useState<Row[]>([])
  const [, tick] = useState(0)

  useEffect(() => {
    const off1 = window.BA.on('replayBar:view', (v) => {
      setView(v)
      smooth.current = smoothNow()
      prevT.current = null
      setRows([])
    })
    const off2 = window.BA.on('replayBar:clock', (c) => (clock.current = { c, at: performance.now() }))
    const id = setInterval(() => tick((n) => n + 1), 250)
    return () => {
      off1()
      off2()
      clearInterval(id)
    }
  }, [])

  // Who owns which unit, and each player's colour
  const lookup = useMemo(() => {
    const color = playerColors(view)
    const name = new Map((view?.players || []).map((p) => [p.id, p.name]))
    const units = new Map((view?.units || []).map((u) => [u.net, u]))
    const side = (net: number | null): Side | null => {
      const u = net != null ? units.get(net) : undefined
      if (!u) return null
      return { name: name.get(u.owner) || '?', color: color.get(u.owner) || '#d8dee4', icon: unitIconOf(u.unitId, u.options, u.cost), unit: u.name }
    }
    return side
  }, [view])

  // New kills since the last look
  useEffect(() => {
    if (!view || !clock.current) return
    const { c, at } = clock.current
    // Count on between readings, but never more than 1.5 s past the last one (a pause shows up a second late)
    const now = smooth.current(c, at, view.length)
    const before = prevT.current
    if (before == null) {
      prevT.current = now
      return
    }
    const d = now - before
    // A small step back is the count-on being corrected by the next reading: wait, don't show kills twice
    if (d <= 0 && d >= -(3 + c.speed)) return
    prevT.current = now
    // At high speed one clock reading moves the replay many seconds: that's play, not a skip
    if (d < 0 || d > Math.max(JUMP_SEC, c.speed * 3 + 4)) {
      setRows([])
      return
    }
    const fresh: Row[] = []
    for (const k of view.deaths) {
      if (k.t <= before) continue
      if (k.t > now) break
      const victim = lookup(k.victim)
      if (!victim) continue
      fresh.push({ key: `${k.t}-${k.victim}`, at: performance.now(), killer: lookup(k.killer), victim })
    }
    if (fresh.length) setRows((r) => [...fresh.reverse(), ...r].slice(0, MAX_ROWS))
  })

  // Drop rows after 10 real seconds
  const t = performance.now()
  const live = rows.filter((r) => t - r.at < SHOW_MS)
  if (live.length !== rows.length) queueMicrotask(() => setRows((r) => r.filter((x) => performance.now() - x.at < SHOW_MS)))
  if (!view) return null

  return (
    <div className="kf">
      {live.map((r) => {
        // The fade is a CSS animation (smooth); the row mounts when it comes in, so a fixed delay starts it on time
        return (
          <div className="kf-row" key={r.key} style={{ animation: FADE_ANIM }}>
            {r.killer ? (
              <>
                <Name text={r.killer.name} color={r.killer.color} align="right" />
                <Icon side={r.killer} />
              </>
            ) : null}
            <svg className="kf-x" viewBox="0 0 24 24" aria-hidden>
              <circle cx="12" cy="12" r="7" fill="none" stroke="#e9eef2" strokeWidth="2" />
              <path d="M12 2v6M12 16v6M2 12h6M16 12h6" stroke="#e9eef2" strokeWidth="2" />
            </svg>
            <Icon side={r.victim} />
            <Name text={r.victim.name} color={r.victim.color} align="left" />
          </div>
        )
      })}
    </div>
  )
}
