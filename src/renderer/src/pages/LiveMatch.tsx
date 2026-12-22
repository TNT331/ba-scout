// Live match board: the game you're in, enemy team first
import { useState } from 'react'
import type { PlayerCard } from '@shared/ipc'
import { useStore } from '../store'
import { Button, Keys, Spinner } from '../components/ui'
import { EloBlock, Flag, InactiveTag, KdValue, LevelTag, MetTag, ResultDots, SkillBadge, SmurfTag } from '../components/PlayerBits'
import { smurfCheck, wrCls } from '@shared/stats/basic'
import PlayerDrop, { mapNamer } from '../components/PlayerDrop'
import Breakdown, { WarnIcon, latestDeck } from '../components/Breakdown'
import { palette, readable, slotColors } from '../lib/colors'
import { avg, derive, fmtElo, fmtPct, fmtSkill, splitTeams } from '../lib/format'
import { eloSwings, type Swing } from '@shared/stats/eloSwing'
import { t, tf, warnText } from '../lib/i18n'
import { GlobalTag, MarkBox, MarkTag, MarkedBanner, useGlobal, useMark } from '../components/Marks'
import { PlaceTag, ResultRibbon, Score, usePostGameView, type PostGameRow } from '../components/GameBits'
import { GameBanner, GameTeams } from './GamePage'

const PASS_TEXT: Record<number, string> = {
  1: 'Basic stats',
  2: 'Recent form and skill',
  3: 'Nations',
  4: 'Current decks'
}

export default function LiveMatch(): React.JSX.Element {
  const query = useStore((s) => s.query)
  const session = useStore((s) => s.session)
  const status = useStore((s) => s.status)
  const config = useStore((s) => s.config)
  const overlay = useStore((s) => s.overlay)
  const cards = query.cards
  const teams = splitTeams(cards)
  const live = !!session?.snapshot.current
  const over = !!query.endedAt && !live
  const map = query.map || session?.snapshot.current?.map || ''
  const [open, setOpen] = useState<string[]>([])
  // After a match: the game's own stats (default), or the scouting tables from before the match
  const [scoutView, setScoutView] = useState(false)
  const toggle = (id: string): void => setOpen((o) => (o.includes(id) ? o.filter((x) => x !== id) : [...o, id]))
  const colors = slotColors(cards, palette(config, status))
  // After the match: each player's score for that game, once BATRACE has it
  const pg = usePostGameView(over ? query.fid : null)
  const post = pg?.rows ?? null
  const meId = status?.me?.id
  // Once BATRACE has the game: did this live team win? (the game's team that holds one of its players)
  const wonOf = (cs: typeof cards): boolean | null => {
    if (!pg || pg.game.winner == null) return null
    const i = pg.game.teams.findIndex((tm) => tm.some((p) => cs.some((c) => c.id === p.id)))
    return i < 0 ? null : i === pg.game.winner
  }
  // Predicted ELO change for a win / loss (both teams known, match not over)
  const swings = teams.yours.length && teams.enemy.length && !over ? eloSwings([teams.yours.map((c) => ({ id: c.id, elo: derive(c).elo })), teams.enemy.map((c) => ({ id: c.id, elo: derive(c).elo }))]) : null
  const tp = { open, toggle, minMinutes: config?.kdMinMinutes || 20, colors, post, swings }

  return (
    <div className="page">
      {pg && (
        // After the match, once BATRACE has it: the Game page's banner (map, length, Replay ID, teams, winner)
        <>
          <header className="page-head">
            <div className="title-row">
              <span className="tag over">{t('Match over')}</span>
              <span className="dim small">{t('Kept here until your next match starts.')}</span>
            </div>
            <div className="head-actions">
              <Button kind={scoutView ? 'primary' : undefined} onClick={() => setScoutView((v) => !v)} title={t('Switch between this game’s stats and the scouting from before the match (career, recent form)')}>
                {t(scoutView ? 'This game' : 'Scouting')}
              </Button>
              <Button onClick={() => void window.BA.toggleOverlay()} keys={config?.hotkeys.overlayToggle} disabled={!config?.overlayEnabled}>
                {t(overlay?.visible ? 'Hide overlay' : 'Show overlay')}
              </Button>
            </div>
          </header>
          <GameBanner game={pg.game} meId={meId} />
        </>
      )}
      {!pg && <header className="page-head">
        <div>
          <h1>
            {cards.length ? map || t('Current lobby') : t('Live match')}
            {cards.length > 0 && over && <span className="tag over">{t('Match over')}</span>}
          </h1>
          <p className="sub">
            {cards.length
              ? t(over ? 'Match over, kept here until your next match starts' : live ? 'In progress' : 'Last scouted match') + (query.fid ? tf(', match {id}', { id: query.fid }) : '') + t('. Click a player for recent form, games and units.')
              : t('Players show up here as soon as a match loads.')}
          </p>
        </div>
        <div className="head-actions">
          {over && query.fid && (
            <Button
              kind={post ? 'primary' : undefined}
              disabled={!post}
              title={post ? t('The same game page as in match history: scores, units, logistics') : t('Waiting for BATRACE to have this game (checks every minute)')}
              onClick={() => useStore.getState().go({ name: 'game', fid: String(query.fid) })}
            >
              {t('Game breakdown')}
            </Button>
          )}
          <Button onClick={() => void window.BA.toggleOverlay()} keys={config?.hotkeys.overlayToggle} disabled={!config?.overlayEnabled}>
            {t(overlay?.visible ? 'Hide overlay' : 'Show overlay')}
          </Button>
          <Button onClick={() => void window.BA.queryRoster(true)} keys="Ctrl+R" disabled={!cards.length && !live}>{t("Scout again")}</Button>
        </div>
      </header>}

      {query.pass != null && (
        <div className="progress" role="progressbar" aria-valuenow={query.done} aria-valuemax={query.total}>
          <span className="stage">{tf('Step {n} of {m}', { n: query.step ?? query.pass, m: query.steps ?? 3 })}</span>
          <div className="progress-bar">
            <span style={{ width: (query.total ? (query.done / query.total) * 100 : 0) + '%' }} />
          </div>
          <span>
            {query.side ? t(query.side === 'enemy' ? 'Enemy team' : 'Your team') + ', ' + t(PASS_TEXT[query.pass]).toLowerCase() : t(PASS_TEXT[query.pass])}: {query.done}{' '}{t("of")}{' '}{query.total}
          </span>
        </div>
      )}

      {pg && !scoutView ? (
        // The match that just ended: every player's stats in it, like the Game page (open a row for their units)
        <GameTeams game={pg.game} meId={meId} />
      ) : !cards.length ? (
        <Empty logFound={!!status?.logFound} toggle={config?.hotkeys.overlayToggle || ''} />
      ) : (
        <div className="teams">
          <MarkedBanner cards={cards} />
          {/* Each team is one block: the table, then its breakdown (team opening and warnings, then each player) */}
          {teams.enemy.length > 0 && (
            <div className="team-block enemy">
              <TeamTable title={t(teams.yourTeam ? 'Enemy team' : 'Team Bravo')} side="enemy" cards={teams.enemy} won={wonOf(teams.enemy)} {...tp} />
              <Breakdown title={t('Breakdown')} cards={teams.enemy} colors={colors} />
            </div>
          )}
          {teams.yours.length > 0 && (
            <div className="team-block ally">
              <TeamTable title={t(teams.yourTeam ? 'Your team' : 'Team Alpha')} side="ally" cards={teams.yours} won={wonOf(teams.yours)} {...tp} />
              <Breakdown title={t('Breakdown')} cards={teams.yours} colors={colors} />
            </div>
          )}
          {teams.unknown.length > 0 && <TeamTable title={t("Players (teams not picked yet)")} side="none" cards={teams.unknown} {...tp} />}
        </div>
      )}
    </div>
  )
}

function TeamTable({
  title,
  side,
  cards,
  open,
  toggle,
  minMinutes,
  colors,
  post,
  won,
  swings
}: {
  /** After the match: this team's result (null: not known) */
  won?: boolean | null
  swings?: Map<string, Swing> | null
  title: string
  side: 'ally' | 'enemy' | 'none'
  cards: PlayerCard[]
  open: string[]
  toggle: (id: string) => void
  minMinutes: number
  colors: Map<string, string>
  post: Map<string, PostGameRow> | null
}): React.JSX.Element {
  const d = cards.map(derive)
  return (
    // Same team block as the Game page: name, flag, team averages on the right
    <section className={'team game-team ' + side}>
      <div className="game-team-head">
        <span className="game-team-name">{title}</span>
        {won != null && <ResultRibbon won={won} />}
        <Flag nation={teamFlag(d.map((x) => x.nation))} />
        <span className="game-team-stats">
          <span>{t('Average ELO')} <b>{fmtElo(avg(d.map((x) => x.elo)))}</b></span>
          <span>{t('Average skill')} <b>{fmtSkill(avg(d.map((x) => x.skill)))}</b></span>
        </span>
      </div>
      <div className={'ptable' + (post ? ' post' : '') + (swings && swings.size > 0 ? ' swing' : '')} role="table">
        <div className="prow head" role="row">
          <span>{post ? '#' : ''}</span>
          <span title={t("Side they played in their latest game")}>{t("Deck")}</span>
          <span>{t("Player")}</span>
          {post && <span className="num" title={t('Their score in the match that just ended, 0 to 10 against the others')}>{t('Score')}</span>}
          <span className="num">{t("ELO")}</span>
          {swings && swings.size > 0 && <span className="num" title={t('Estimate')}>{t('Win / Loss')}</span>}
          <span className="num" title={t("Career win rate")}>{t("Win rate")}</span>
          <span className="num" title={tf('Destruction ÷ losses, games of {n}+ min only', { n: minMinutes })}>K/D</span>
          <span className="num" title={tf('Skill for their ELO, 1–10, from their last 30 rated games of {n}+ min', { n: minMinutes })}>{t("Skill")}</span>
          <span title={t("Last 10 games, oldest to newest. Greener = better, redder = worse. Short squares are losses.")}>{t("Last 10")}</span>
        </div>
        {cards.map((c, i) => (
          <Row key={c.id} card={c} d={d[i]} open={open.includes(c.id)} onToggle={() => toggle(c.id)} minMinutes={minMinutes} color={colors.get(c.id)} post={post ? (post.get(c.id) ?? null) : undefined} swing={swings && swings.size > 0 ? (swings.get(c.id) ?? null) : undefined} />
        ))}
      </div>
    </section>
  )
}

function Row({
  card,
  d,
  open,
  onToggle,
  minMinutes,
  color,
  post,
  swing
}: {
  /** Predicted ELO change for a win / loss */
  swing?: Swing | null
  card: PlayerCard
  d: ReturnType<typeof derive>
  open: boolean
  onToggle: () => void
  minMinutes: number
  color?: string
  /** undefined: no post-game column; null: this player isn't in the game data */
  post?: PostGameRow | null
}): React.JSX.Element {
  const go = useStore((s) => s.go)
  const mark = useMark(card.id, card)
  const gmark = useGlobal(card.id, card)
  const fid = useStore((s) => s.query.fid)
  return (
    <div className={'prow-wrap' + (open ? ' open' : '')}>
      <button type="button" className={'prow' + (card.isMe ? ' me' : '')} role="row" aria-expanded={open} onClick={onToggle} title={open ? 'Hide details' : 'Show details'}>
        {/* Like the Game page: place first (after a match), then the deck, then ▸ and the name */}
        <span className="post-place">{post ? <PlaceTag place={post.place} award={post.award} /> : null}</span>
        <span>
          <Flag nation={d.nation} share={card.nation?.usShare} loading={card.nationState === 'loading'} />
        </span>
        <span className="pname">
          <span className="gd-chev" aria-hidden>
            {open ? '▾' : '▸'}
          </span>
          <span className="n" style={{ color: readable(color) }}>
            {card.name || card.id}
          </span>
          {!!latestDeck(card)?.warnings.filter((w) => w.level === 'high' || w.level === 'med').length && (
            <span className="row-warn" title={latestDeck(card)?.warnings.map((w) => warnText(w, false)).join('\n')}>
              <WarnIcon level={latestDeck(card)?.warnings.some((w) => w.level === 'high') ? 'high' : 'med'} />
              {latestDeck(card)?.warnings.filter((w) => w.level === 'high' || w.level === 'med').length}
            </span>
          )}
          <LevelTag level={d.level} />
          <SmurfTag flag={smurfCheck(card.basic, card.level)} />
          <InactiveTag card={card} />
          <GlobalTag g={gmark} name={card.name} />
          {!card.isMe && <MarkTag mark={mark} name={card.name} />}
          {card.isMe && <span className="tag you">{t("You")}</span>}
          <MetTag met={card.met} />
          {d.loadingBasic && <Spinner />}
          {card.basicState === 'error' && <span className="err">{card.error || 'Not found'}</span>}
        </span>
        {post !== undefined && (
          <span className="num post-game">
            {post == null ? <span className="dim">—</span> : post.inactive ? <span className="dim">AFK</span> : (
              <>
                <Score v={post.score} />
              </>
            )}
          </span>
        )}
        <span className="num">
          <EloBlock elo={d.elo} avg={d.eloAvg} change={d.eloChange} />
        </span>
        {swing !== undefined && (
          <span className="num swing-cell">
            {swing && (<><i className="up">+{swing.win}</i><i className="down">−{swing.loss}</i></>)}
          </span>
        )}
        <span className={'num big ' + wrCls(d.row.winRate)} title={d.basic ? tf('Last {n} games: {w} wins', { n: d.row.rated, w: d.row.wins ?? 0 }) + '\n' + tf('All time: {p} in {n} games', { p: fmtPct(d.winRate), n: d.basic.games }) : undefined}>
          {fmtPct(d.row.winRate)}
        </span>
        <span className="num">
          <KdValue kd={d.row.kd} band={d.row.kdBand} games={d.row.kdGames} minMinutes={minMinutes} career={d.kd} />
        </span>
        <span className="num">
          <SkillBadge value={d.skill} tier={d.tier} loading={d.loadingForm} noRated={card.skillState === 'done' && !card.skill} sharpening={card.unitsState === 'loading'} />
        </span>
        <span>
          <ResultDots dots={d.dots} mapName={mapNamer(card)} loading={d.loadingBasic} />
        </span>
      </button>
      {open && (
        <div className="prow-drop">
          <MarkBox pid={card.id} name={card.name} fid={fid} isMe={card.isMe} />
          <PlayerDrop card={card} open={open} minMinutes={minMinutes} onProfile={() => go({ name: 'player', id: card.id, label: card.name })} />
        </div>
      )}
    </div>
  )
}

function Empty({ logFound, toggle }: { logFound: boolean; toggle: string }): React.JSX.Element {
  const go = useStore((s) => s.go)
  if (!logFound) {
    return (
      <div className="empty">
        <h2>{t("Point BA Scout at your game folder")}</h2>
        <p>{t("BA Scout reads Broken Arrow's game log to see who's in your match. Set the folder once in Settings.")}</p>
        <Button kind="primary" onClick={() => go({ name: 'settings' })}>{t("Open settings")}</Button>
      </div>
    )
  }
  return (
    <div className="empty">
      <h2>{t("Waiting for a match")}</h2>
      <p>{t("Queue up as usual. When the match loads, every player is looked up, and the overlay appears over the game once the basic stats are in.")}</p>
      <div className="empty-keys">
        <span>
          <Keys combo={toggle} />{' '}{t("show or hide the overlay")}</span>
        <span>
          <Keys combo="Ctrl+2" />{' '}{t("look someone up now")}</span>
      </div>
      <Button onClick={() => void window.BA.overlaySimulate()}>{t("Simulate a full lobby on the overlay")}</Button>
      <p className="dim small">{t("The overlay needs the game in Borderless or Windowed mode.")}</p>
    </div>
  )
}

/** The flag most of a team played */
function teamFlag(ns: ('US' | 'RU' | null | undefined)[]): 'US' | 'RU' | null {
  const us = ns.filter((n) => n === 'US').length
  const ru = ns.filter((n) => n === 'RU').length
  return us === 0 && ru === 0 ? null : us >= ru ? 'US' : 'RU'
}
