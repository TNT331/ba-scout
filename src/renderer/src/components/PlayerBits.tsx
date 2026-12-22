// Small pieces of a player row, shared by the main window and the overlay
import type { GameDot, Met, PlayerCard } from '@shared/ipc'
import flagRu from '../assets/game/flag-ru.png'
import flagUs from '../assets/game/flag-us.png'
import { ABNORMAL_MIN_GAMES, kdCls, type KdBand, type SmurfFlag } from '@shared/stats/basic'
import { TIERS, tierKey, dotColor, dotTitle, fmtDelta, fmtElo, fmtKd, metSummary } from '../lib/format'
import { Spinner } from './ui'
import { t, t as tr, tf } from '../lib/i18n'
import { DECK_SKILL_MIN, type DeckSkill } from '@shared/dragon/rating/deckSkill'

/** Skill score 0–10 with its tier colour */
export function SkillBadge({
  value,
  tier,
  loading,
  noRated,
  size,
  sharpening
}: {
  value: number | null
  tier: string | null
  loading?: boolean
  noRated?: boolean
  size?: 'lg'
  /** Full games still downloading: the number may still move a little */
  sharpening?: boolean
}): React.JSX.Element {
  const t = tier ? TIERS[tier] : null
  if (value == null) {
    return (
      <span className={'skill none' + (size ? ' ' + size : '')} title={noRated ? 'No rated games in their recent history' : undefined}>
        {loading ? <Spinner /> : noRated ? 'n/a' : '—'}
      </span>
    )
  }
  return (
    <span className={'skill ' + (t?.cls || '') + (size ? ' ' + size : '') + (sharpening ? ' sharpening' : '')} title={tf('Skill {v} / 10: {tier} for their ELO', { v: value.toFixed(1), tier: tr(t?.label || '') }) + (sharpening ? '\n' + tr('Sharpening: exact game scores still coming in') : '')}>
      {value.toFixed(1)}
    </span>
  )
}

/** Last games as squares, oldest → newest */
export function ResultDots({
  dots,
  max = 10,
  mapName,
  loading
}: {
  dots: GameDot[]
  max?: number
  mapName?: (id: number) => string
  loading?: boolean
}): React.JSX.Element {
  const list = dots.slice(-max)
  if (!list.length) return <span className="dim">{loading ? <Spinner /> : '—'}</span>
  return (
    <span className="dots" aria-label={t("Recent games, oldest to newest")}>
      {list.map((d) => (
        <i
          key={d.fid}
          className={(d.win === false ? 'l' : d.win ? 'w' : 'u') + (d.early ? ' early' : '')}
          style={{ background: dotColor(d.score) }}
          title={dotTitle(d, mapName)}
        />
      ))}
    </span>
  )
}

/** Small national flags, drawn (no image files) */
export function Flag({ nation, share, loading, title }: { nation: 'US' | 'RU' | null; share?: number | null; loading?: boolean; title?: string }): React.JSX.Element {
  const tip = title
    ? title
    : nation == null
      ? loading
        ? tr('Checking which side they play')
        : tr('Side not known yet')
      : tf('Played {side} in their latest game', { side: tr(nation === 'US' ? 'USA' : 'Russia') }) +
        (share != null ? tf(' (USA in {p}% of recent games)', { p: Math.round(share * 100) }) : '')
  if (nation) {
    const label = t(nation === 'US' ? 'USA' : 'Russia')
    return <img className="flag tex" src={nation === 'US' ? flagUs : flagRu} alt={label} title={tip} draggable={false} />
  }
  return (
    <span className="flag none" title={tip}>
      {loading ? <Spinner /> : null}
    </span>
  )
}

export function MetTag({ met }: { met?: Met | null }): React.JSX.Element | null {
  const s = metSummary(met)
  if (!s) return null
  return (
    <span className="tag met" title={s.long}>
      {s.short}
    </span>
  )
}

/** "Smurf?" tag: low level but K/D and win rate of an experienced player */
export function SmurfTag({ flag, short }: { flag: SmurfFlag | null; short?: boolean }): React.JSX.Element | null {
  if (!flag) return null
  return (
    <span className={short ? 'ov-smurf' : 'tag smurf'} title={smurfText(flag)}>
      {t(short ? 'Smurf' : 'Smurf?')}
    </span>
  )
}

/** No recent games on BATRACE: only their profile (ELO, rank, level, rated games), or numbers from a few old games */
export function InactiveTag({ card, short }: { card: Pick<PlayerCard, 'inactive' | 'oldGames' | 'rank' | 'basic'>; short?: boolean }): React.JSX.Element | null {
  if (!card.inactive) return null
  return (
    <span className={short ? 'ov-inactive' : 'tag inactive'} title={inactiveText(card)}>
      {t('Inactive')}
    </span>
  )
}

export function inactiveText(card: Pick<PlayerCard, 'oldGames' | 'rank' | 'basic'>): string {
  const lines = [t('No recent games on BATRACE.')]
  const prof = [card.rank ? tf('Rank #{n}', { n: card.rank }) : '', card.basic?.games ? tf('{n} rated games', { n: card.basic.games }) : ''].filter(Boolean).join(', ')
  if (prof) lines.push(prof)
  if (card.oldGames?.count)
    lines.push(tf('K/D, win rate and nation are from {n} old games (last played {date}).', { n: card.oldGames.count, date: card.oldGames.at ? new Date(card.oldGames.at).toLocaleDateString() : '?' }))
  else lines.push(t('Only ELO, rank, level and rated games are known (from their BATRACE profile).'))
  return lines.join('\n')
}

export function smurfText(f: SmurfFlag): string {
  return tf('Possible smurf: Lv {lv}, K/D {kd}, {wr}% wins', { lv: f.level, kd: f.kd.toFixed(2), wr: Math.round(f.winRate) })
}

/** Skill with one deck: small number in the deck's tier colour */
export function DeckSkillTag({ s, withLabel }: { s: DeckSkill | null; withLabel?: boolean }): React.JSX.Element | null {
  if (!s) return null
  const tier = TIERS[tierKey(s.value) || 'average']
  const few = s.games < DECK_SKILL_MIN
  return (
    <span className={'dskill ' + (tier?.cls || '') + (few ? ' few' : '')} title={deckSkillText(s)}>
      {withLabel && <em>{tr('Skill')}</em>}
      {s.value.toFixed(1)}
    </span>
  )
}

export function deckSkillText(s: DeckSkill): string {
  return (
    tf('Skill with this deck {v} / 10 ({tier}), from {n} rated games of 20+ min. Likely {a}–{b}.', {
      v: s.value.toFixed(1),
      tier: tr(TIERS[tierKey(s.value) || 'average']?.label || ''),
      n: s.games,
      a: s.range[0].toFixed(1),
      b: s.range[1].toFixed(1)
    }) + (s.games < DECK_SKILL_MIN ? '\n' + tr('Few games: treat it as a rough guess.') : '')
  )
}

export function LevelTag({ level }: { level: number | null }): React.JSX.Element | null {
  if (level == null) return null
  return (
    <span className="lvl" title={t("Account level")}>{t("Lv")}{' '}{level}
    </span>
  )
}

/** ELO with career average and recent change underneath */
export function EloBlock({
  elo,
  avg,
  change,
  compact,
  align,
  swing
}: {
  elo: number | null
  avg: number | null
  change: number | null
  /** Predicted change for a win / loss in this match */
  swing?: { win: number; loss: number } | null
  compact?: boolean
  align?: 'left'
}): React.JSX.Element {
  return (
    <span className={'elo-block' + (align ? ' left' : '')}>
      <b>
        {fmtElo(elo)}
        {swing && (
          <span className="elo-swing" title={tf('ELO if this team wins: +{w}, if it loses: −{l} (estimate)', { w: swing.win, l: swing.loss })}>
            <i className="up">+{swing.win}</i>
            <i className="down">−{swing.loss}</i>
          </span>
        )}
      </b>
      {!compact && (avg != null || change != null) && (
        <small>
          {avg != null && <span title={t("Career average ELO")}>{t("avg")}{' '}{fmtElo(avg)}</span>}
          {change != null && (
            <span className={change > 0 ? 'up' : change < 0 ? 'down' : ''} title={t("ELO change over their recent rated games (up to 30)")}>
              {fmtDelta(change)}
            </span>
          )}
        </small>
      )}
    </span>
  )
}

/** K/D with the agreed bands: only bad trading gets colour (high K/D can be luck) */
export function KdValue({
  kd,
  band,
  games,
  minMinutes,
  compact,
  align,
  career
}: {
  kd: number | null
  band: KdBand
  games: number
  minMinutes: number
  compact?: boolean
  align?: 'left'
  /** All-time K/D, shown in the tooltip */
  career?: number | null
}): React.JSX.Element {
  const all = career != null ? '\n' + tf('All time: {kd}', { kd: fmtKd(career) }) : ''
  return (
    <span className={'kd-block ' + kdCls(band) + (align ? ' left' : '')} title={(kd == null ? tr('No games long enough to count') : `${tr(band.note)}\n` + tf('From {n} games of {m}+ min', { n: games, m: minMinutes }) + ` (${tr('destruction ÷ losses')})`) + all}>
      <b>{fmtKd(kd)}</b>
      {!compact && band.label && <small>{tr(band.label)}</small>}
      {!compact && band.abnormal && games >= ABNORMAL_MIN_GAMES && (
        <span className={compact ? 'ov-smurf kd-flag' : 'tag smurf kd-flag'} title={tr(band.note)}>
          {tr(compact ? 'K/D!' : 'Abnormal K/D')}
        </span>
      )}
    </span>
  )
}
