// Replay panels on the left (like StarCraft 2's top-left panel): Overview at the start; number keys switch.
// 1 hides, 2 Overview, 3 Units, 4 Lost, 5 Kills. Lists go from most to least.
// Worked out from the replay file at the second the replay clock shows.
import { useEffect, useMemo, useRef, useState } from 'react'
import type { ReplayView } from '@shared/replay/model'
import { iconRatio, unitIconOf } from '@shared/replay/unitIcons'
import { setLang, t } from '../lib/i18n'
import { playerColors } from './replayColors'
import { smoothNow } from './clockSmooth'

type Clock = { t: number; exact: boolean; speed: number }
export type PanelId = 0 | 2 | 3 | 4 | 5

export const PANELS: { key: PanelId; name: string }[] = [
  { key: 2, name: 'Overview' },
  { key: 3, name: 'Units' },
  { key: 4, name: 'Lost' },
  { key: 5, name: 'Kills' }
]

const k = (v: number): string => (v >= 1000 ? (v / 1000).toFixed(1) + 'k' : String(Math.round(v)))

interface Stack {
  key: string
  icon: string | null
  name: string
  n: number
}
interface Row {
  id: string
  name: string
  team: 0 | 1
  alive: number
  value: number
  kills: number
  lost: number
  /** Units on the map / lost / killed, grouped by icon, most first */
  units: Stack[]
  lostUnits: Stack[]
  killed: Stack[]
}

function stacks(list: { unitId: number; options: number[]; cost: number; name: string }[]): Stack[] {
  const m = new Map<string, Stack>()
  for (const u of list) {
    const icon = unitIconOf(u.unitId, u.options, u.cost)
    const key = icon || u.name
    const s = m.get(key)
    if (s) s.n++
    else m.set(key, { key, icon, name: u.name, n: 1 })
  }
  return [...m.values()].sort((a, b) => b.n - a.n || a.name.localeCompare(b.name))
}

/** Every player's numbers at second `sec` */
function rowsAt(view: ReplayView, sec: number): Row[] {
  const team = new Map(view.players.map((p) => [p.id, p.team]))
  const byNet = new Map(view.units.map((u) => [u.net, u]))
  const rows = new Map<string, Row & { a: ReplayView['units']; l: ReplayView['units']; x: ReplayView['units'] }>()
  for (const p of view.players)
    rows.set(p.id, { id: p.id, name: p.name, team: p.team, alive: 0, value: 0, kills: 0, lost: 0, units: [], lostUnits: [], killed: [], a: [], l: [], x: [] })
  for (const u of view.units) {
    const r = rows.get(u.owner)
    if (!r || u.spawn > sec) continue
    if (u.death != null && u.death <= sec) r.l.push(u)
    // Refunded units are left out: the replay doesn't say when they left the map
    else if (!u.refunded) r.a.push(u)
  }
  for (const d of view.deaths) {
    if (d.t > sec) break
    const ku = d.killer != null ? byNet.get(d.killer) : undefined
    const vu = byNet.get(d.victim)
    // A kill counts only against the other team
    if (!ku || !vu || team.get(ku.owner) === team.get(vu.owner)) continue
    rows.get(ku.owner)?.x.push(vu)
  }
  return [...rows.values()].map((r) => ({
    ...r,
    alive: r.a.length,
    value: r.a.reduce((s, u) => s + u.cost, 0),
    lost: r.l.length,
    kills: r.x.length,
    units: stacks(r.a),
    lostUnits: stacks(r.l),
    killed: stacks(r.x)
  }))
}

function Icon({ s, color }: { s: Stack; color: string }): React.JSX.Element {
  return (
    <span className="sp-stack" title={s.name}>
      {s.icon ? (
        <i
          className="sp-icon"
          style={{ width: `calc(1.5em * ${Math.min(2.6, iconRatio(s.icon))})`, background: color, WebkitMaskImage: `url(unit-icons/${s.icon}.png)` }}
        />
      ) : (
        <span className="sp-uname" style={{ color }}>
          {s.name}
        </span>
      )}
      <b>{s.n}</b>
    </span>
  )
}

/** A number with a thin bar under it (share of the biggest on the panel) */
function Num({ text, share, color }: { text: string; share: number; color?: string }): React.JSX.Element {
  return (
    <span className="sp-num">
      {text}
      <i className="sp-bar">
        <b style={{ width: Math.max(0, Math.min(1, share)) * 100 + '%', background: color || '#d8dee4' }} />
      </i>
    </span>
  )
}

/** Kills / losses with a bar split between them (green kills, red losses) */
function KL({ kills, lost }: { kills: number; lost: number }): React.JSX.Element {
  const all = kills + lost
  return (
    <span className="sp-num">
      {kills} / {lost}
      <i className="sp-bar">
        {all > 0 && (
          <>
            <b style={{ width: (kills / all) * 100 + '%', background: '#4fd08a' }} />
            <b style={{ width: (lost / all) * 100 + '%', background: '#ff5f5f' }} />
          </>
        )}
      </i>
    </span>
  )
}

export default function SidePanel(): React.JSX.Element | null {
  const [view, setView] = useState<ReplayView | null>(null)
  const [panel, setPanel] = useState<PanelId>(0)
  const clock = useRef<{ c: Clock; at: number } | null>(null)
  const [sec, setSec] = useState(0)
  const smooth = useRef(smoothNow())

  useEffect(() => {
    void window.BA.getConfig().then((c) => setLang(c?.language))
    const off1 = window.BA.on('replayBar:view', (v) => {
      smooth.current = smoothNow()
      setView(v)
    })
    const off2 = window.BA.on('replayBar:clock', (c) => (clock.current = { c, at: performance.now() }))
    const off3 = window.BA.on('replayBar:panel', (p) => setPanel(p as PanelId))
    // Count on between readings (at most 1.5 s past the last one), redraw once a replay second
    const id = setInterval(() => {
      const c = clock.current
      if (!c) return
      setSec(Math.floor(smooth.current(c.c, c.at, Infinity)))
    }, 250)
    return () => {
      off1()
      off2()
      off3()
      clearInterval(id)
    }
  }, [])

  const color = useMemo(() => playerColors(view), [view])
  const rows = useMemo(() => (view && panel ? rowsAt(view, Math.min(sec, view.length)) : []), [view, panel, sec])
  if (!view || !panel) return null

  // Each team, players from most to least on this panel's number
  const by = (r: Row): number => (panel === 2 ? r.value : panel === 3 ? r.alive : panel === 4 ? r.lost : r.kills)
  const teams = ([0, 1] as const).map((tm) => rows.filter((r) => r.team === tm).sort((a, b) => by(b) - by(a) || a.name.localeCompare(b.name)))
  const label = [t('Alpha'), t('Bravo')]
  // Bars: players against the biggest player, teams against the bigger team
  const tot = teams.map((list) => ({
    alive: list.reduce((s, r) => s + r.alive, 0),
    value: list.reduce((s, r) => s + r.value, 0),
    kills: list.reduce((s, r) => s + r.kills, 0),
    lost: list.reduce((s, r) => s + r.lost, 0)
  }))
  const maxTeam = { alive: Math.max(1, ...tot.map((x) => x.alive)), value: Math.max(1, ...tot.map((x) => x.value)) }
  const maxPlayer = { alive: Math.max(1, ...rows.map((x) => x.alive)), value: Math.max(1, ...rows.map((x) => x.value)) }

  return (
    <div className="sp">
      <div className="sp-line sp-tabs">
        <span>
          <kbd>1</kbd>
          {t('Hide')}
        </span>
        {PANELS.map((p) => (
          <span key={p.key} className={p.key === panel ? 'on' : ''}>
            <kbd>{p.key}</kbd>
            {t(p.name)}
          </span>
        ))}
      </div>
      {panel === 2 ? (
        <div className="sp-ovs">
          <div className="sp-ov sp-head">
            <span />
            <span>{t('Units')}</span>
            <span>{t('Value')}</span>
            <span>K / L</span>
          </div>
          {teams.map((list, tm) => {
            const tc = tm ? '#ff7a6e' : '#6fb4ff'
            return (
              <div key={tm} className="sp-teamblock">
                <div className="sp-line sp-ov sp-team" style={{ color: tc }}>
                  <span>{label[tm]}</span>
                  <Num text={String(tot[tm].alive)} share={tot[tm].alive / maxTeam.alive} color={tc} />
                  <Num text={k(tot[tm].value)} share={tot[tm].value / maxTeam.value} color={tc} />
                  <KL kills={tot[tm].kills} lost={tot[tm].lost} />
                </div>
                {list.map((r) => (
                  <div key={r.id} className="sp-line sp-ov">
                    <span className="sp-name" style={{ color: color.get(r.id) }}>
                      {r.name}
                    </span>
                    <Num text={String(r.alive)} share={r.alive / maxPlayer.alive} color={color.get(r.id)} />
                    <Num text={k(r.value)} share={r.value / maxPlayer.value} color={color.get(r.id)} />
                    <KL kills={r.kills} lost={r.lost} />
                  </div>
                ))}
              </div>
            )
          })}
        </div>
      ) : (
        <div className="sp-list">
          {teams.map((list, tm) => (
            <div key={tm} className="sp-teamblock">
              {list.map((r) => {
                const st = panel === 3 ? r.units : panel === 4 ? r.lostUnits : r.killed
                return (
                  <div key={r.id} className="sp-line sp-row">
                    <span className="sp-name" style={{ color: color.get(r.id) }}>
                      <span>{r.name}</span>
                      <em>{by(r)}</em>
                    </span>
                    <span className="sp-icons">
                      {st.length ? st.map((s) => <Icon key={s.key} s={s} color={color.get(r.id) || '#d8dee4'} />) : <span className="sp-none">–</span>}
                    </span>
                  </div>
                )
              })}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
