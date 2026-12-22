// One player in depth: numbers, ELO trend, playstyle, your history with them, maps, recent games
import { useEffect, useState } from 'react'
import type { PlayerCard, LinkedAccount } from '@shared/ipc'
import { useStore } from '../store'
import { DecksPanel } from '../components/Decks'
import { Button, Spinner } from '../components/ui'
import { Flag, InactiveTag, LevelTag, ResultDots, SkillBadge, inactiveText } from '../components/PlayerBits'
import PlayerDrop, { mapNamer } from '../components/PlayerDrop'
import { TIERS, ago, derive, fmtElo, fmtKd, fmtPct, metSummary } from '../lib/format'
import { t, tf } from '../lib/i18n'
import { GlobalTag, MarkBox, MarkTag, useGlobal, useMark } from '../components/Marks'
import { FavStar } from './Favourites'
import { FightId, useGamesWithMe } from '../components/GameBits'
import { ABNORMAL_MIN_GAMES, kdCls, wrCls } from '@shared/stats/basic'

export default function PlayerPage({ id, label }: { id: string; label?: string }): React.JSX.Element {
  const goBack = useStore((s) => s.goBack)
  const go = useStore((s) => s.go)
  const minMinutes = useStore((s) => s.config?.kdMinMinutes || 20)
  const live = useStore((s) => s.query.cards.find((c) => c.id === id))
  const [card, setCard] = useState<PlayerCard | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const load = async (refresh = false): Promise<void> => {
    setBusy(true)
    setError(null)
    try {
      setCard(await window.BA.getPlayerCard(id, { name: label || live?.name, refresh }))
    } catch (e) {
      setError(String((e as Error)?.message || e))
    } finally {
      setBusy(false)
    }
  }

  useEffect(() => {
    // If the live roster already has a finished card, show that instantly
    if (live && live.infoState === 'done' && live.skillState === 'done') setCard(live)
    else void load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id])

  const c = card || live || null
  // Your own accounts (not only the one in the current match)
  const [mine, setMine] = useState(false)
  useEffect(() => {
    let on = true
    void window.BA.getAccounts().then((st) => on && setMine(st.accounts.some((a) => a.id === id && !a.notMine)))
    return () => { on = false }
  }, [id])
  const isMe = !!c?.isMe || mine
  const d = c ? derive(c) : null
  const tier = d?.tier ? TIERS[d.tier] : null
  const info = c?.info
  // Games you played in too get a You tag (not on your own profile: that's every game)
  const meIds = useStore((s) => s.status?.me?.id)
  const withMe = useGamesWithMe(id === meIds ? [] : (info?.recentMatches || []).map((m) => String(m.matchId)))
  const mark = useMark(id, c)
  const gmark = useGlobal(id, c)
  const liveFid = useStore((s) => (s.query.cards.some((x) => x.id === id) ? s.query.fid : null))
  // Full games still downloading for this player: skill may still sharpen
  const [unitsLoading, setUnitsLoading] = useState(false)
  useEffect(
    () =>
      window.BA.on('units:update', (u) => {
        if (u.pid !== id) return
        setUnitsLoading(!!u.loading)
        // Done: skill re-scored from the full games just stored (no requests)
        if (!u.loading) void window.BA.rescorePlayer(id).then((r) => r && setCard((c) => (c ? { ...c, skill: r.skill, dots: r.dots } : c)))
      }),
    [id]
  )
  // Never leave the mark on if the lookup fails without a last update
  useEffect(() => {
    if (!unitsLoading) return
    const t = setTimeout(() => setUnitsLoading(false), 90_000)
    return () => clearTimeout(t)
  }, [unitsLoading])
  // Accounts this player chose to show as theirs
  const [linked, setLinked] = useState<LinkedAccount[] | null>(null)
  const globalList = useStore((s) => s.global)
  useEffect(() => {
    void window.BA.globalLinked(id).then(setLinked)
  }, [id, globalList])
  const me = linked?.find((a) => a.pid === id)
  const others = linked?.filter((a) => a.pid !== id) || []

  return (
    <div className="page">
      <header className="page-head">
        <div className="title-row">
          <Button kind="quiet" onClick={goBack} keys="Esc">{t("Back")}</Button>
          <div>
            <h1 className="player-h1">
              {c && <Flag nation={d?.nation ?? null} share={c.nation?.usShare} />}
              {c?.name || label || 'Player'}
              {!c?.isMe && <FavStar id={id} name={c?.name || label || ''} />}
              {d && <LevelTag level={d.level} />}
              {c?.isMe && <span className="tag you">{t("You")}</span>}
              <GlobalTag g={gmark} name={c?.name} />
              {!c?.isMe && <MarkTag mark={mark} name={c?.name} />}
            </h1>
            <p className="sub mono">{id}</p>
            {others.length > 0 && (
              <p className="sub linked">
                {me?.role === 'smurf' ? t('Smurf. Same player as') : t('Same player as')}{' '}
                {others.map((a, i) => (
                  <span key={a.pid}>
                    {i > 0 && ', '}
                    <button type="button" className="linkish" onClick={() => useStore.getState().go({ name: 'player', id: a.pid, label: a.name })}>
                      {a.name || a.pid}
                    </button>
                    {a.role && <span className={'tag ' + a.role}>{t(a.role)}</span>}
                  </span>
                ))}
              </p>
            )}
          </div>
        </div>
        <div className="head-actions">
          <Button onClick={() => void window.BA.openExternal('https://dash.batrace.top/player/' + id)}>{t("Open on BATRACE")}</Button>
          <Button
            onClick={() => {
              void load(true)
              void window.BA.globalRefresh().then(async (st) => useStore.getState().setGlobal({ state: st, list: await window.BA.globalList() }))
            }}
            disabled={busy}
          >
            {t(busy ? 'Loading…' : 'Reload')}
          </Button>
        </div>
      </header>

      <MarkBox pid={id} name={c?.name || label || ''} fid={liveFid} isMe={!!c?.isMe} />

      {error && <p className="warn-text">{t("Couldn't load this player:")}{' '}{error}</p>}
      {!c && busy && (
        <p className="dim">
          <Spinner />{' '}{t("Loading player…")}</p>
      )}

      {c && !busy && (c.inactive || (c.basicState === 'done' && (c.basic?.historyGames ?? 0) === 0 && (c.basic?.games ?? 0) > 0)) && (
        // BATRACE knows the player (rating, rated games) but has no recent games: say so, so an empty page doesn't look broken
        <p className="inactive-note">
          <InactiveTag card={{ ...c, inactive: true }} /> {inactiveText(c).split('\n').join(' ')}
        </p>
      )}

      {c && d && (
        <>
          <div className="tiles">
            <div className="tile skill-tile">
              <SkillBadge value={d.skill} tier={d.tier} size="lg" loading={busy && !c.skill} noRated={c.skillState === 'done' && !c.skill} sharpening={!!c.skill && (unitsLoading || c.unitsState === 'loading')} />
              <div>
                <span className="tile-l">{t("Skill")}</span>
                <b>{tier ? t(tier.label) : c.skillState === 'done' ? t('No rated games') : '—'}</b>
                <small>{c.skill && (unitsLoading || c.unitsState === 'loading') ? t('Sharpening… exact game scores coming in') : c.skill ? tf('For their ELO, likely {a}–{b}', { a: c.skill.range[0].toFixed(1), b: c.skill.range[1].toFixed(1) }) : t('Needs recent rated games')}</small>
              </div>
            </div>
            <Tile
              label="ELO"
              value={fmtElo(d.elo)}
              sub={[d.eloAvg != null ? `${t('avg')} ${d.eloAvg}` : '', d.eloChange != null ? `${d.eloChange >= 0 ? '▲' : '▼'} ${Math.abs(d.eloChange)} ${tf('last {n}', { n: d.basic?.recent.rated || 0 })}` : ''].filter(Boolean).join(', ')}
            />
            <Tile label="Win rate" value={fmtPct(d.winRate)} cls={wrCls(d.winRate)} sub={t(d.basic?.winFrom === 'history' ? 'recent history' : 'career')} />
            <Tile label="K/D" value={fmtKd(d.kd)} cls={kdCls(d.kdBand)} sub={d.kdBand.label || (d.kdBand.abnormal && d.kdGames >= ABNORMAL_MIN_GAMES) ? t(d.kdBand.label || 'Abnormal K/D') : tf('{n} games of {m}+ min', { n: d.kdGames, m: minMinutes })} />
            <Tile label={d.basic?.winFrom === 'career' ? 'Career games' : 'Rated games'} value={d.games != null ? String(d.games) : '—'} />
          </div>

          <section className="panel">
            <h3>{t("Breakdown")}</h3>
            <PlayerDrop card={c} open minMinutes={minMinutes} allNations />
          </section>

          <div className="grid2">
            <section className="panel">
              <h3>{t("ELO, last")}{' '}{Math.min(20, info?.recentMatches.length || 0)}{' '}{t("games")}</h3>
              <EloChart points={(info?.recentMatches || []).slice().reverse().map((m) => ({ elo: m.eloAfter, win: m.win }))} />
              <div className="form-line">
                <ResultDots dots={d.dots} mapName={mapNamer(c)} />
                <span className="dim">{t("Last 10, oldest to newest")}</span>
              </div>
            </section>

            <section className="panel">
              <h3>{t("Most used units, career")}</h3>
              {!!info?.favUnits.length && (
                <table className="tbl">
                  <thead>
                    <tr>
                      <th>{t("Top units")}</th>
                      <th className="num">{t("Damage")}</th>
                      <th className="num">{t("Deployed")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {info.favUnits.map((u) => (
                      <tr key={u.name}>
                        <td>{u.name}</td>
                        <td className="num">{u.damage.toLocaleString()}</td>
                        <td className="num">{u.spawns}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </section>

            <section className="panel">
              <h3>{t("Played with before")}</h3>
              <MetPanel card={c} />
            </section>

          </div>

          <section className="panel">
            <h3>{t("Recent games")}</h3>
            {info?.recentMatches.length ? (
              <table className="tbl">
                <thead>
                  <tr>
                    <th>{t("Result")}</th>
                    <th className="num">{t("ELO after")}</th>
                    <th className="num">{t("Change")}</th>
                    <th className="num">K/D</th>
                    <th className="num">{t("Destroyed")}</th>
                    <th className="num">{t("Lost")}</th>
                    <th className="num">{t("Zones")}</th>
                    <th className="num">{t("When")}</th>
                  </tr>
                </thead>
                <tbody>
                  {info.recentMatches.map((m) => (
                    <tr
                      key={String(m.matchId)}
                      className="clickable"
                      tabIndex={0}
                      title={t('Open this game')}
                      onClick={() => go({ name: 'game', fid: String(m.matchId) })}
                      onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), go({ name: 'game', fid: String(m.matchId) }))}
                    >
                      <td>
                        <span className={'res ' + (m.win ? 'w' : 'l')}>{t(m.win ? 'Win' : 'Loss')}</span>
                        {withMe.has(String(m.matchId)) && <span className="tag you" title={t('You played in this game')}>{t('You')}</span>}
                        {m.matchId != null && <FightId id={m.matchId} compact />}
                      </td>
                      <td className="num">{fmtElo(m.eloAfter)}</td>
                      <td className={'num ' + (m.eloDelta == null ? '' : m.eloDelta >= 0 ? 'good' : 'bad')}>
                        {m.eloDelta == null ? '—' : (m.eloDelta > 0 ? '+' : '') + m.eloDelta}
                      </td>
                      <td className="num">{fmtKd(m.kd)}</td>
                      <td className="num">{Math.round(m.destruction).toLocaleString()}</td>
                      <td className="num">{Math.round(m.losses).toLocaleString()}</td>
                      <td className="num">{m.objectives}</td>
                      <td className="num dim">{ago(m.endTime < 1e12 ? m.endTime * 1000 : m.endTime)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <p className="dim">{t("No recent games.")}</p>
            )}
          </section>
        </>
      )}
      {/* Your own profile: your decks on this PC, and copying them to your other accounts */}
      {isMe && <DecksPanel />}
    </div>
  )
}


function Tile({ label, value, cls, sub }: { label: string; value: string; cls?: string; sub?: string }): React.JSX.Element {
  return (
    <div className="tile">
      <span className="tile-l">{t(label)}</span>
      <span className={'tile-v ' + (cls || '')}>{value}</span>
      {sub && <span className="tile-s">{sub}</span>}
    </div>
  )
}

function MetPanel({ card }: { card: PlayerCard }): React.JSX.Element {
  const m = card.met
  const s = metSummary(m)
  if (!m || !s) return <p className="dim">{t("You haven't been in a match with this player (since BA Scout started tracking).")}</p>
  return (
    <div className="met-panel">
      <div className="met-nums">
        <div>
          <b>{m.matches}</b>
          <span>{t("games together")}</span>
        </div>
        <div>
          <b>
            {m.withWin}–{m.withLose}
          </b>
          <span>{t("on your team (W–L)")}</span>
        </div>
        <div>
          <b>
            {m.vsWin}–{m.vsLose}
          </b>
          <span>{t("against you (your W–L)")}</span>
        </div>
      </div>
      <p className="dim">{t("Last seen")}{' '}{ago(m.lastSeen)}
        {m.names.length > 1 ? tf('. Also played as {names}.', { names: m.names.filter((n) => n !== card.name).join(', ') }) : '.'}
      </p>
    </div>
  )
}

/** Simple ELO line; green/red dots for wins/losses */
function EloChart({ points }: { points: { elo: number | null; win: boolean }[] }): React.JSX.Element {
  const pts = points.filter((p): p is { elo: number; win: boolean } => p.elo != null)
  if (pts.length < 2) return <p className="dim">{t("Not enough games for a trend.")}</p>
  const W = 520
  const H = 140
  const pad = 14
  const lo = Math.min(...pts.map((p) => p.elo))
  const hi = Math.max(...pts.map((p) => p.elo))
  const span = Math.max(20, hi - lo)
  const x = (i: number): number => pad + (i * (W - pad * 2)) / (pts.length - 1)
  const y = (v: number): number => H - pad - ((v - lo) / span) * (H - pad * 2)
  const d = pts.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(p.elo).toFixed(1)}`).join(' ')
  return (
    <svg className="elo-chart" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`ELO from ${Math.round(pts[0].elo)} to ${Math.round(pts[pts.length - 1].elo)}`}>
      <line x1={pad} x2={W - pad} y1={y(lo)} y2={y(lo)} className="grid" />
      <line x1={pad} x2={W - pad} y1={y(hi)} y2={y(hi)} className="grid" />
      <text x={W - pad} y={y(hi) - 4} textAnchor="end" className="axis">
        {Math.round(hi)}
      </text>
      <text x={W - pad} y={y(lo) + 12} textAnchor="end" className="axis">
        {Math.round(lo)}
      </text>
      <path d={d} className="line" />
      {pts.map((p, i) => (
        <rect key={i} x={x(i) - 3} y={y(p.elo) - 3} width={6} height={6} className={p.win ? 'w' : 'l'}>
          <title>
            {t(p.win ? 'Win' : 'Loss') + ', ' + Math.round(p.elo)}
          </title>
        </rect>
      ))}
    </svg>
  )
}
