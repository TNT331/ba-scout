// Team breakdown: what each player on one team is likely to bring, and what to watch out for
import { DeckSpecs } from './GameBits'
import type { ReactNode } from 'react'
import type { DeckUnits, PlayerCard, RecentUnit, Warning } from '@shared/ipc'
import { GROUP_ORDER, defaultDeckHint, teamWarnings } from '@shared/units/threats'
import { Spinner } from './ui'
import { readable } from '../lib/colors'
import { t, tf, warnText } from '../lib/i18n'
import { DeckSkillTag, smurfText } from './PlayerBits'
import { ABNORMAL_MIN_GAMES, kdBand, smurfCheck } from '@shared/stats/basic'
import { deckSkill } from '@shared/dragon/rating/deckSkill'
import { StyleLine, TeamStyles } from './Opening'

export function WarnIcon({ level }: { level: 'high' | 'med' | 'weak' | 'info' }): React.JSX.Element {
  // Weakness: a crosshair (something to target, not a threat)
  if (level === 'weak')
    return (
      <svg className="warn-ico weak" viewBox="0 0 16 16" aria-hidden fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
        <circle cx="8" cy="8" r="5" />
        <path d="M8 1v3.2M8 11.8V15M1 8h3.2M11.8 8H15" />
        <circle cx="8" cy="8" r="0.9" fill="currentColor" stroke="none" />
      </svg>
    )
  // Second-tier notices get a small "i" instead of the warning triangle
  if (level === 'info')
    return (
      <svg className="warn-ico info" viewBox="0 0 16 16" aria-hidden>
        <circle cx="8" cy="8" r="6.5" fill="none" stroke="currentColor" strokeWidth="1.5" />
        <rect x="7.25" y="7" width="1.5" height="5" fill="currentColor" />
        <rect x="7.25" y="4.2" width="1.5" height="1.5" fill="currentColor" />
      </svg>
    )
  return (
    <svg className={'warn-ico ' + level} viewBox="0 0 16 16" aria-hidden>
      <path d="M8 1.5 15 14.5H1z" />
      <rect x="7.25" y="6" width="1.5" height="4.5" fill="#111" />
      <rect x="7.25" y="11.5" width="1.5" height="1.5" fill="#111" />
    </svg>
  )
}

/** Their likely deck: the latest one, when loaded */
export function latestDeck(c: PlayerCard): DeckUnits | null {
  const d = c.units && Array.isArray(c.units.decks) ? c.units.decks : []
  return d.find((x) => x.latest) || d[0] || null
}

const rank = (u: RecentUnit): number => GROUP_ORDER.indexOf(u.group)

/** The units worth knowing about: by importance group, then how often they bring them */
export function keyUnits(deck: DeckUnits | null, n: number): RecentUnit[] {
  if (!deck) return []
  return deck.all.units
    .filter((u) => u.group !== 'other' && u.games / Math.max(1, deck.all.fullGames ?? deck.all.games) >= 0.25)
    .sort((a, b) => rank(a) - rank(b) || Number(b.heavy) - Number(a.heavy) || b.games - a.games || b.deployed - a.deployed)
    .slice(0, n)
}

const deckLabel = (d: DeckUnits): string => (d.specs.length ? d.specs.map((s) => s.short).join(' + ') : t('core units'))

export default function Breakdown({
  title,
  cards,
  colors,
  compact,
  footer
}: {
  title: string
  cards: PlayerCard[]
  colors: Map<string, string>
  compact?: boolean
  footer?: ReactNode
}): React.JSX.Element {
  const rows = cards.map((c) => ({ c, deck: latestDeck(c) }))
  const team: Warning[] = teamWarnings(rows.map((r) => ({ name: r.c.name, deck: r.deck })))
  const pending = rows.filter((r) => !r.deck && r.c.unitsState !== 'done').length

  return (
    <div className={'bd' + (compact ? ' compact' : '')}>
      <div className="bd-head">
        <b>{title}</b>
        {pending > 0 && (
          <span className="dim">
            <Spinner /> {pending === 1 ? t('reading 1 player') : tf('reading {n} players', { n: pending })}
          </span>
        )}
        {footer}
      </div>
      {/* Team summary: how each player usually opens (one bar segment each), then team-wide warnings */}
      {rows.some((r) => r.deck?.opening) && (
        <div className="bd-sum">
          <span className="bd-lbl">{t('Initial deployment')}</span>
          <TeamStyles list={rows.map((r) => r.deck?.opening)} />
        </div>
      )}
      {team.map((w) => (
        <div key={w.kind} className={'bd-team ' + w.level + (w.thin ? ' thin' : '')} title={warnText(w, false) + (w.thin ? '\n' + t('Fewer than 5 games with this deck: low sample') : '')}>
          <WarnIcon level={w.level} />
          <span>{warnText(w, !!compact)}</span>
        </div>
      ))}
      {/* One card per player, same order as the table: deck, opening, units, warnings */}
      <div className="bd-list">
        {rows.map(({ c, deck }) => {
          const color = colors.get(c.id) || 'var(--text)'
          const hint = defaultDeckHint(c.units && Array.isArray(c.units.decks) ? c.units.decks : [])
          const units = keyUnits(deck, 6)
          const smurf = smurfCheck(c.basic, c.level)
          // 2.0+ average K/D: flagged unless the smurf line already says it
          const highKd = !smurf && c.basic && kdBand(c.basic.kd).abnormal && c.basic.kdGames >= ABNORMAL_MIN_GAMES ? c.basic.kd : null
          return (
            <div key={c.id} className="bd-player" style={{ borderLeftColor: color }}>
              <div className="bd-line">
                <b style={{ color: readable(color) }}>{c.name || c.id}</b>
                {deck ? (
                  <span className="bd-deck">
                    <DeckSpecs specs={deck.specs} fallback={t('core units')} />
                    <DeckSkillTag s={deckSkill(c.skill, deck.fids)} withLabel />
                    <span className={deck.lowSample ? 'bd-n low' : 'bd-n'} title={deck.lowSample ? t('Fewer than 5 games with this deck: low sample') : tf('Games with this deck in their last {n}', { n: c.units?.recentGames || 30 })}>
                      {deck.all.games}g{deck.lowSample ? ' ' + t('low sample') : ''}
                    </span>
                  </span>
                ) : (
                  <span className="dim">{t(c.unitsState === 'loading' ? 'reading games…' : c.units ? 'no unit data' : 'waiting')}</span>
                )}
              </div>
              {hint.maybeDefault && (
                <div className="bd-default" title={(hint.byUnits ? tf('Their current deck is a premade combo, and none of their {n} games with it used a unit the default deck doesn\'t have: likely the default deck again.', { n: deck?.defaultDeck?.games ?? deck?.all.games ?? 0 }) : t('Their last game used a premade deck combo they played 3 times or fewer recently, so it may have been the default deck. With 4 or more games it counts as their real deck.'))}>{compact ? t(hint.byUnits ? 'Likely default deck' : 'Default deck?') + (hint.usual ? ' ' + tf('Usually {deck}', { deck: deckLabel(hint.usual) }) : '') : t(hint.byUnits ? 'Likely default deck' : 'Maybe default deck') + (hint.usual ? tf(', usually {deck} ({n}g)', { deck: deckLabel(hint.usual), n: hint.usual.all.games }) : '')}
                </div>
              )}
              {deck?.opening && (
                <div className="bd-open">
                  {/* How they open, in words; the app adds the game counts */}
                  {!compact && <span className="bd-lbl">{t('Initial deployment')}</span>}
                  <StyleLine o={deck.opening} counts={!compact} />
                </div>
              )}
              {/* Whole-match units: app only, as reference */}
              {!compact && units.length > 0 && (
                <div className="bd-units">
                  <span className="bd-lbl">{t('Force composition')}</span>
                  {units.map((u) => (
                    <span key={u.group + '|' + u.name} className={u.heavy ? 'heavy' : ''} title={tf('{name}: in {n} of {m} games, about {p} per game', { name: u.name, n: u.games, m: deck?.all.fullGames ?? deck?.all.games ?? 0, p: u.perGame })}>
                      {u.name}
                    </span>
                  ))}
                </div>
              )}
              {(!!deck?.warnings.length || !!smurf || highKd != null || hint.maybeDefault) && (
                <div className="bd-warn">
                  {smurf && (
                    <span className="bd-w high smurf" title={smurfText(smurf)}>
                      <WarnIcon level="high" />
                      {compact
                        ? tf('Smurf? Lv {lv}, K/D {kd}, {wr}%', { lv: smurf.level, kd: smurf.kd.toFixed(2), wr: Math.round(smurf.winRate) })
                        : tf('Possible smurf: Lv {lv}, K/D {kd}, {wr}% wins', { lv: smurf.level, kd: smurf.kd.toFixed(2), wr: Math.round(smurf.winRate) })}
                    </span>
                  )}
                  {highKd != null && (
                    <span className="bd-w high" title={t(kdBand(highKd).note)}>
                      <WarnIcon level="high" />
                      {compact ? tf('High K/D {kd}', { kd: highKd.toFixed(2) }) : tf('Abnormally high K/D: {kd} average', { kd: highKd.toFixed(2) })}
                    </span>
                  )}
                  {/* Already sorted by severity: red, orange, green, gray; the default-deck chip joins the green ones */}
                  {(deck?.warnings || []).filter((w) => w.level !== 'info').map((w) => (
                    <span key={w.kind} className={'bd-w ' + w.level + (w.thin ? ' thin' : '')} title={warnText(w, false) + (w.thin ? '\n' + t('Fewer than 5 games with this deck: low sample') : '')}>
                      <WarnIcon level={w.level} />
                      {warnText(w, true)}
                    </span>
                  ))}
                  {hint.maybeDefault && (
                    <span className="bd-w weak" title={(hint.byUnits ? tf('Their current deck is a premade combo, and none of their {n} games with it used a unit the default deck doesn\'t have: likely the default deck again.', { n: deck?.defaultDeck?.games ?? deck?.all.games ?? 0 }) : t('Their last game used a premade deck combo they played 3 times or fewer recently, so it may have been the default deck. With 4 or more games it counts as their real deck.'))}>
                      <WarnIcon level="weak" />
                      {t(hint.byUnits ? 'Likely default deck' : 'Possible default deck')}
                    </span>
                  )}
                  {(deck?.warnings || []).filter((w) => w.level === 'info').map((w) => (
                    <span key={w.kind} className={'bd-w info' + (w.thin ? ' thin' : '')} title={warnText(w, false)}>
                      <WarnIcon level="info" />
                      {warnText(w, true)}
                    </span>
                  ))}
                </div>
              )}
            </div>
          )
        })}
      </div>
    </div>
  )
}
