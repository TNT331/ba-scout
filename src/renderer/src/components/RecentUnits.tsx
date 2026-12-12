// Units a player uses, grouped by deck
import { DeckSpecs } from './GameBits'
import { useEffect, useState } from 'react'
import type { DeckUnits, PlayerCard, RecentUnit, RecentUnits as RU, UnitGroup, UnitScope } from '@shared/ipc'
import { GROUP_LABEL, GROUP_ORDER, defaultDeckHint } from '@shared/units/threats'
import { WarnIcon } from './Breakdown'
import { TIERS, tierKey, ago, roleMeta } from '../lib/format'
import { Spinner } from './ui'
import { agoText, t, tf, warnText } from '../lib/i18n'
import { deckSkill } from '@shared/dragon/rating/deckSkill'
import { DeckSkillTag } from './PlayerBits'

/** Games with the latest deck we'd like before calling the list complete */
const WANT = 15
/** Same-map games needed before the map view is the default */
const MAP_MIN = 3

/** Loads on open if needed and follows progress updates */
export function useRecentUnits(card: PlayerCard, open: boolean, allNations = false): { units: RU | null; busy: boolean; error: string | null; more: () => void } {
  const [local, setLocal] = useState<RU | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const units = newest(isCurrent(card.units) ? card.units : null, local)

  const fetchNow = (): void => {
    setBusy(true)
    setError(null)
    void window.BA.getRecentUnits(card.id, true, allNations)
      .then((r) => {
        if ('error' in r) setError(r.error)
        else setLocal(r)
      })
      .finally(() => setBusy(false))
  }

  useEffect(() => window.BA.on('units:update', (u) => u.pid === card.id && setLocal(u)), [card.id])

  useEffect(() => {
    if (!open || busy || card.unitsState === 'loading') return
    const latestGames = units?.decks[0]?.all.games || 0
    // The player page also wants their other side, which needs the deeper search once
    if (units && (latestGames >= WANT || units.checked >= units.candidates) && (!allNations || units.otherScanned)) return
    fetchNow()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, card.id])

  return { units, busy: busy || card.unitsState === 'loading' || !!units?.loading, error, more: fetchNow }
}

/** Cards saved by older versions have a different shape */
function isCurrent(u: RU | null | undefined): u is RU {
  return !!u && Array.isArray(u.decks)
}

function newest(a: RU | null, b: RU | null): RU | null {
  if (!a) return b
  if (!b) return a
  if (a.loading !== b.loading) return a.loading ? b : a
  return b.checked > a.checked ? b : a
}

function k(v: number): string {
  return v >= 10000 ? Math.round(v / 1000) + 'k' : v >= 1000 ? (v / 1000).toFixed(1) + 'k' : String(Math.round(v))
}


const deckShort = (d: DeckUnits): string => (d.specs.length ? d.specs.map((s) => s.short).join(' + ') : (d.faction || '') + ' ' + t('core units'))

export default function RecentUnitsPanel({ card, open, compact, allNations }: { card: PlayerCard; open: boolean; compact?: boolean; allNations?: boolean }): React.JSX.Element {
  const { units, busy, error, more } = useRecentUnits(card, open, !!allNations && !compact)
  const [deckIdx, setDeckIdx] = useState(0)
  // Player page only: which side's decks to show (their current side first)
  const [otherSide, setOtherSide] = useState(false)
  const [scopePick, setScopePick] = useState<'map' | 'all' | null>(null)
  const [showAll, setShowAll] = useState(false)
  const [showOther, setShowOther] = useState(false)

  const otherDecks = (allNations && !compact && units?.otherDecks) || []
  const sides = otherDecks.length
    ? [
        { other: false, name: units?.side || units?.decks[0]?.faction || '', games: (units?.decks || []).reduce((a, d) => a + d.all.games, 0) },
        { other: true, name: otherDecks[0].faction || '', games: otherDecks.reduce((a, d) => a + d.all.games, 0) }
      ]
    : []
  const showingOther = otherSide && otherDecks.length > 0
  const decks = showingOther ? otherDecks : units?.decks || []
  const deck = decks[Math.min(deckIdx, decks.length - 1)] || null
  const hasMap = !!deck?.onMap && !!units?.map
  const autoScope = hasMap && (deck?.onMap?.games || 0) >= MAP_MIN ? 'map' : 'all'
  const scopeKey = hasMap ? scopePick || autoScope : 'all'
  const scope: UnitScope | null = deck ? (scopeKey === 'map' && deck.onMap ? deck.onMap : deck.all) : null
  const limit = compact ? 8 : showAll ? 999 : 24
  // Important groups first; within a group, how often they bring it
  const ordered = (scope?.units || []).slice().sort((a, b) => GROUP_ORDER.indexOf(a.group) - GROUP_ORDER.indexOf(b.group) || Number(b.heavy) - Number(a.heavy) || b.games - a.games || b.deployed - a.deployed)
  const list = (compact ? ordered.filter((u) => u.group !== 'other') : ordered).filter((u) => showOther || u.group !== 'other').slice(0, limit)
  const mapName = units?.map?.name || t('This map')

  return (
    <div className={'ru' + (compact ? ' compact' : '')}>
      <div className="ru-bar">
        {sides.length > 0 && (
          <div className="ru-tabs ru-sides" role="tablist" aria-label={t('Side')}>
            {sides.map((sd) => (
              <button
                key={String(sd.other)}
                type="button"
                role="tab"
                aria-selected={showingOther === sd.other}
                className={showingOther === sd.other ? 'on' : ''}
                onClick={() => {
                  setOtherSide(sd.other)
                  setDeckIdx(0)
                  setScopePick(null)
                }}
                title={sd.other ? t('Decks they played on their other side') : t('The side they played most recently')}
              >
                {t(sd.name)}
                <span className="ru-count">{sd.games}</span>
              </button>
            ))}
          </div>
        )}
        {decks.length > 0 && (
          <div className="ru-tabs" role="tablist" aria-label={t("Decks")}>
            {decks.slice(0, compact ? 3 : 5).map((d, i) => (
              <button
                key={i}
                type="button"
                role="tab"
                aria-selected={d === deck}
                className={d === deck ? 'on' : ''}
                onClick={() => {
                  setDeckIdx(i)
                  setScopePick(null)
                }}
                title={(d.faction ? d.faction + ': ' : '') + d.specs.map((s) => s.name).join(' + ') + (d.latest ? '\nUsed in their latest game' : '')}
              >
                {d.latest && <span className="ru-latest">{t("Last game")}</span>}
                <DeckSpecs specs={d.specs} fallback={(d.faction || '') + ' ' + t('core units')} />
                <span className="ru-count">{d.all.games}</span>
                <DeckSkillTag s={deckSkill(card.skill, d.fids)} />
              </button>
            ))}
          </div>
        )}
        {hasMap && deck && (
          <div className="ru-scope" role="radiogroup" aria-label={t("Which games")}>
            <button type="button" role="radio" aria-checked={scopeKey === 'map'} className={scopeKey === 'map' ? 'on' : ''} onClick={() => setScopePick('map')}>
              {mapName} <span className="ru-count">{deck.onMap?.games ?? 0}</span>
            </button>
            <button type="button" role="radio" aria-checked={scopeKey === 'all'} className={scopeKey === 'all' ? 'on' : ''} onClick={() => setScopePick('all')}>{t("All maps")}{' '}<span className="ru-count">{deck.all.games}</span>
            </button>
          </div>
        )}
        {allNations && !compact && units?.otherScanned && !otherDecks.length && !busy && (
          <span className="dim small">{tf('No games on their other side in their last {n}', { n: units.candidates })}</span>
        )}
        {busy && (
          <span className="dim ru-busy">
            <Spinner /> {compact ? '' : t('Checking their games')}
          </span>
        )}
      </div>

      {!compact && decks.length > 1 && (
        <p className="ru-mix" title={t("Decks in their recent games")}>
          {decks.map((d, i) => (
            <span key={i}>
              <DeckSpecs specs={d.specs} fallback={(d.faction || '') + ' ' + t('core units')} /> <b>{Math.round((d.all.games / Math.max(1, decks.reduce((a, x) => a + x.all.games, 0))) * 100)}%</b>
            </span>
          ))}
        </p>
      )}

      {deck && !compact && (
        <p className="ru-sub">
          {deck.faction ? deck.faction + ', ' : ''}
          {deck.specs.map((s) => s.name).join(' + ') || t('core units only')}.{' '}
          <span className="dim">
            {deck.latest ? t('The deck from their latest game, the best guess for this match. ') : ''}
            {showingOther ? tf('{n} recent games with this deck', { n: deck.all.games }) : tf('{n} of their last {m} games', { n: deck.all.games, m: units?.recentGames || 30 })}
            {deck.lastPlayed ? tf(', latest {when}', { when: agoText(deck.lastPlayed) }) : ''}.
            {/* Short games still count for openings, not for which units they use */}
            {scope && scope.fullGames != null && scope.fullGames < scope.games
              ? ' ' + tf('{n} under 20 min: counted for openings, not for units.', { n: scope.games - scope.fullGames })
              : scope?.shortCounted
                ? ' ' + tf('{n} under 20 min counted too (few longer games).', { n: scope.shortCounted })
                : ''}
          </span>
          {(() => {
            const ds = deckSkill(card.skill, deck.fids)
            return ds ? (
              <span className="ru-dskill">
                {' '}
                {tf('Skill with this deck: {v} ({tier}), from {n} rated games.', { v: ds.value.toFixed(1), tier: t(TIERS[tierKey(ds.value) || 'average']?.label || ''), n: ds.games })}
              </span>
            ) : null
          })()}
          {deck.lowSample && <span className="ru-low">{' '}{t("Low sample: fewer than 5 games with this deck.")}</span>}
          {deck.latest && !showingOther && !!deck.defaultDeck?.custom.length && (
            <span className="ru-default">
              {' '}{tf('Their own deck, not the default: they used {units}.', { units: deck.defaultDeck.custom.slice(0, 4).join(', ') })}
            </span>
          )}
          {deck.latest && !showingOther && defaultDeckHint(decks).maybeDefault && (
            <span className="ru-default">
              {' '}{defaultDeckHint(decks).byUnits
                ? tf('Likely the default deck: a premade combo, and none of their {n} games with it used a unit the default deck doesn\'t have.', { n: deck.defaultDeck?.games ?? deck.all.games })
                : tf(deck.all.games === 1 ? 'Maybe a default deck: a premade combo they played only once recently.' : 'Maybe a default deck: a premade combo they played only {n} times recently.', { n: deck.all.games })}{defaultDeckHint(decks).usual ? tf(' Their usual deck is {deck}.', { deck: deckShort(defaultDeckHint(decks).usual as DeckUnits) }) : ''}
            </span>
          )}
        </p>
      )}

      {deck && deck.warnings.length > 0 && (
        <div className="ru-warns">
          {deck.warnings.map((w) => (
            <span key={w.kind} className={'ru-w ' + w.level + (w.thin ? ' thin' : '')}>
              <WarnIcon level={w.level} />
              {warnText(w, !!compact)}
            </span>
          ))}
        </div>
      )}

      {error && <p className="warn-text">{t("Couldn't load their games:")}{' '}{error}</p>}
      {!busy && units && !decks.length && (
        <p className="dim small">{t("No unit data for their recent games yet. BATRACE publishes a game's units a couple of minutes after it ends.")}</p>
      )}
      {!units && !busy && !error && <p className="dim small">{t("No recent games loaded.")}</p>}
      {scopeKey === 'map' && scope && !scope.units.length && (
        <p className="dim small">{t("No games on")}{' '}{mapName}{' '}{t("with this deck. Switch to all maps.")}</p>
      )}

      {list.length > 0 && scope && (
        // Keyed by side, deck and scope: switching tabs rebuilds the list, so no tile from the previous deck can stay on screen (a USMC unit once showed up under a Russian deck)
        <div className="ru-groups" key={(showingOther ? 'o' : 'm') + '|' + (deck?.faction || '') + '|' + (deck?.specs.map((x) => x.id).join('+') || '') + '|' + scopeKey}>
          {groupsOf(list, showOther).map(([g, us]) => (
            <div key={g} className="ru-group">
              {!compact && <h5>{t(GROUP_LABEL[g])}</h5>}
              <div className="ru-grid">
                {us.map((u) => (
                  <UnitTile key={u.group + '|' + u.name} u={u} games={scope.fullGames ?? scope.games} compact={compact} />
                ))}
              </div>
            </div>
          ))}
        </div>
      )}
      {!compact && scope && scope.units.some((u) => u.group === 'other') && (
        <button type="button" className="linkish" onClick={() => setShowOther((v) => !v)}>
          {showOther ? t('Hide transports, AA and recon') : tf('Show transports, AA and recon ({n})', { n: scope.units.filter((u) => u.group === 'other').length })}
        </button>
      )}

      {!compact && (
        <div className="ru-foot">
          {scope && scope.units.filter((u) => showOther || u.group !== 'other').length > 24 && (
            <button type="button" className="linkish" onClick={() => setShowAll((a) => !a)}>
              {showAll ? t('Show fewer') : tf('Show all {n} units', { n: scope.units.length })}
            </button>
          )}
          {units?.budgetHit && !busy && (
            <button type="button" className="linkish" onClick={more}>{t("Check more of their games")}</button>
          )}
        </div>
      )}
    </div>
  )
}

function groupsOf(list: RecentUnit[], withOther: boolean): [UnitGroup, RecentUnit[]][] {
  const out: [UnitGroup, RecentUnit[]][] = []
  for (const g of GROUP_ORDER) {
    if (g === 'other' && !withOther) continue
    const us = list.filter((u) => u.group === g)
    if (us.length) out.push([g, us])
  }
  return out
}

function UnitTile({ u, games, compact }: { u: RecentUnit; games: number; compact?: boolean }): React.JSX.Element {
  const r = u.role ? roleMeta(u.role) : { label: t('Transport / supply'), color: '#4a525e' }
  return (
    <div
      className={'ru-unit' + (u.heavy ? ' heavy' : '')}
      style={{ borderLeftColor: r.color }}
      title={`${u.name} (${t(r.label)}${u.spec ? ', ' + u.spec : ''})\n` + tf('{name}: in {n} of {m} games, about {p} per game', { name: u.name, n: u.games, m: games, p: u.perGame })}
    >
      <span className="ru-name">{u.name}</span>
      {u.spec && !compact && <span className="ru-spec">{u.spec}</span>}
      <span className="ru-stats">
        <span title={t("Games it was brought to")}>
          {u.games}/{games}
        </span>
        <span title={t("Deployed per game on average")}>{u.perGame}{t("/game")}</span>
      </span>
    </div>
  )
}
