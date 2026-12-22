// Your decks on this PC (the My decks page): every Steam account's decks in one list, each account in its own colour.
// Nation, specs and units are read from each deck file; click a deck to see its units.
// Transfer copies the deck file to another of your accounts (a pop-up asks which).
import { useEffect, useState } from 'react'
import type { DeckAccount, DeckEntry, DecksState } from '@shared/ipc'
import { specName } from '@shared/units/recent'
import { deployedName, unitNameOf } from '@shared/units/threats'
import { iconRatio, unitIconOf } from '@shared/replay/unitIcons'
import { Flag } from './PlayerBits'
import { SpecIcons, hasSpecIcon } from './GameBits'
import { Button } from './ui'
import { t, tf } from '../lib/i18n'

/** One colour per account (not team colours) */
const ACC_COL = ['#2fd3a6', '#f2b84b', '#a78bfa', '#ff8fc7', '#7cc4ff']
const CAT_LABEL: Record<string, string> = { Recon: 'Recon', Infantry: 'Infantry', GroundCombatVehicles: 'Vehicles', Support: 'Support', Logistic: 'Logistics', Helicopters: 'Helicopters', Aircrafts: 'Aircraft' }

export function DecksPanel(): React.JSX.Element | null {
  const [s, setS] = useState<DecksState | null>(null)
  const [moving, setMoving] = useState<{ acc: DeckAccount; deck: DeckEntry } | null>(null)
  const [removing, setRemoving] = useState<{ acc: DeckAccount; deck: DeckEntry } | null>(null)
  const [note, setNote] = useState<string | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [open, setOpen] = useState<string | null>(null)
  // A copy or removal is running: the pop-up's buttons wait for it
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    const load = (): void =>
      void window.BA.decks()
        .then(setS)
        .catch((e) => {
          setErr(String((e as Error)?.message || e))
          setS((cur) => cur ?? { accounts: [] })
        })
    load()
    return window.BA.on('decks:changed', load)
  }, [])
  useEffect(() => {
    if (!moving && !removing) return
    const esc = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        setMoving(null)
        setRemoving(null)
      }
    }
    window.addEventListener('keydown', esc)
    return () => window.removeEventListener('keydown', esc)
  }, [moving, removing])
  if (!s) return null
  const label = (a: DeckAccount): string => a.persona || tf('Steam account {id}', { id: a.id })
  const col = (a: DeckAccount): string => ACC_COL[Math.max(0, s.accounts.findIndex((x) => x.id === a.id)) % ACC_COL.length]
  const rows = s.accounts.flatMap((a) => a.decks.map((d) => ({ a, d }))).sort((x, y) => y.d.changed - x.d.changed)

  const send = async (to: DeckAccount): Promise<void> => {
    if (!moving || busy) return
    const { acc, deck } = moving
    setErr(null)
    setBusy(true)
    try {
      setS(await window.BA.transferDeck({ from: acc.id, file: deck.file, to: to.id }))
      setNote(
        to.active
          ? tf('"{deck}" copied to {acc} with a new name, so it shows up in the deck picker. If it doesn\'t, rename it once in the deck editor.', { deck: deck.name, acc: label(to) })
          : tf('"{deck}" will be added to {acc} (with a new name) the next time you sign in to it.', { deck: deck.name, acc: label(to) })
      )
    } catch (e) {
      setErr(String((e as Error)?.message || e))
    }
    setBusy(false)
    setMoving(null)
  }

  const remove = async (): Promise<void> => {
    if (!removing || busy) return
    const { acc, deck } = removing
    setErr(null)
    setBusy(true)
    try {
      setS(await window.BA.removeDeck({ acc: acc.id, file: deck.file }))
      setNote(tf('"{deck}" removed from {acc}.', { deck: deck.name, acc: label(acc) }))
    } catch (e) {
      setErr(String((e as Error)?.message || e))
    }
    setBusy(false)
    setRemoving(null)
  }

  return (
    <section className="panel decks">
      <div className="decks-head">
        <h3>{t('My decks')}</h3>
        {/* Which colour is which account */}
        <div className="decks-accs">
          {s.accounts.map((a) => (
            <span key={a.id} className="decks-acc" style={{ color: col(a), borderColor: col(a) }}>
              {label(a)}
              {a.active && <small>{t('signed in')}</small>}
              {!!a.waiting.length && <small>{tf('{n} waiting', { n: a.waiting.length })}</small>}
            </span>
          ))}
        </div>
      </div>
      {note && <p className="ok-text small">{note}</p>}
      {err && <p className="warn-text small">{err}</p>}
      {!rows.length && <p className="dim">{t('No Broken Arrow decks found on this PC.')}</p>}
      <div className="deck-list">
        {rows.map(({ a, d }) => {
          const specs = d.specs.filter(hasSpecIcon)
          const k = a.id + d.file
          return (
            <div key={k} className={'deck-item' + (open === k ? ' open' : '')}>
              <div className="deck-row" onClick={() => d.cats.length && setOpen(open === k ? null : k)} title={d.cats.length ? t('Click to see the units') : t("This deck file couldn't be read")}>
                <span className="deck-flag">{d.nation && <Flag nation={d.nation} />}</span>
                <span className="deck-specs">{!!specs.length && <SpecIcons ids={specs} names={specs.map(specName)} />}</span>
                <b className="deck-name" title={d.file.slice(0, -4) !== d.name ? tf('File: {f}', { f: d.file }) : d.name}>
                  {!!d.cats.length && <span className="deck-caret">{open === k ? '▾' : '▸'}</span>}
                  {d.name}
                </b>
                <span className="deck-owner" style={{ color: col(a), borderColor: col(a) }}>{label(a)}</span>
                <span className="dim small deck-date">{new Date(d.changed).toLocaleDateString()}</span>
                <span className="deck-act" onClick={(e) => e.stopPropagation()}>
                  {s.accounts.length > 1 && (
                    <Button kind="quiet" onClick={() => setMoving({ acc: a, deck: d })} title={t('Copy this deck to another of your accounts')}>{t('Transfer')}</Button>
                  )}
                  <Button kind="quiet" disabled={!a.active} onClick={() => setRemoving({ acc: a, deck: d })} title={a.active ? t('Remove this deck') : t('Sign in to this account to remove its decks')}>{t('Remove')}</Button>
                </span>
              </div>
              {open === k && (
                // The deck's units by category, like the game's deck screen
                <div className="deck-units">
                  {d.cats.map((c) => (
                    <div key={c.cat} className="deck-cat">
                      <div className="deck-cat-h">{t(CAT_LABEL[c.cat] || c.cat)}</div>
                      <div className="deck-icons">
                        {c.units.map((u, i) => {
                          const name = deployedName(u.id, u.opts)
                          const icon = unitIconOf(u.id, u.opts)
                          const tIcon = u.tran != null ? unitIconOf(u.tran, u.tranOpts) : null
                          const n = u.tran != null && u.tranCount ? u.tranCount : u.count
                          const tip = name + ' ×' + n + (u.tran != null ? ' · ' + tf('in {t}', { t: deployedName(u.tran, u.tranOpts) || unitNameOf(u.tran) }) : '')
                          return (
                            <div key={i} className="deck-tile" title={tip}>
                              <b className="deck-tile-c">×{n}</b>
                              {tIcon && (
                                <span className="deck-tile-t">
                                  <UnitIcon file={tIcon} h={12} />
                                </span>
                              )}
                              <span className="deck-tile-i">{icon && <UnitIcon file={icon} h={28} />}</span>
                              <span className="deck-tile-n">{name}</span>
                            </div>
                          )
                        })}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )
        })}
      </div>

      {moving && (
        // Pop-up: which account gets the copy
        <div className="deck-modal-back" onClick={() => setMoving(null)}>
          <div className="deck-modal" onClick={(e) => e.stopPropagation()}>
            <h3>{tf('Transfer "{deck}"', { deck: moving.deck.name })}</h3>
            <p className="dim small">{tf('From {acc}. Copy it to:', { acc: label(moving.acc) })}</p>
            <div className="deck-modal-accs">
              {s.accounts
                .filter((o) => o.id !== moving.acc.id)
                .map((o) => (
                  <button key={o.id} className="deck-modal-acc" style={{ borderColor: col(o) }} disabled={busy} onClick={() => void send(o)}>
                    <b style={{ color: col(o) }}>{label(o)}</b>
                    <small className="dim">{o.active ? t('Signed in now: the deck is added right away') : t('Added the next time you sign in to this account')}</small>
                  </button>
                ))}
            </div>
            <p className="deck-modal-note">{t('BA Scout gives the copy a new name, like "MARA (2)", so the game lists it without renaming it in the editor. If it still doesn\'t show up, rename it once in the deck editor.')}</p>
            <div className="deck-modal-foot">
              <Button kind="quiet" onClick={() => setMoving(null)}>{t('Cancel')}</Button>
            </div>
          </div>
        </div>
      )}
      {removing && (
        // Confirm before removing
        <div className="deck-modal-back" onClick={() => setRemoving(null)}>
          <div className="deck-modal" onClick={(e) => e.stopPropagation()}>
            <h3>{tf('Remove "{deck}"?', { deck: removing.deck.name })}</h3>
            <p className="dim small">{tf('It disappears from {acc} in the game. BA Scout keeps a copy in its removed-decks folder.', { acc: label(removing.acc) })}</p>
            <div className="deck-modal-foot">
              <Button kind="quiet" onClick={() => setRemoving(null)}>{t('Cancel')}</Button>
              <Button kind="danger" disabled={busy} onClick={() => void remove()}>{t('Remove')}</Button>
            </div>
          </div>
        </div>
      )}
    </section>
  )
}

/** A game unit icon (white silhouette), tinted by CSS */
function UnitIcon({ file, h }: { file: string; h: number }): React.JSX.Element {
  return <i className="unit-ico" style={{ height: h, width: Math.round(h * Math.min(3, iconRatio(file))), WebkitMaskImage: `url(unit-icons/${file}.png)`, maskImage: `url(unit-icons/${file}.png)` }} />
}
