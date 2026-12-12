// One finished game: both teams, each player's points, zones, game score and the units they used
import { useEffect, useState } from 'react'
import type { GamePlayer, GameView } from '@shared/ipc'
import { Button } from '../components/ui'
import { Flag } from '../components/PlayerBits'
import { useStore } from '../store'
import { t, tf } from '../lib/i18n'
import { ago, fmtElo } from '../lib/format'

export default function GamePage({ fid }: { fid: string }): React.JSX.Element {
  const goBack = useStore((s) => s.goBack)
  const [game, setGame] = useState<GameView | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let live = true
    void window.BA.game(fid).then((r) => {
      if (!live) return
      if ('error' in r) setError(r.error)
      else setGame(r)
    })
    return () => {
      live = false
    }
  }, [fid])

  return (
    <div className="page">
      <header className="page-head">
        <div className="title-row">
          <Button kind="quiet" onClick={goBack} keys="Esc">{t('Back')}</Button>
          <div>
            <h1>{game ? game.map : t('Game')}</h1>
            {game && (
              <p className="sub">
                {tf('{m} min', { m: game.minutes })}, {ago(game.endTime < 1e12 ? game.endTime * 1000 : game.endTime)}
              </p>
            )}
          </div>
        </div>
      </header>
      {error && <p className="warn-text">{error}</p>}
      {!game && !error && <p className="dim">{t('Loading the game…')}</p>}
      {game &&
        game.teams.map((team, i) =>
          team.length ? <TeamTable key={i} team={team} won={game.winner == null ? null : game.winner === i} /> : null
        )}
      {game && <p className="dim small">{t('Game score: 0 to 10 against the others in this game; place 1 is the MVP. Points spent and zones captured set the base, K/D raises or lowers it, and zones lift a K/D down to 0.8. Under 0.8 counts as trading poorly. Each plane sortie counts fully toward points spent if it won back at least 85% of its value (60% if it flew home), less below that. Low spending with no zones never reaches the top 3, and spending far below your team average costs too. AFK players get no score.')}</p>}
    </div>
  )
}

function TeamTable({ team, won }: { team: GamePlayer[]; won: boolean | null }): React.JSX.Element {
  const go = useStore((s) => s.go)
  const meId = useStore((s) => s.status?.me?.id)
  const nation = (side: string | null): 'US' | 'RU' | null => (side === 'USA' ? 'US' : side === 'Russia' ? 'RU' : null)
  return (
    <section className="panel game-team">
      <h3>
        {won == null ? t('Team') : <span className={'res ' + (won ? 'w' : 'l')}>{t(won ? 'Victory' : 'Defeat')}</span>}
      </h3>
      <table className="tbl game-tbl">
        <colgroup>
          <col />
          <col style={{ width: 64 }} />
          <col style={{ width: 70 }} />
          <col style={{ width: 96 }} />
          <col style={{ width: 88 }} />
          <col style={{ width: 80 }} />
          <col style={{ width: 80 }} />
          <col style={{ width: 56 }} />
          <col style={{ width: 56 }} />
        </colgroup>
        <thead>
          <tr>
            <th>{t('Player')}</th>
            <th className="num">{t('Place')}</th>
            <th className="num" title={t('0 to 10 against the others in this game')}>{t('Score')}</th>
            <th className="num">{t('ELO')}</th>
            <th className="num">{t('Destroyed')}</th>
            <th className="num">{t('Lost')}</th>
            <th className="num">{t('Spent')}</th>
            <th className="num">K/D</th>
            <th className="num">{t('Zones')}</th>
          </tr>
        </thead>
        {team.map((p) => (
          <tbody key={p.id} className={p.id === meId ? 'me' : undefined}>
            <tr>
              <td>
                <button type="button" className="linkish" onClick={() => go({ name: 'player', id: p.id, label: p.name })}>
                  {p.name}
                </button>
                {p.id === meId && <span className="tag you">{t('You')}</span>}
                {(p.side || p.specs.length > 0) && (
                  <span className="game-deck">
                    {p.side && <Flag nation={nation(p.side)} title={p.side} />}
                    {p.specs.join(' + ')}
                  </span>
                )}
              </td>
              <td className="num">
                {p.place == null ? '—' : p.place === 1 ? <span className="tag mvp">MVP</span> : `#${p.place}`}
              </td>
              <td className="num">
                {p.inactive ? <span className="dim" title={t('Disconnected or AFK')}>AFK</span> : <Score v={p.score} />}
              </td>
              <td className="num">
                {fmtElo(p.eloAfter)}{' '}
                {p.eloDelta != null && <span className={p.eloDelta >= 0 ? 'good' : 'bad'}>{(p.eloDelta > 0 ? '+' : '') + p.eloDelta}</span>}
              </td>
              <td className="num">{Math.round(p.destroyed).toLocaleString()}</td>
              <td className="num">{Math.round(p.lost).toLocaleString()}</td>
              <td className="num">{Math.round(p.spent).toLocaleString()}</td>
              <td className="num">{p.kd == null ? '—' : p.kd.toFixed(1)}</td>
              <td className="num">{p.zones}</td>
            </tr>
            <tr className="game-units">
              <td colSpan={9}>
                {p.units.length
                  ? p.units.map((u) => (
                      <span key={u.id} className="game-unit">
                        {u.name}
                        {u.count > 1 && <b> ×{u.count}</b>}
                      </span>
                    ))
                  : <span className="dim">{t('No units')}</span>}
              </td>
            </tr>
          </tbody>
        ))}
      </table>
    </section>
  )
}

function Score({ v }: { v: number | null }): React.JSX.Element {
  if (v == null) return <span className="dim">—</span>
  const cls = v >= 7 ? 'good' : v <= 3 ? 'bad' : ''
  return (
    <span className={'game-score ' + cls}>
      <b>{v.toFixed(1)}</b>
      <span className="game-score-track">
        <i style={{ width: `${v * 10}%` }} />
      </span>
    </span>
  )
}
