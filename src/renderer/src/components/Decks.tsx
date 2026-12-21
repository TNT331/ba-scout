// Your decks on this PC (your profile page): one Steam account at a time, laid out like the game's deck picker.
// Nation and specs come from games you played with the deck; a deck you haven't played shows just its name.
// Transfer copies the deck file to another of your accounts.
import { useEffect, useState } from 'react'
import type { DeckAccount, DeckEntry, DecksState } from '@shared/ipc'
import { specName } from '@shared/units/recent'
import { Flag } from './PlayerBits'
import { SpecIcons } from './GameBits'
import { Button, Spinner } from './ui'
import { t, tf } from '../lib/i18n'

export function DecksPanel({ name }: { name: string }): React.JSX.Element | null {
  const [s, setS] = useState<DecksState | null>(null)
  const [acc, setAcc] = useState<string | null>(null)
  const [moving, setMoving] = useState<string | null>(null)
  const [note, setNote] = useState<string | null>(null)
  const [err, setErr] = useState<string | null>(null)
  useEffect(() => {
    const load = (): void => void window.BA.decks().then(setS)
    load()
    return window.BA.on('decks:changed', load)
  }, [])
  if (!s) return null
  if (!s.accounts.length)
    return (
      <section className="panel">
        <h3>{t('Decks')}</h3>
        <p className="dim">{t("No Broken Arrow decks found on this PC.")}</p>
      </section>
    )
  // This profile's Steam account by name, else the signed-in one
  const shown = s.accounts.find((a) => a.id === acc) || s.accounts.find((a) => a.persona && a.persona.toLowerCase() === name.toLowerCase()) || s.accounts[0]
  const others = s.accounts.filter((a) => a.id !== shown.id)
  const label = (a: DeckAccount): string => a.persona || tf('Steam account {id}', { id: a.id })

  const send = async (d: DeckEntry, to: DeckAccount): Promise<void> => {
    setErr(null)
    try {
      setS(await window.BA.transferDeck({ from: shown.id, file: d.file, to: to.id }))
      setNote(to.active ? tf('"{deck}" copied to {acc}.', { deck: d.name, acc: label(to) }) : tf('"{deck}" will be added to {acc} the next time you sign in to it.', { deck: d.name, acc: label(to) }))
    } catch (e) {
      setErr(String((e as Error)?.message || e))
    }
    setMoving(null)
  }

  return (
    <section className="panel decks">
      <div className="decks-head">
        <h3>{t('Decks')}</h3>
        <div className="decks-accs">
          {s.accounts.map((a) => (
            <button key={a.id} className={'decks-acc' + (a.id === shown.id ? ' on' : '')} onClick={() => setAcc(a.id)}>
              {label(a)}
              {a.active && <small>{t('signed in')}</small>}
            </button>
          ))}
        </div>
        {s.scanning && (
          <span className="dim small">
            <Spinner /> {t('Reading your past games for nation and specs…')}
          </span>
        )}
      </div>
      {!!shown.waiting.length && <p className="dim small">{tf('Waiting for this account to sign in: {list}', { list: shown.waiting.join(', ') })}</p>}
      {note && <p className="ok-text small">{note}</p>}
      {err && <p className="warn-text small">{err}</p>}
      <div className="deck-grid">
        {shown.decks.map((d) => (
          <div key={d.file} className={'deck-card' + (d.nation ? ' n-' + d.nation.toLowerCase() : '')}>
            <div className="deck-top">
              {d.nation && <Flag nation={d.nation} />}
              <b className="deck-name" title={d.name}>{d.name}</b>
            </div>
            <div className="deck-specs">{!!d.specs.length && <SpecIcons ids={d.specs} names={d.specs.map(specName)} />}</div>
            <div className="deck-foot">
              <span className="dim small" title={d.games ? tf('Nation and specs from {n} of your games with this deck', { n: d.games }) : t('Not played yet: nation and specs show after one game')}>
                {new Date(d.changed).toLocaleDateString()}
              </span>
              {!!others.length &&
                (moving === d.file ? (
                  <span className="deck-to">
                    {others.map((o) => (
                      <Button key={o.id} kind="primary" onClick={() => void send(d, o)}>{tf('To {acc}', { acc: label(o) })}</Button>
                    ))}
                    <Button kind="quiet" onClick={() => setMoving(null)}>{t('Cancel')}</Button>
                  </span>
                ) : (
                  <Button kind="quiet" onClick={() => setMoving(d.file)} title={t('Copy this deck to another of your accounts')}>{t('Transfer')}</Button>
                ))}
            </div>
          </div>
        ))}
      </div>
    </section>
  )
}
