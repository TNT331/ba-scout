// One finished game: both teams, each player's points, zones, game score and the units they used
import { useEffect, useState } from 'react'
import type { GamePlayer, GameView } from '@shared/ipc'
import { Button } from '../components/ui'
import { Flag } from '../components/PlayerBits'
import { PlaceTag, Score, SpecIcons, awards, type Award } from '../components/GameBits'
import { useStore } from '../store'
import { t, tf } from '../lib/i18n'
import { ago, fmtElo } from '../lib/format'

export default function GamePage({ fid }: { fid: string }): React.JSX.Element {
  const goBack = useStore((s) => s.goBack)
  const meId = useStore((s) => s.status?.me?.id)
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
        <section className={'panel game-banner' + (bannerTone(game, meId) ? ' tone-' + bannerTone(game, meId) : '')}>
          <div>
            <h1>{game.map || t('Game')}</h1>
            <p className="sub">
              {tf('{m} min', { m: game.minutes })}, {ago(game.endTime < 1e12 ? game.endTime * 1000 : game.endTime)}
            </p>
          </div>
          <div className="game-vs">
            {[0, 1].map((i) => (
              <span key={i} className={'game-vs-side tone-' + toneOf(game, i as 0 | 1, meId) + (game.winner === i ? ' won' : '')}>
                <Flag nation={teamNation(game.teams[i])} />
                <span className="game-vs-name">
                  {TEAM_NAMES[i]}
                  <small title={t('Average ELO before this game')}>{fmtElo(avgElo(game.teams[i]))}</small>
                </span>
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
            <TeamTable key={i} name={TEAM_NAMES[i]} tone={game.winner == null ? null : toneOf(game, i as 0 | 1, meId)} team={team} won={game.winner == null ? null : game.winner === i} eloNow={eloNow} award={awards(game)} />
          ) : null
        )}
      {game && <p className="dim small">{t('Game score: 0 to 10 against the others in this game; place 1 is the MVP. Points spent and zones captured set the base, K/D raises or lowers it, and zones lift a K/D down to 0.8. Under 0.8 counts as trading poorly. Each plane sortie counts fully toward points spent if it won back at least 85% of its value (60% if it flew home), less below that. Low spending with no zones never reaches the top 3, and spending far below your team average costs too. AFK players get no score.')}</p>}
    </div>
  )
}

const TEAM_NAMES = ['Alpha', 'Bravo'] as const

type Tone = 'win' | 'loss' | 'alpha' | 'bravo'
/** Your own games: green for the side that won, red for the side that lost. Anyone else's: Alpha blue, Bravo red */
function toneOf(game: GameView, team: 0 | 1, meId: string | undefined): Tone {
  const mine = game.teams.some((tm) => tm.some((p) => isMine(p, meId)))
  if (mine && game.winner != null) return game.winner === team ? 'win' : 'loss'
  return team === 0 ? 'alpha' : 'bravo'
}
const isMine = (p: GamePlayer, meId: string | undefined): boolean => !!p.mine || (!!meId && p.id === meId)
/** The banner: in your own games, your result (green won, red lost); otherwise the winning team's colour */
function bannerTone(game: GameView, meId: string | undefined): Tone | null {
  if (game.winner == null) return null
  const myTeam = game.teams.findIndex((tm) => tm.some((p) => isMine(p, meId)))
  if (myTeam >= 0) return myTeam === game.winner ? 'win' : 'loss'
  return game.winner === 0 ? 'alpha' : 'bravo'
}
const nationOf = (side: string | null): 'US' | 'RU' | null => (side === 'USA' ? 'US' : side === 'Russia' ? 'RU' : null)
/** The faction most of the team played */
function teamNation(team: GamePlayer[]): 'US' | 'RU' | null {
  const us = team.filter((p) => nationOf(p.side) === 'US').length
  const ru = team.filter((p) => nationOf(p.side) === 'RU').length
  return us === 0 && ru === 0 ? null : us >= ru ? 'US' : 'RU'
}
const sum = (xs: number[]): number => xs.reduce((a, b) => a + b, 0)
/** Average ELO before the game */
function avgElo(team: GamePlayer[]): number | null {
  const elos = team.map((p) => p.eloBefore).filter((x): x is number => x != null)
  return elos.length ? Math.round(sum(elos) / elos.length) : null
}

function TeamTable({
  name,
  tone,
  team,
  won,
  eloNow,
  award
}: {
  name: string
  tone: Tone | null
  team: GamePlayer[]
  won: boolean | null
  eloNow: Record<string, number | null>
  award: Map<string, Award>
}): React.JSX.Element {
  const go = useStore((s) => s.go)
  const meId = useStore((s) => s.status?.me?.id)
  return (
    <section className={'panel game-team' + (tone ? ' tone-' + tone : '')}>
      <div className="game-team-head">
        <span className="game-team-name">{name}</span>
        {won != null && <ResultRibbon won={won} />}
        <Flag nation={teamNation(team)} />
        <span className="game-team-stats">
          <span>{t('Average ELO')} <b>{fmtElo(avgElo(team))}</b></span>
          <span>{t('Destroyed')} <b>{Math.round(sum(team.map((p) => p.destroyed))).toLocaleString()}</b></span>
          <span>{t('Zones')} <b>{sum(team.map((p) => p.zones))}</b></span>
        </span>
      </div>
      <table className="tbl game-tbl">
        <colgroup>
          <col style={{ width: 52 }} />
          <col style={{ width: 112 }} />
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
            <th>{t('Deck')}</th>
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
          <tbody key={p.id} className={(isMine(p, meId) ? 'me' : '') + (p.inactive ? ' afk' : '') || undefined}>
            <tr>
              <td className="num"><PlaceTag place={p.place} award={award.get(p.id)} /></td>
              <td>
                <span className="game-deck">
                  {p.side ? <Flag nation={nationOf(p.side)} title={p.side} /> : <span className="flag none" />}
                  <SpecIcons ids={p.specIds || []} names={p.specs} />
                </span>
              </td>
              <td>
                <button type="button" className="linkish" onClick={() => go({ name: 'player', id: p.id, label: p.name })}>
                  {p.name}
                </button>
                {isMine(p, meId) && <span className="tag you">{t('You')}</span>}
                {p.inactive && <span className="tag afk" title={t('Disconnected or AFK')}>AFK</span>}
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
          </tbody>
        ))}
      </table>
    </section>
  )
}

/** Victory with a trophy, Defeat with an arrow snapped in half */
function ResultRibbon({ won }: { won: boolean }): React.JSX.Element {
  return (
    <span className={'result-ribbon ' + (won ? 'win' : 'loss')}>
      {won ? (
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M7 4h10v4a5 5 0 0 1-10 0V4Z" fill="currentColor" />
          <path d="M7 6H4.5a2.5 2.5 0 0 0 2.6 3.4M17 6h2.5a2.5 2.5 0 0 1-2.6 3.4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
          <path d="M12 13v4M8.5 20h7M10 17h4v3h-4z" fill="currentColor" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" />
        </svg>
      ) : (
        <svg viewBox="0 0 24 24" aria-hidden="true">
          {/* Head half: arrowhead and the front of the shaft, with a jagged break */}
          <path d="M21.5 2.5 13.8 4.6l5.6 5.6Z" fill="currentColor" />
          <path d="M17.2 6.8 12.6 11.4" stroke="currentColor" strokeWidth="2.6" strokeLinecap="butt" />
          <path d="m11.6 10.4 1 2.1 1.2-.6" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" />
          {/* Tail half: knocked out of line */}
          <g transform="rotate(14 7 17)">
            <path d="M10.2 13.8 4 20" stroke="currentColor" strokeWidth="2.6" strokeLinecap="butt" />
            <path d="m9.2 12.8 2 .9-.6 1.2" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" />
            <path d="M6.4 17.6 2.6 16.6M6.4 17.6l1 3.8M4.6 19.4 1.4 18.6M4.6 19.4l.8 3.2" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
          </g>
        </svg>
      )}
      {t(won ? 'Victory' : 'Defeat')}
    </span>
  )
}
