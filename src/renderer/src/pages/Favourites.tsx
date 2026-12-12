// Favourites: pinned players, with their last loaded numbers; click to open
import { useEffect } from 'react'
import { useStore } from '../store'
import { Button } from '../components/ui'
import { Flag, LevelTag, SkillBadge } from '../components/PlayerBits'
import { GlobalTag, MarkTag } from '../components/Marks'
import { ago, derive, fmtElo, fmtKd } from '../lib/format'
import { kdCls } from '@shared/stats/basic'
import { t } from '../lib/i18n'

export default function Favourites(): React.JSX.Element {
  const favs = useStore((s) => s.favs)
  const go = useStore((s) => s.go)
  const marks = useStore((s) => s.marks)
  const global = useStore((s) => s.global)

  // Opening the tab tops up cards older than 30 minutes
  useEffect(() => {
    void window.BA.listFavs().then(useStore.getState().setFavs)
    void window.BA.refreshFavs()
  }, [])

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <h1>{t('Favourites')}</h1>
          <p className="sub">{t('Players you pinned. Star a player on their page to add them here.')}</p>
        </div>
        {favs.length > 0 && (
          <div className="head-actions">
            <Button onClick={() => void window.BA.refreshFavs(true)}>{t('Reload all')}</Button>
          </div>
        )}
      </header>

      {favs.length === 0 && <p className="dim">{t('No favourites yet. Open a player and press ☆ next to their name.')}</p>}

      {favs.length > 0 && (
        <table className="tbl favs">
          <thead>
            <tr>
              <th>{t('Player')}</th>
              <th className="num">ELO</th>
              <th className="num">K/D</th>
              <th className="num">{t('Skill')}</th>
              <th className="num">{t('Updated')}</th>
              <th aria-label={t('Remove')} />
            </tr>
          </thead>
          <tbody>
            {favs.map((f) => {
              const c = f.card
              const d = c ? derive(c) : null
              const open = (): void => go({ name: 'player', id: f.id, label: f.name })
              return (
                <tr
                  key={f.id}
                  className="clickable"
                  tabIndex={0}
                  onClick={open}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault()
                      open()
                    }
                  }}
                >
                  <td>
                    <span className="fav-name">
                      {c && <Flag nation={d?.nation ?? null} share={c.nation?.usShare} />}
                      <b>{f.name || f.id}</b>
                      {d && <LevelTag level={d.level} />}
                      <GlobalTag g={global[f.id]} name={f.name} />
                      <MarkTag mark={marks[f.id]} name={f.name} />
                    </span>
                  </td>
                  <td className="num">{fmtElo(d?.elo)}</td>
                  <td className={'num ' + (d ? kdCls(d.kdBand) : '')}>{fmtKd(d?.kd)}</td>
                  <td className="num">{d ? <SkillBadge value={d.skill} tier={d.tier} /> : '—'}</td>
                  <td className="num dim">{f.checkedAt ? ago(f.checkedAt) : t('Loading…')}</td>
                  <td>
                    <button
                      type="button"
                      className="fav-star on"
                      title={t('Remove from favourites')}
                      aria-label={t('Remove from favourites') + ': ' + f.name}
                      onClick={(e) => {
                        e.stopPropagation()
                        void window.BA.toggleFav(f.id, f.name)
                      }}
                    >
                      ★
                    </button>
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      )}
    </div>
  )
}

/** ☆ / ★ next to a player's name */
export function FavStar({ id, name }: { id: string; name: string }): React.JSX.Element {
  const on = useStore((s) => s.favs.some((f) => f.id === id))
  const label = on ? t('Remove from favourites') : t('Add to favourites')
  return (
    <button type="button" className={'fav-star' + (on ? ' on' : '')} title={label} aria-label={label} aria-pressed={on} onClick={() => void window.BA.toggleFav(id, name)}>
      {on ? '★' : '☆'}
    </button>
  )
}
