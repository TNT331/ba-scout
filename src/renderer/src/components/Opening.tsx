// Opening styles in plain words: "Usually IFV rush · sometimes infantry mass"
import { OPEN_STYLES, STYLE_LABEL, mainStyle, topStyles, type OpenStyle, type OpeningStyles } from '@shared/units/opening'
import { t, tf } from '../lib/i18n'

/** One colour per style, for the team bar and the small squares in its text */
export const STYLE_COLOR: Record<OpenStyle | 'mixed', string> = {
  heliDrop: '#4f9cf0',
  carRush: '#f0a530',
  ifvRush: '#2bb58a',
  infMass: '#8bc34a',
  supportStart: '#e5534b',
  airOpener: '#9a8cf5',
  mixed: '#6b7380'
}

const styleName = (s: OpenStyle | 'mixed'): string => t(s === 'mixed' ? 'Mixed' : STYLE_LABEL[s])

/** Mid-sentence: "infantry mass", but keep acronyms ("IFV rush") */
const inSentence = (s: string): string => (/^[A-Z][a-z]/.test(s) ? s[0].toLowerCase() + s.slice(1) : s)

/** Every style with its count, for tooltips */
function detail(o: OpeningStyles): string {
  const lines = OPEN_STYLES.filter((s) => o.counts[s] > 0).map((s) => `${styleName(s)}: ${o.counts[s]}/${o.games}`)
  if (o.mixed) lines.push(`${t('Mixed')}: ${o.mixed}/${o.games}`)
  return lines.join('\n') + '\n' + tf('First 3 min, over {n} games', { n: o.games })
}

/** A player's opening: their one or two most frequent styles, in words */
export function StyleLine({ o, counts }: { o: OpeningStyles | null | undefined; counts?: boolean }): React.JSX.Element | null {
  if (!o) return null
  const top = topStyles(o, 2)
  return (
    <span className="styles" title={detail(o)}>
      {top.length ? (
        top.map((x, i) => (
          <span key={x.style}>
            {i > 0 && ' · '}
            <em>{t(i === 0 ? x.word : x.word.toLowerCase())}</em> {inSentence(styleName(x.style))}
            {counts && (
              <small>
                {' '}
                ({x.n}/{o.games})
              </small>
            )}
          </span>
        ))
      ) : (
        <span className="dim">{t('No set opening')}</span>
      )}
    </span>
  )
}

/** The team's openings: one bar segment per player, coloured by their main style, and the counts in words */
export function TeamStyles({ list }: { list: (OpeningStyles | null | undefined)[] }): React.JSX.Element | null {
  const mains = list.map(mainStyle).filter((m): m is OpenStyle | 'mixed' => !!m)
  if (!mains.length) return null
  const counts = new Map<OpenStyle | 'mixed', number>()
  mains.forEach((m) => counts.set(m, (counts.get(m) || 0) + 1))
  // Styles first (most players first), mixed last
  const order = [...counts].sort((a, b) => (a[0] === 'mixed' ? 1 : b[0] === 'mixed' ? -1 : b[1] - a[1]))
  return (
    <span className="team-styles">
      <span className="ts-bar" aria-hidden>
        {order.flatMap(([s, n]) => Array.from({ length: n }, (_, i) => <i key={s + i} style={{ background: STYLE_COLOR[s] }} />))}
      </span>
      <span className="ts-txt">
        {order.map(([s, n]) => (
          <span key={s}>
            <i style={{ background: STYLE_COLOR[s] }} />
            {n} {styleName(s)}
          </span>
        ))}
      </span>
    </span>
  )
}
