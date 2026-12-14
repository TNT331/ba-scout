// One player's detailed breakdown for a game (opens under their row): against their team,
// categories, logistics, and every unit type they used.
import { useState } from 'react'
import type { PlayerDeep } from '@shared/stats/breakdown'
import { t, tf } from '../lib/i18n'

const k = (v: number): string => (Math.abs(v) >= 10000 ? (v / 1000).toFixed(0) + 'k' : Math.abs(v) >= 1000 ? (v / 1000).toFixed(1) + 'k' : String(Math.round(v)))
const mmss = (s: number | null): string => {
  if (s == null) return '—'
  const v = Math.round(s)
  return `${Math.floor(v / 60)}:${String(v % 60).padStart(2, '0')}`
}
const pct = (a: number, b: number): string => (b > 0 ? Math.round((a / b) * 100) + '%' : '—')

export function GameDeep({ d, id, name }: { d: PlayerDeep; id: string; name: string }): React.JSX.Element {
  const [all, setAll] = useState(false)
  const s = d.supply
  const maxDealt = Math.max(1, ...d.cats.map((c) => c.dealt))
  const rows = all ? d.units : d.units.slice(0, 12)
  const hasSupply = d.units.some((u) => u.supply != null)
  const fair = s.teamSize > 0 ? 1 / s.teamSize : 0
  return (
    <div className="gd">
      <div className="gd-chips">
        <span className="gd-chip" title={t('Their units’ damage, against all damage their team dealt')}>
          <b>{pct(d.me.dealt, d.team.dealt)}</b> {tf('of team damage ({a} / {b})', { a: k(d.me.dealt), b: k(d.team.dealt) })}
        </span>
        <span className="gd-chip">
          <b>{d.me.kills}</b> {tf('kills · {p} of team', { p: pct(d.me.kills, d.team.kills) })}
        </span>
        <span className="gd-chip">
          <b>{d.me.used}</b> {tf('units used · {n} types', { n: d.me.types })}
        </span>
        <span className="gd-chip" title={t('Average time on the map, not counting units sent back')}>
          <b>{mmss(d.me.avgLife)}</b> {tf('avg unit life (team {t})', { t: mmss(d.team.avgLife) })}
        </span>
      </div>

      <div className="gd-sub">{t('By category')}</div>
      <div className="gd-cats">
        {d.cats
          .filter((c) => c.cat !== 'Logistics')
          .map((c) => (
            <div key={c.cat} className="gd-cat">
              <div className="gd-cat-h">
                <span>{t(c.cat)}</span>
                <b>{c.used}</b>
              </div>
              <div className="gd-bar">
                <i style={{ width: `${(c.dealt / maxDealt) * 100}%` }} />
              </div>
              <div className="gd-cat-s">{tf('{d} dmg · {k} kills', { d: k(c.dealt), k: c.kills })}</div>
            </div>
          ))}
      </div>

      <div className="gd-logi">
        <div className="gd-cat-h">
          <span>{t('Logistics')}</span>
          <b>{tf('{n} trucks / helis', { n: d.cats.find((c) => c.cat === 'Logistics')?.used ?? 0 })}</b>
        </div>
        <div className="gd-logi-row">
          <div className="gd-big">
            <b>{s.share == null ? '—' : Math.round(s.share * 100) + '%'}</b>
            <span>
              {tf('of all supply their team used came from {name}', { name })}
              <em>
                {tf('fair share {f}% (1 of {n})', { f: Math.round(fair * 100), n: s.teamSize })}
                {s.rank > 0 && ' · ' + tf('{r} of {n} on the team', { r: s.rank, n: s.teamSize })}
              </em>
            </span>
          </div>
          <div className="gd-nums">
            <div><b>{k(s.used)}</b><span>{tf('used, {p} from allies', { p: pct(s.fromAllies, s.used) })}</span></div>
            <div><b>{k(s.byAllies)}</b><span>{t('given to allies')}</span></div>
            {s.captured > 0 && <div><b>{k(s.captured)}</b><span>{t('captured from the enemy')}</span></div>}
            {s.capturedByEnemy > 0 && <div><b className="bad">{k(s.capturedByEnemy)}</b><span>{t('captured by the enemy')}</span></div>}
            {s.airdropped > 0 && <div><b>{k(s.airdropped)}</b><span>{t('airdropped')}</span></div>}
          </div>
        </div>
        {s.team.length > 1 && (
          <>
            <div className="gd-tbar">
              {s.team.map((m) => (
                <i
                  key={m.id}
                  className={m.id === id ? 'me' : ''}
                  style={{ flexGrow: Math.max(0.0001, m.provided) }}
                  title={`${m.name}: ${k(m.provided)}`}
                >
                  <span>
                    {m.name} {pct(m.provided, s.team.reduce((a, x) => a + x.provided, 0))}
                  </span>
                </i>
              ))}
              <u style={{ left: `${fair * 100}%` }} />
            </div>
            <div className="gd-cat-s">{t('Who supplied the team. The dashed line is a fair share.')}</div>
          </>
        )}
        {s.topUsers.length > 0 && (
          <div className="gd-users">
            <span className="dim">{t('Used the most supply:')}</span>
            {s.topUsers.map((u) => (
              <span key={u.name}>
                {u.name} <b>{k(u.supply)}</b>
              </span>
            ))}
          </div>
        )}
      </div>

      <div className="gd-sub gd-sub-row">
        <span>{t('Units, whole game (most damage first)')}</span>
        {d.units.length > 12 && (
          <button type="button" className="linkish" onClick={() => setAll((v) => !v)}>
            {all ? t('Show fewer') : tf('Show all {n}', { n: d.units.length })}
          </button>
        )}
      </div>
      <table className="tbl gd-units">
        <thead>
          <tr>
            <th>{t('Unit')}</th>
            <th>{t('Category')}</th>
            <th className="num" title={t('How many they brought out')}>{t('Used')}</th>
            <th className="num" title={t('Still on the map when the game ended')}>{t('Alive at end')}</th>
            <th className="num">{t('Lost')}</th>
            <th className="num" title={t('Sent back: planes flying home, trucks after unloading')}>{t('Sent back')}</th>
            <th className="num">{t('Kills')}</th>
            <th className="num">{t('Damage dealt')}</th>
            <th className="num">{t('Damage taken')}</th>
            <th className="num" title={t('Average time on the map, not counting units sent back')}>{t('Avg time alive')}</th>
            {hasSupply && <th className="num">{t('Supply used')}</th>}
          </tr>
        </thead>
        <tbody>
          {rows.map((u) => (
            <tr key={u.id}>
              <td className="gd-uname">{u.name}</td>
              <td className="dim">{t(u.cat)}</td>
              <td className="num"><b>{u.used}</b></td>
              <td className={'num' + (u.aliveEnd ? '' : ' dim')}>{u.aliveEnd}</td>
              <td className={'num' + (u.lost ? '' : ' dim')}>{u.lost}</td>
              <td className={'num' + (u.refunded ? '' : ' dim')}>{u.refunded}</td>
              <td className={'num' + (u.kills ? '' : ' dim')}>{u.kills}</td>
              <td className="num">{Math.round(u.dealt)}</td>
              <td className="num">{Math.round(u.taken)}</td>
              <td className="num">{mmss(u.avgLife)}</td>
              {hasSupply && <td className="num">{u.supply == null ? '—' : k(u.supply)}</td>}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
