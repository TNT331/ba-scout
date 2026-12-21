// Your decks on this PC (your profile page): every Steam account's decks in one list, each account in its own colour.
// Nation and specs come from games you played with the deck; a deck you haven't played shows just its name.
// Transfer copies the deck file to another of your accounts (a pop-up asks which).
import { useEffect, useState } from 'react'
import type { DeckAccount, DeckEntry, DecksState } from '@shared/ipc'
import { specName } from '@shared/units/recent'
import { Flag } from './PlayerBits'
import { SpecIcons, hasSpecIcon } from './GameBits'
import { Button, Spinner } from './ui'
import { t, tf } from '../lib/i18n'

/** One colour per account (not team colours) */
const ACC_COL = ['#2fd3a6', '#f2b84b', '#a78bfa', '#ff8fc7', '#7cc4ff']

export function DecksPanel(): React.JSX.Element | null {
  const [s, setS] = useState<DecksState | null>(null)
  const [moving, setMoving] = useState<{ acc: DeckAccount; deck: DeckEntry } | null>(null)
  const [note, setNote] = useState<string | null>(null)
  const [err, setErr] = useState<string | null>(null)
  useEffect(() => {
    const load = (): void => void window.BA.decks().then(setS)
    load()
    return window.BA.on('decks:changed', load)
  }, [])
  useEffect(() => {
    if (!moving) return
    const esc = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') setMoving(null)
    }
    window.addEventListener('keydown', esc)
    return () => window.removeEventListener('keydown', esc)
  }, [moving])
  if (!s) return null
  const label = (a: DeckAccount): string => a.persona || tf('Steam account {id}', { id: a.id })
  const col = (a: DeckAccount): string => ACC_COL[Math.max(0, s.accounts.findIndex((x) => x.id === a.id)) % ACC_COL.length]
  const rows = s.accounts.flatMap((a) => a.decks.map((d) => ({ a, d }))).sort((x, y) => y.d.changed - x.d.changed)

  const send = async (to: DeckAccount): Promise<void> => {
    if (!moving) return
    const { acc, deck } = moving
    setErr(null)
    try {
      setS(await window.BA.transferDeck({ from: acc.id, file: deck.file, to: to.id }))
      setNote(
        to.active
          ? tf('"{deck}" copied to {acc}. Open it in the deck editor on {acc} and rename it, so it shows up when you pick a deck.', { deck: deck.name, acc: label(to) })
          : tf('"{deck}" will be added to {acc} the next time you sign in to it. Then open it in the deck editor and rename it, so it shows up when you pick a deck.', { deck: deck.name, acc: label(to) })
      )
    } catch (e) {
      setErr(String((e as Error)?.message || e))
    }
    setMoving(null)
  }

  return (
    <section className="panel decks">
      <div className="decks-head">
        <h3>{t('Decks')}</h3>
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
        {s.scanning && (
          <span className="dim small">
            <Spinner /> {t('Reading your past games for nation and specs…')}
          </span>
        )}
      </div>
      {note && <p className="ok-text small">{note}</p>}
      {err && <p className="warn-text small">{err}</p>}
      {!rows.length && <p className="dim">{t('No Broken Arrow decks found on this PC.')}</p>}
      <div className="deck-list">
        {rows.map(({ a, d }) => {
          const specs = d.specs.filter(hasSpecIcon)
          return (
            <div key={a.id + d.file} className="deck-row">
              <span className="deck-flag">{d.nation && <Flag nation={d.nation} />}</span>
              <span className="deck-specs">{!!specs.length && <SpecIcons ids={specs} names={specs.map(specName)} />}</span>
              <b className="deck-name" title={d.name}>{d.name}</b>
              <span className="deck-owner" style={{ color: col(a), borderColor: col(a) }}>{label(a)}</span>
              <span className="dim small deck-date" title={d.games ? tf('Nation and specs from {n} of your games with this deck', { n: d.games }) : t('Not played yet: nation and specs show after one game')}>
                {new Date(d.changed).toLocaleDateString()}
              </span>
              <span className="deck-act">
                {s.accounts.length > 1 && (
                  <Button kind="quiet" onClick={() => setMoving({ acc: a, deck: d })} title={t('Copy this deck to another of your accounts')}>{t('Transfer')}</Button>
                )}
              </span>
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
                  <button key={o.id} className="deck-modal-acc" style={{ borderColor: col(o) }} onClick={() => void send(o)}>
                    <b style={{ color: col(o) }}>{label(o)}</b>
                    <small className="dim">{o.active ? t('Signed in now: the deck is added right away') : t('Added the next time you sign in to this account')}</small>
                  </button>
                ))}
            </div>
            <p className="deck-modal-note">{t('After the transfer, open the deck in the deck editor on that account and rename it. It only shows up in the deck picker after that.')}</p>
            <div className="deck-modal-foot">
              <Button kind="quiet" onClick={() => setMoving(null)}>{t('Cancel')}</Button>
            </div>
          </div>
        </div>
      )}
    </section>
  )
}
