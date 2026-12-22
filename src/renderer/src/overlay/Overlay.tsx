// The in-game overlay: both teams side by side, one compact line per player with the main numbers
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { MatchNations, AppStatus, OverlayState, PlayerCard, QueryState, Settings } from '@shared/ipc'
import Breakdown, { WarnIcon, latestDeck } from '../components/Breakdown'
import { palette, readable, slotColors } from '../lib/colors'
import { Keys, Spinner } from '../components/ui'
import { Flag, InactiveTag, KdValue, ResultDots, SkillBadge, SmurfTag } from '../components/PlayerBits'
import { mapNamer } from '../components/PlayerDrop'
import { avg, derive, fmtDelta, fmtElo, fmtPct, fmtSkill, metSummary, splitTeams } from '../lib/format'
import { demoCards } from '../lib/demo'
import { Hat, winterOn } from '../components/Winter'
import { setLang, t, tf, warnText } from '../lib/i18n'
import { GlobalTag, MarkTag, MarkedBanner } from '../components/Marks'
import { smurfCheck, wrCls } from '@shared/stats/basic'
import { usePostGameView } from '../components/GameBits'
import { eloSwings, type Swing } from '@shared/stats/eloSwing'

export default function Overlay(): React.JSX.Element {
  const [query, setQuery] = useState<QueryState | null>(null)
  const [ov, setOv] = useState<OverlayState | null>(null)
  const [config, setConfig] = useState<Settings | null>(null)
  const [status, setStatus] = useState<AppStatus | null>(null)
  /** Breakdown page: enemy first, the hotkey flips to allies */
  const [page, setPage] = useState<'enemy' | 'ally'>('enemy')
  const root = useRef<HTMLDivElement>(null)
  const scaleRef = useRef(1)

  useEffect(() => {
    void window.BA.getQueryState().then(setQuery)
    void window.BA.getOverlayState().then(setOv)
    void window.BA.getConfig().then(setConfig)
    void window.BA.getStatus().then(setStatus)
    const offs = [
      window.BA.on('app:status', () => void window.BA.getStatus().then(setStatus)),
      window.BA.on('overlay:breakdownPage', () => setPage((p) => (p === 'enemy' ? 'ally' : 'enemy'))),
      window.BA.on('query:state', setQuery),
      window.BA.on('query:card', (c) => setQuery((q) => (q ? { ...q, cards: q.cards.map((x) => (x.id === c.id ? { ...x, ...c } : x)) } : q))),
      window.BA.on('overlay:state', setOv),
      window.BA.on('config:changed', setConfig)
    ]
    return () => offs.forEach((f) => f())
  }, [])

  // Tell the main process how big we are so the window fits the content exactly
  useLayoutEffect(() => {
    const el = root.current
    if (!el) return
    const report = (): void => {
      const r = el.getBoundingClientRect()
      void window.BA.overlayResize(Math.ceil(r.width), Math.ceil(r.height))
    }
    const ro = new ResizeObserver(report)
    ro.observe(el)
    report()
    return () => ro.disconnect()
  }, [])

  const preview = !!ov?.preview
  // Preview / simulation always shows the sample lobby, even if a real one is loaded
  const demo = useMemo(() => (preview ? demoCards(ov?.previewSeed ?? 1) : []), [preview, ov?.previewSeed])
  const cards: PlayerCard[] = preview ? demo : query?.cards || []
  const teams = splitTeams(cards)
  const interactive = !!ov?.interactive
  const cols = { skill: true, elo: true, kd: true, winRate: true, form: true, met: true, nation: true, ...(config?.overlayColumns || {}) }
  const hk = config?.hotkeys
  const minMinutes = config?.kdMinMinutes || 20
  const colors = slotColors(cards, palette(config, status))
  // After the match, once BATRACE has the game: each flag switches to the nation that player actually played
  const pg = usePostGameView(!preview && query?.endedAt ? query.fid : null)
  const played = useMemo(() => {
    if (!pg) return null
    const m = new Map<string, 'US' | 'RU' | null>()
    for (const p of [...pg.game.teams[0], ...pg.game.teams[1]]) m.set(p.id, p.side === 'USA' ? 'US' : p.side === 'Russia' ? 'RU' : null)
    return m
  }, [pg])
  // Predicted ELO change for a win / loss (both teams known, match not over)
  const swings = useMemo(
    () => (teams.yours.length && teams.enemy.length && !query?.endedAt ? eloSwings([teams.yours.map((c) => ({ id: c.id, elo: derive(c).elo })), teams.enemy.map((c) => ({ id: c.id, elo: derive(c).elo }))]) : null),
    [teams, query?.endedAt]
  )
  const tp = { cols, minMinutes, colors, nations: query?.nations ?? null, interactive, played, swings }
  const showBd = config?.overlayBreakdown !== false && cards.length > 0 && (teams.enemy.length > 0 || teams.yours.length > 0)
  const bdCards = page === 'enemy' && teams.enemy.length ? teams.enemy : teams.yours.length ? teams.yours : teams.enemy
  const bdIsEnemy = bdCards === teams.enemy

  setLang(config?.language)
  scaleRef.current = Number(config?.overlayScale) || 1
  const bgAlpha = Math.max(0, Math.min(1, config?.overlayOpacity ?? 0.5))

  /** Interactive mode: drag an edge or corner to resize */
  const startResize = (e: React.PointerEvent<HTMLDivElement>, dir: 'l' | 'r' | 'b' | 'bl' | 'br'): void => {
    e.preventDefault()
    const el = e.currentTarget
    el.setPointerCapture(e.pointerId)
    const sx = e.screenX
    const sy = e.screenY
    const w = Math.max(200, window.outerWidth)
    const h = Math.max(100, window.outerHeight)
    const s0 = scaleRef.current
    let s = s0
    let frame = 0
    const move = (ev: PointerEvent): void => {
      const dx = (ev.screenX - sx) / w
      const dy = (ev.screenY - sy) / h
      const grow = dir === 'l' ? -dx : dir === 'r' ? dx : dir === 'b' ? dy : dir === 'bl' ? Math.max(-dx, dy) : Math.max(dx, dy)
      s = Math.round(Math.max(0.6, Math.min(1.8, s0 * (1 + grow))) * 100) / 100
      if (!frame)
        frame = requestAnimationFrame(() => {
          frame = 0
          void window.BA.overlayScaleLive(s)
        })
    }
    const up = (): void => {
      el.removeEventListener('pointermove', move)
      cancelAnimationFrame(frame)
      void window.BA.setConfig({ overlayScale: s })
    }
    el.addEventListener('pointermove', move)
    el.addEventListener('pointerup', up, { once: true })
    el.addEventListener('lostpointercapture', up, { once: true })
  }

  return (
    <div ref={root} className={'ov' + (interactive ? ' interactive' : '') + (winterOn(config?.winterTheme) ? ' winter' : '')} style={{ ['--ov-bg' as string]: String(bgAlpha) }}>
      {interactive && (
        <>
          <div className="ov-grip l" onPointerDown={(e) => startResize(e, 'l')} title={t("Drag to resize")} />
          <div className="ov-grip r" onPointerDown={(e) => startResize(e, 'r')} title={t("Drag to resize")} />
          <div className="ov-grip b" onPointerDown={(e) => startResize(e, 'b')} title={t("Drag to resize")} />
          <div className="ov-grip bl" onPointerDown={(e) => startResize(e, 'bl')} title={t("Drag to resize")} />
          <div className="ov-grip br" onPointerDown={(e) => startResize(e, 'br')} title={t("Drag to resize")} />
        </>
      )}
      <div className="ov-head">
        <span className="ov-brand">{winterOn(config?.winterTheme) && <Hat className="ov-hat" />}{t("BA Scout")}</span>
        <span className="ov-map">{preview ? t('Simulated lobby') : query?.map || t(cards.length ? 'Lobby' : 'Waiting for a match')}</span>
        {!preview && cards.length > 0 && query?.endedAt && <span className="ov-over" title={t('Kept here until your next match starts')}>{t('Match over')}</span>}
        {!preview && query?.pass != null && (
          <span className="ov-prog">
            <Spinner /> {query.side ? t(query.side === 'enemy' ? 'Enemy' : 'Allies') + ' ' : ''}{t(query.pass === 1 ? 'Basics' : query.pass === 2 ? 'Form' : query.pass === 4 ? 'Decks' : 'Nations')} {query.done}/{query.total}
          </span>
        )}
        {/* Locking / unlocking must not change the overlay's width (it made the window grow and shrink on the right, and shift when centred) */}
        <span className="ov-hint">{interactive ? t('Drag here to move, edges to resize') : ''}</span>
        <span className="ov-keys">
          {hk?.overlayInteract && (
            <>
              <Keys combo={hk.overlayInteract} small />{' '}
              <span className="ov-swap">
                <span className={interactive ? '' : 'off'}>{t('lock')}</span>
                <span className={interactive ? 'off' : ''}>{t('click')}</span>
              </span>
            </>
          )}
          {hk?.overlayToggle && (
            <>
              <Keys combo={hk.overlayToggle} small /> <span>{t("close")}</span>
            </>
          )}
        </span>
        {/* Click mode only: in click-through mode the overlay never sees the mouse (no mouse hook, so no input delay in the game) */}
        {interactive && (
          <button type="button" className="ov-close" title={t("Close overlay")} aria-label={t("Close overlay")} onClick={() => void window.BA.toggleOverlay(false)}>
            ×
          </button>
        )}
      </div>

      {cards.length > 0 && <MarkedBanner cards={cards} overlay />}
      {cards.length > 0 && (
        <div className="ov-teams">
          {teams.yours.length > 0 && <Team title={teams.yourTeam ? t('Your team') : 'Alpha'} side="ally" cards={teams.yours} {...tp} />}
          {teams.enemy.length > 0 && <Team title={teams.yourTeam ? t('Enemy team') : 'Bravo'} side="enemy" cards={teams.enemy} {...tp} />}
          {teams.unknown.length > 0 && <Team title={t("Lobby")} side="none" cards={teams.unknown} {...tp} />}
          {/* Under the enemy column only: wide on top, narrow below */}
          {showBd && (
            <div className={'ov-bd-cell' + (teams.yours.length && teams.enemy.length ? ' under-enemy' : '')}>
              <Breakdown
                compact
                title={t(bdIsEnemy ? 'Enemy breakdown' : 'Your team breakdown')}
                cards={bdCards}
                colors={colors}
                footer={
                  hk?.breakdownPage ? (
                    <span className="bd-page">
                      <Keys combo={hk.breakdownPage} small /> {t(bdIsEnemy ? 'allies' : 'enemies')}
                    </span>
                  ) : null
                }
              />
            </div>
          )}
        </div>
      )}
    </div>
  )
}

function Team({
  title,
  side,
  cards,
  cols,
  minMinutes,
  colors,
  nations,
  interactive,
  played,
  swings
}: {
  title: string
  side: 'ally' | 'enemy' | 'none'
  cards: PlayerCard[]
  cols: Settings['overlayColumns']
  minMinutes: number
  colors: Map<string, string>
  nations: MatchNations | null
  interactive: boolean
  played: Map<string, 'US' | 'RU' | null> | null
  swings: Map<string, Swing> | null
}): React.JSX.Element {
  const d = cards.map(derive)
  return (
    <div className={'ov-team ' + side}>
      <div className="ov-team-head">
        <b>
          {title}
          {side !== 'none' && nations && <TeamNation side={side} n={nations} interactive={interactive} />}
        </b>
        <span>{t("ELO")}{' '}{fmtElo(avg(d.map((x) => x.elo)))}
          {cols.skill && <> &nbsp;{t("Skill")} {fmtSkill(avg(d.map((x) => x.skill)))}</>}
        </span>
      </div>
      {cards.map((c, i) => {
        const x = d[i]
        const met = metSummary(c.met)
        // Rows don't open: no expand button or drop-down menu on the overlay (it widened the overlay in click mode)
        return (
          <div key={c.id} className="ov-item">
            <div className={'ov-row' + (c.isMe ? ' me' : '')}>
              {cols.nation && (played?.get(c.id) ? <Flag nation={played.get(c.id)!} title={t('Played this game')} /> : <Flag nation={x.nation} share={c.nation?.usShare} loading={c.nationState === 'loading'} />)}
              {cols.skill && <SkillBadge value={x.skill} tier={x.tier} loading={x.loadingForm} noRated={c.skillState === 'done' && !c.skill} sharpening={c.unitsState === 'loading'} />}
              <span className="ov-name">
                <span className="n" style={{ color: readable(colors.get(c.id)) }}>
                  {c.name || c.id}
                </span>
                {x.level != null && <span className="ov-lvl">{x.level}</span>}
                <SmurfTag flag={smurfCheck(c.basic, c.level)} short />
                {!(cols.kd && x.row.kd == null) && <InactiveTag card={c} short />}
                <GlobalTag g={c.globalMark} name={c.name} short />
                {!c.isMe && <MarkTag mark={c.mark} name={c.name} short />}
                {!!latestDeck(c)?.warnings.filter((w) => w.level === 'high' || w.level === 'med').length && (
                  <span className="row-warn" title={latestDeck(c)?.warnings.map((w) => warnText(w, false)).join('\n')}>
                    <WarnIcon level={latestDeck(c)?.warnings.some((w) => w.level === 'high') ? 'high' : 'med'} />
                  </span>
                )}
                {cols.met && met && (
                  <span className="ov-met" title={met.long}>
                    {c.met?.matches}×
                  </span>
                )}
              </span>
              {cols.elo && (
                <span className="num elo" title={x.eloAvg != null ? tf('Career average {n}', { n: x.eloAvg }) + (x.eloChange != null ? tf(', {d} over their last {n} rated', { d: fmtDelta(x.eloChange), n: x.basic?.recent.rated || 0 }) : '') : undefined}>
                  {x.loadingBasic && x.elo == null ? <Spinner /> : fmtElo(x.elo)}
                </span>
              )}
              {cols.elo && swings && (
                <span className="ov-swing-cell">{swings.get(c.id) && <EloSwing s={swings.get(c.id)!} />}</span>
              )}
              {cols.winRate && <span className={'num ' + wrCls(x.row.winRate)}>{fmtPct(x.row.winRate)}</span>}
              {cols.kd && (
                <span className="num">
                  {c.inactive && x.row.kd == null ? <InactiveTag card={c} short /> : <KdValue kd={x.row.kd} band={x.row.kdBand} games={x.row.kdGames} minMinutes={minMinutes} career={x.kd} compact />}
                </span>
              )}
              {cols.form && <ResultDots dots={x.dots} mapName={mapNamer(c)} />}
            </div>
          </div>
        )
      })}
    </div>
  )
}

/** The nation a team plays in this match (one per team) */
function TeamNation({ side, n, interactive }: { side: 'ally' | 'enemy'; n: MatchNations; interactive: boolean }): React.JSX.Element | null {
  const nat = side === 'ally' ? n.ally : n.enemy
  const name = (x: 'US' | 'RU'): string => t(x === 'US' ? 'USA' : 'Russia')
  if (side === 'ally') {
    if (!nat) return null
    const why =
      n.allyFrom === 'latest game'
        ? t('from your latest game (your deck is learned after one game with it)')
        : n.deck
          ? tf('your deck: {deck}', { deck: n.deck })
          : ''
    return (
      <span className="ov-nation" title={tf('Your team plays {side}', { side: name(nat) }) + (why ? ' (' + why + ')' : '') + '. ' + t('Breakdowns use only games on this side.')}>
        <Flag nation={nat} title={name(nat)} />
      </span>
    )
  }
  const guess = !n.enemySet
  const tip =
    (nat
      ? n.enemySet
        ? tf('You set the enemy team to {side}.', { side: name(nat) })
        : n.votes
          ? tf('Likely {side}: {a} of {b} enemies played it most lately.', { side: name(nat), a: n.votes.agree, b: n.votes.of })
          : ''
      : t('Enemy side not known yet.')) +
    ' ' +
    t('Breakdowns use only games on this side.') +
    ' ' +
    (interactive ? t('Click to switch.') : t('Press the click-mode key (F8) to switch it.'))
  const next: 'US' | 'RU' = nat === 'US' ? 'RU' : 'US'
  return (
    <span
      className={'ov-nation' + (guess ? ' guess' : '') + (interactive ? ' clickable' : '')}
      title={tip}
      onClick={interactive ? () => void window.BA.setEnemyNation(next) : undefined}
    >
      <Flag nation={nat} title={tip} />
      {nat && guess && <small>{t('likely')}</small>}
    </span>
  )
}

/** Small "+18 −30": predicted ELO change for a win / a loss */
function EloSwing({ s }: { s: Swing }): React.JSX.Element {
  return (
    <span className="ov-swing" title={tf('ELO if this team wins: +{w}, if it loses: −{l} (estimate)', { w: s.win, l: s.loss })}>
      <i className="up">+{s.win}</i>
      <i className="down">−{s.loss}</i>
    </span>
  )
}
