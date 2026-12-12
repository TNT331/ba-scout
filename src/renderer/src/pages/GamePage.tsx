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

  // ELO now for everyone in the game: saved card first, else one history request each (normal pace)
  const [eloNow, setEloNow] = useState<Record<string, number | null>>({})
  useEffect(() => {
    if (!game) return
    let live = true
    for (const p of [...game.teams[0], ...game.teams[1]]) {
      void window.BA.eloNow(p.id).then((v) => {
        if (live) setEloNow((m) => ({ ...m, [p.id]: v }))
      })
    }
    return () => {
      live = false
    }
  }, [game])

  return (
    <div className="page">
      <header className="page-head">
        <div className="title-row">
          <Button kind="quiet" onClick={goBack} keys="Esc">{t('Back')}</Button>
        </div>
      </header>
      {error && <p className="warn-text">{error}</p>}
      {!game && !error && <p className="dim">{t('Loading the game…')}</p>}
      {game && (
        <section className="panel game-banner">
          <div>
            <h1>{game.map || t('Game')}</h1>
            <p className="sub">
              {tf('{m} min', { m: game.minutes })}, {ago(game.endTime < 1e12 ? game.endTime * 1000 : game.endTime)}
            </p>
          </div>
          <div className="game-vs">
            {[0, 1].map((i) => (
              <span key={i} className={'game-vs-side' + (game.winner == null ? '' : game.winner === i ? ' w' : ' l')}>
                <Flag nation={teamNation(game.teams[i])} />
                {TEAM_NAMES[i]}
              </span>
            ))}
          </div>
          <div className={'game-winner' + (game.winner == null ? ' none' : '')}>
            {game.winner == null ? t('Unrated') : tf('{team} wins', { team: TEAM_NAMES[game.winner] })}
          </div>
        </section>
      )}
      {game &&
        game.teams.map((team, i) =>
          team.length ? (
            <TeamTable key={i} name={TEAM_NAMES[i]} team={team} won={game.winner == null ? null : game.winner === i} eloNow={eloNow} />
          ) : null
        )}
      {game && <p className="dim small">{t('Game score: 0 to 10 against the others in this game; place 1 is the MVP. Points spent and zones captured set the base, K/D raises or lowers it, and zones lift a K/D down to 0.8. Under 0.8 counts as trading poorly. Each plane sortie counts fully toward points spent if it won back at least 85% of its value (60% if it flew home), less below that. Low spending with no zones never reaches the top 3, and spending far below your team average costs too. AFK players get no score.')}</p>}
    </div>
  )
}

const TEAM_NAMES = ['Alpha', 'Bravo'] as const
const nationOf = (side: string | null): 'US' | 'RU' | null => (side === 'USA' ? 'US' : side === 'Russia' ? 'RU' : null)
/** The faction most of the team played */
function teamNation(team: GamePlayer[]): 'US' | 'RU' | null {
  const us = team.filter((p) => nationOf(p.side) === 'US').length
  const ru = team.filter((p) => nationOf(p.side) === 'RU').length
  return us === 0 && ru === 0 ? null : us >= ru ? 'US' : 'RU'
}
const sum = (xs: number[]): number => xs.reduce((a, b) => a + b, 0)

function TeamTable({
  name,
  team,
  won,
  eloNow
}: {
  name: string
  team: GamePlayer[]
  won: boolean | null
  eloNow: Record<string, number | null>
}): React.JSX.Element {
  const go = useStore((s) => s.go)
  const meId = useStore((s) => s.status?.me?.id)
  const elos = team.map((p) => p.eloBefore).filter((x): x is number => x != null)
  const avgElo = elos.length ? Math.round(sum(elos) / elos.length) : null
  return (
    <section className={'panel game-team' + (won == null ? '' : won ? ' win' : ' loss')}>
      <div className="game-team-head">
        <span className="game-team-name">{name}</span>
        {won != null && <span className={'res ' + (won ? 'w' : 'l')}>{t(won ? 'Victory' : 'Defeat')}</span>}
        <Flag nation={teamNation(team)} />
        <span className="game-team-stats">
          <span>{t('Average ELO')} <b>{fmtElo(avgElo)}</b></span>
          <span>{t('Destroyed')} <b>{Math.round(sum(team.map((p) => p.destroyed))).toLocaleString()}</b></span>
          <span>{t('Zones')} <b>{sum(team.map((p) => p.zones))}</b></span>
        </span>
      </div>
      <table className="tbl game-tbl">
        <colgroup>
          <col style={{ width: 40 }} />
          <col />
          <col style={{ width: 64 }} />
          <col style={{ width: 104 }} />
          <col style={{ width: 64 }} />
          <col style={{ width: 80 }} />
          <col style={{ width: 72 }} />
          <col style={{ width: 72 }} />
          <col style={{ width: 52 }} />
          <col style={{ width: 52 }} />
        </colgroup>
        <thead>
          <tr>
            <th className="num" title={t('Place in this game, both teams (1 = MVP)')}>#</th>
            <th>{t('Player')}</th>
            <th className="num" title={t('0 to 10 against the others in this game')}>{t('Score')}</th>
            <th className="num" title={t('ELO after this game, and the change')}>{t('ELO')}</th>
            <th className="num" title={t('Their ELO now')}>{t('Now')}</th>
            <th className="num">{t('Destroyed')}</th>
            <th className="num">{t('Lost')}</th>
            <th className="num">{t('Spent')}</th>
            <th className="num">K/D</th>
            <th className="num">{t('Zones')}</th>
          </tr>
        </thead>
        {team.map((p) => (
          <tbody key={p.id} className={(p.id === meId ? 'me' : '') + (p.inactive ? ' afk' : '') || undefined}>
            <tr>
              <td className="num"><Medal place={p.place} /></td>
              <td>
                <button type="button" className="linkish" onClick={() => go({ name: 'player', id: p.id, label: p.name })}>
                  {p.name}
                </button>
                {p.id === meId && <span className="tag you">{t('You')}</span>}
                {p.inactive && <span className="tag afk" title={t('Disconnected or AFK')}>AFK</span>}
                {(p.side || p.specs.length > 0) && (
                  <span className="game-deck">
                    {p.side && <Flag nation={nationOf(p.side)} title={p.side} />}
                    {p.specs.join(' + ')}
                  </span>
                )}
              </td>
              <td className="num">{p.inactive ? <span className="dim">—</span> : <Score v={p.score} />}</td>
              <td className="num">
                {fmtElo(p.eloAfter)}{' '}
                {p.eloDelta != null && (
                  <span className={'game-delta ' + (p.eloDelta >= 0 ? 'up' : 'down')}>
                    {(p.eloDelta > 0 ? '+' : p.eloDelta < 0 ? '−' : '') + Math.abs(p.eloDelta)}
                  </span>
                )}
              </td>
              <td className="num dim">
                {p.id in eloNow ? fmtElo(eloNow[p.id]) : <span className="game-wait" title={t('Looking it up…')}>…</span>}
              </td>
              <td className="num">{Math.round(p.destroyed).toLocaleString()}</td>
              <td className="num">{Math.round(p.lost).toLocaleString()}</td>
              <td className="num">{Math.round(p.spent).toLocaleString()}</td>
              <td className={'num' + (p.kd == null ? '' : p.kd >= 1.2 ? ' good' : p.kd < 0.8 ? ' bad' : '')}>
                {p.kd == null ? '—' : p.kd.toFixed(1)}
              </td>
              <td className="num">{p.zones}</td>
            </tr>
            <tr className="game-units">
              <td />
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

/** Gold, silver and bronze for the top 3 across both teams */
function Medal({ place }: { place: number | null }): React.JSX.Element {
  if (place == null) return <span className="medal none">—</span>
  const cls = place === 1 ? ' gold' : place === 2 ? ' silver' : place === 3 ? ' bronze' : ''
  return (
    <span className={'medal' + cls} title={place === 1 ? 'MVP' : undefined}>
      {place}
    </span>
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
