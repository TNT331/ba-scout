// One finished game: both teams, each player's points, zones, game score and the units they used
import { useEffect, useState } from 'react'
import type { GamePlayer, GameView } from '@shared/ipc'
import { Button } from '../components/ui'
import { Flag } from '../components/PlayerBits'
import { GameDeep } from '../components/GameDeep'
import { FightId, PlaceTag, Score, SpecIcons, awards, type Award } from '../components/GameBits'
import { useStore } from '../store'
import { t, tf } from '../lib/i18n'
import { ago, fmtElo } from '../lib/format'
import { palette, readable } from '../lib/colors'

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
            <FightId id={game.fid} />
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
            <TeamTable key={i} nameColor={gameColors(game, meId, i as 0 | 1)} name={TEAM_NAMES[i]} tone={game.winner == null ? null : toneOf(game, i as 0 | 1, meId)} team={team} won={game.winner == null ? null : game.winner === i} eloNow={eloNow} award={awards(game)} />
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
/** Name colours for one team, matching the live page: you get your colour, your team the ally colours, the others the enemy colours */
function gameColors(game: GameView, meId: string | undefined, team: 0 | 1): (p: GamePlayer, c: ReturnType<typeof palette>) => string | undefined {
  const mineTeam = game.teams.findIndex((tm) => tm.some((p) => isMine(p, meId)))
  const allyTeam = mineTeam >= 0 ? mineTeam : 0
  return (p, c) => {
    if (isMine(p, meId)) return c.player
    const list = game.teams[team].filter((x) => !isMine(x, meId))
    const i = list.findIndex((x) => x.id === p.id)
    const set = team === allyTeam ? c.allies : c.enemies
    return set[i % set.length]
  }
}
/** Average ELO before the game */
function avgElo(team: GamePlayer[]): number | null {
  const elos = team.map((p) => p.eloBefore).filter((x): x is number => x != null)
  return elos.length ? Math.round(sum(elos) / elos.length) : null
}

function TeamTable({
  nameColor,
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
  /** Player colours, like the live page: you, your allies in order, then the enemies */
  nameColor: (p: GamePlayer, c: ReturnType<typeof palette>) => string | undefined
}): React.JSX.Element {
  const go = useStore((s) => s.go)
  const config = useStore((s) => s.config)
  const status = useStore((s) => s.status)
  const colors = palette(config, status)
  const meId = useStore((s) => s.status?.me?.id)
  // Players whose breakdown is open
  const [open, setOpen] = useState<Set<string>>(new Set())
  const toggle = (id: string): void =>
    setOpen((o) => {
      const n = new Set(o)
      if (n.has(id)) n.delete(id)
      else n.add(id)
      return n
    })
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
          <tbody key={p.id} className={(isMine(p, meId) ? 'me' : '') + (p.inactive ? ' afk' : '') + (open.has(p.id) ? ' open' : '') || undefined}>
            <tr
              className={p.deep ? 'gd-toggle' : undefined}
              onClick={p.deep ? () => toggle(p.id) : undefined}
              title={p.deep ? t(open.has(p.id) ? 'Click to close' : 'Click for units, logistics and more') : undefined}
            >
              <td className="num"><PlaceTag place={p.place} award={award.get(p.id)} /></td>
              <td>
                <span className="game-deck">
                  {p.side ? <Flag nation={nationOf(p.side)} title={p.side} /> : <span className="flag none" />}
                  <SpecIcons ids={p.specIds || []} names={p.specs} />
                </span>
              </td>
              <td>
                {p.deep && <span className="gd-chev">{open.has(p.id) ? '▾' : '▸'}</span>}
                <button
                  type="button"
                  className="linkish"
                  style={{ color: readable(nameColor(p, colors)) }}
                  onClick={(e) => {
                    e.stopPropagation()
                    go({ name: 'player', id: p.id, label: p.name })
                  }}
                >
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
            {p.deep && open.has(p.id) && (
              <tr className="gd-row">
                <td colSpan={11}>
                  <GameDeep d={p.deep} id={p.id} name={p.name} />
                </td>
              </tr>
            )}
          </tbody>
        ))}
      </table>
    </section>
  )
}

/** Victory with a crown, Defeat with an arrow snapped in half */
function ResultRibbon({ won }: { won: boolean }): React.JSX.Element {
  return (
    <span className={'result-ribbon ' + (won ? 'win' : 'loss')}>
      {won ? (
        <svg viewBox="0 0 24 24" aria-hidden="true">
          {/* Crown */}
          <path d="M3 8.5 7.5 12 12 5l4.5 7L21 8.5 19 18H5Z" fill="currentColor" strokeLinejoin="round" />
          <path d="M5 20h14" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
        </svg>
      ) : (
        <svg viewBox="0 0 24 24" aria-hidden="true">
          {/* Head half, tipped up and away from the break */}
          <g transform="rotate(-24 18 6)">
            <path d="M22 2 14.6 4l5.4 5.4Z" fill="currentColor" />
            <path d="M17.6 6.4 14 10" stroke="currentColor" strokeWidth="2.8" />
            <path d="m12.9 9 1.5 2.3.9-1.4" fill="currentColor" stroke="currentColor" strokeWidth="1" strokeLinejoin="round" />
          </g>
          {/* Tail half, dropped and turned the other way: a clear gap in the middle */}
          <g transform="rotate(28 6 18)">
            <path d="M9.6 14.4 3.6 20.4" stroke="currentColor" strokeWidth="2.8" />
            <path d="m10.8 15.4-2.4-1.6 1.6-.8" fill="currentColor" stroke="currentColor" strokeWidth="1" strokeLinejoin="round" />
            <path d="M6 18 2.2 17M6 18l1 3.8M4.2 19.8 1 19M4.2 19.8l.8 3.2" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
          </g>
          {/* Splinters */}
          <path d="M12.6 13.8l1.4.6M11.2 11.6l-.2-1.4" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
        </svg>
      )}
      {t(won ? 'Victory' : 'Broken Arrow')}
    </span>
  )
}
