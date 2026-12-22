// What opens under a player: recent form (last 30 games), career totals, game by game, skill, history with you, maps, and the units they use
import type { PlayerCard } from '@shared/ipc'
import { MAP_BY_ID, gameMapName } from '@shared/maps'
import { kdBand, kdCls, wrCls } from '@shared/stats/basic'
import { TIERS, tierKey, dotColor, fmtDelta, fmtKd, fmtPct, metSummary } from '../lib/format'
import RecentUnitsPanel from './RecentUnits'
import { useGamesWithMe } from './GameBits'
import { Button } from './ui'
import { t, tf } from '../lib/i18n'

function shortAgo(t: number): string {
  const h = (Date.now() - t) / 3600e3
  return h < 1 ? tf('{n}m', { n: Math.max(1, Math.round(h * 60)) }) : h < 36 ? tf('{n}h', { n: Math.round(h) }) : tf('{n}d', { n: Math.round(h / 24) })
}

export function mapNamer(card: PlayerCard): (id: number) => string {
  const names = new Map<number, string>()
  for (const m of card.basic?.maps || []) if (!/^Map #/.test(m.name)) names.set(m.mapId, gameMapName(m.name))
  for (const m of card.info?.mapStats || []) if (m.name && !/^Map #/.test(m.name)) names.set(m.mapId, gameMapName(m.name))
  return (id) => MAP_BY_ID[id] || names.get(id) || 'Map #' + id
}

/** A number with a label under it */
function Stat({ label, value, cls, title, note }: { label: string; value: string; cls?: string; title?: string; note?: string }): React.JSX.Element {
  return (
    <div className="stat" title={title}>
      <b className={cls}>{value}</b>
      <span>
        {t(label)}
        {note && <em>{t(note)}</em>}
      </span>
    </div>
  )
}

export default function PlayerDrop({
  card,
  open,
  minMinutes,
  onProfile,
  compact,
  allNations
}: {
  card: PlayerCard
  open: boolean
  minMinutes: number
  onProfile?: () => void
  compact?: boolean
  /** Player page: USA / Russia tabs for their decks */
  allNations?: boolean
}): React.JSX.Element {
  const b = card.basic
  const r = b?.recent
  const mapName = mapNamer(card)
  const dots = (card.dots || []).slice().reverse() // newest first in the list
  const withMe = useGamesWithMe(card.isMe ? [] : dots.map((d) => d.fid))
  const s = card.skill
  const tier = s ? TIERS[tierKey(s.value) || 'average'] : null
  const met = metSummary(card.met)
  const n = card.nation
  const rkd = kdBand(r?.kd, r?.kdGames ?? null)
  const side = n?.current ? t(n.current === 'US' ? 'USA' : 'Russia') : null

  if (compact) {
    return (
      <div className="drop compact">
        <div className="drop-line">
          <span>{t("Last")}{' '}{r?.games || 0} <b className={wrCls(r?.winRate)}>{fmtPct(r?.winRate)}</b>
          </span>
          <span>
            K/D <b className={kdCls(rkd)}>{fmtKd(r?.kd)}</b>
          </span>
          {b?.eloChange != null && <b className={b.eloChange >= 0 ? 'up' : 'down'}>{fmtDelta(b.eloChange)}</b>}
        </div>
        <RecentUnitsPanel card={card} open={open} compact />
      </div>
    )
  }

  return (
    <div className="drop">
      <div className="drop-grid">
        <section>
          <h4 title={r && r.rated < r.games ? tf('{n} of them rated; win rate and ELO use the rated ones', { n: r.rated }) : undefined}>{tf('Last {n} games', { n: r?.games || 0 })}</h4>
          <div className="stats">
            <Stat label="Win rate" value={fmtPct(r?.winRate)} cls={wrCls(r?.winRate)} />
            <Stat label="K/D" value={fmtKd(r?.kd)} cls={kdCls(rkd)} title={t(rkd.note) + '\n' + tf('From {n} games of {m}+ min', { n: r?.kdGames ?? 0, m: minMinutes })} note={rkd.label || undefined} />
            <Stat label="ELO" value={b?.eloChange == null ? '—' : fmtDelta(b.eloChange)} cls={b?.eloChange == null ? '' : b.eloChange >= 0 ? 'up' : 'down'} />
          </div>
          <h4>{t("Career")}</h4>
          <div className="stats">
            <Stat label={b?.winFrom === 'history' ? 'Games found' : 'Games'} value={b?.games != null ? String(b.games) : '—'} title={b?.winFrom === 'history' ? t('BATRACE gave no career total; this is their match history') : undefined} />
            <Stat label="Avg ELO" value={b?.eloAvg != null ? String(b.eloAvg) : '—'} title={b?.eloAvgFrom === 'history' ? tf('Average over their last {n} rated games', { n: b.eloAvgGames }) : t('BATRACE career average')} />
            {b?.kdCareer != null && <Stat label="K/D, all games" value={fmtKd(b.kdCareer)} title={t("BATRACE's figure, includes short games")} />}
          </div>
          {side && (
            <p className="drop-note">{tf('Played {side} in their latest game', { side: side || '' })}{n && n.games >= 3 && n.usShare != null ? tf('; USA in {a} of their last {b}', { a: Math.round(n.usShare * n.games), b: n.games }) : ''}{t('.')}
            </p>
          )}
        </section>

        <section>
          <h4>{t("Game by game")}</h4>
          {dots.length ? (
            <div className="games-scroll">
            <table className="tbl games">
              <thead>
                <tr>
                  <th />
                  <th>{t("Result")}</th>
                  <th>{t("Map")}</th>
                  <th className="num">{t("Length")}</th>
                  <th className="num">K/D</th>
                  <th className="num">{t("ELO")}</th>
                  <th className="num">{t("Ago")}</th>
                </tr>
              </thead>
              <tbody>
                {dots.map((d) => (
                  <tr key={d.fid} className={d.early ? 'early' : ''}>
                    <td>
                      <i className="dot-sq" style={{ background: dotColor(d.score) }} />
                    </td>
                    <td>
                      {t(d.win == null ? 'Unrated' : d.victory ? `${d.victory === 'major' ? 'Major' : 'Minor'} ${d.win ? 'win' : 'loss'}` : d.win ? 'Win' : 'Loss')}
                      {withMe.has(d.fid) && <span className="tag you" title={t('You played in this game')}>{t('You')}</span>}
                    </td>
                    <td className="map">{d.mapId != null ? mapName(d.mapId) : ''}</td>
                    <td className="num dim">
                      {d.minutes ? Math.round(d.minutes) + 'm' : '—'}{d.early ? '*' : ''}
                    </td>
                    <td className="num">{fmtKd(d.kd)}</td>
                    <td className={'num ' + (d.eloDelta == null ? '' : d.eloDelta >= 0 ? 'up' : 'down')}>
                      {d.eloDelta == null ? '' : (d.eloDelta > 0 ? '+' : d.eloDelta < 0 ? '−' : '') + Math.abs(Math.round(d.eloDelta))}
                    </td>
                    <td className="num dim">{d.at ? shortAgo(d.at) : ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            </div>
          ) : (
            <p className="dim small">{t("No recent games.")}</p>
          )}
          {dots.some((d) => d.early) && <p className="drop-note">{tf("* Under {n} min, so it doesn't count for K/D or skill.", { n: minMinutes })}</p>}
        </section>

        <section>
          <h4>{t("Skill")}</h4>
          {s ? (
            <div className="skill-line">
              <b className={'tier-word ' + (tier?.cls || '')}>
                {s.value.toFixed(1)} {t(tier?.label || '')}
              </b>
              <span className="dim">{t("for their ELO, likely")}{' '}{s.range[0].toFixed(1)}–{s.range[1].toFixed(1)}{t(", from")}{' '}{s.matchCount}{' '}{t("rated games")}</span>
            </div>
          ) : (
            <p className="dim small">{t(card.skillState === 'done' ? 'No recent rated games.' : 'Working it out…')}</p>
          )}
          <h4>{t("With you")}</h4>
          <p className="drop-text">{met ? met.long : t("You haven't played with them before.")}</p>
          {!!b?.maps.length && (
            <>
              <h4>{t("Maps")}</h4>
              <table className="tbl maps">
                <thead>
                  <tr>
                    <th>{t("Map")}</th>
                    <th className="num">{t("Games")}</th>
                    <th className="num">{t("Won")}</th>
                  </tr>
                </thead>
                <tbody>
                  {b.maps.slice(0, 5).map((m) => (
                    <tr key={m.mapId}>
                      <td className="map">{mapName(m.mapId)}</td>
                      <td className="num dim">{m.games}</td>
                      <td className="num">{m.winRate}%</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </>
          )}
        </section>
      </div>

      <section className="drop-units">
        <h4>{t("Units they use")}</h4>
        <RecentUnitsPanel card={card} open={open} allNations={allNations} />
      </section>
      {onProfile && (
        <div className="drop-foot">
          <Button kind="quiet" onClick={onProfile}>{t("Full profile")}</Button>
        </div>
      )}
    </div>
  )
}
