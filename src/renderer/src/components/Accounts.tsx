// Your accounts: sidebar button + switcher, and the main / smurf dialog
import { useEffect, useRef, useState } from 'react'
import type { AccountsState } from '@shared/ipc'
import { useStore } from '../store'
import { t } from '../lib/i18n'

const roleLabel = (r: 'main' | 'smurf' | null | undefined): string => (r === 'main' ? t('main') : r === 'smurf' ? t('smurf') : '')

/** Bottom left: your name + rating (opens your profile); ▾ switches between your accounts */
export function SideMe(): React.JSX.Element | null {
  const status = useStore((s) => s.status)
  const [open, setOpen] = useState(false)
  const [list, setList] = useState<AccountsState | null>(null)
  const box = useRef<HTMLDivElement>(null)
  const me = status?.me
  const many = (me?.accounts || 0) >= 2

  useEffect(() => {
    if (!open) return
    void window.BA.getAccounts().then(setList)
    const close = (e: MouseEvent): void => {
      if (!box.current?.contains(e.target as Node)) setOpen(false)
    }
    const esc = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') setOpen(false)
    }
    window.addEventListener('mousedown', close)
    window.addEventListener('keydown', esc)
    return () => {
      window.removeEventListener('mousedown', close)
      window.removeEventListener('keydown', esc)
    }
  }, [open])

  if (!me) return status?.localName ? <div className="dim">{t('Signed in as')} {status.localName}</div> : null
  const openProfile = (id: string, name: string): void => useStore.getState().go({ name: 'player', id, label: name })
  const pick = async (id: string, name: string): Promise<void> => {
    await window.BA.setActiveAccount(id)
    setOpen(false)
    openProfile(id, name)
  }
  const manage = async (): Promise<void> => {
    setOpen(false)
    useStore.getState().setAccounts(await window.BA.getAccounts())
  }

  return (
    <div className="side-me-box" ref={box}>
      <div className={'side-me' + (many ? ' many' : '')}>
        <button type="button" className="side-me-main" title={t('Open your profile')} onClick={() => openProfile(me.id, me.name)}>
          <span className="side-me-name">{me.name}</span>
          {me.role && <span className={'tag ' + me.role}>{roleLabel(me.role)}</span>}
          {me.elo != null && <span className="side-me-elo">{me.elo}</span>}
        </button>
        {many && (
          <button type="button" className="side-me-more" aria-haspopup="menu" aria-expanded={open} title={t('Your other accounts')} onClick={() => setOpen(!open)}>
            ▾
          </button>
        )}
      </div>
      {open && list && (
        <div className="side-me-menu" role="menu">
          {list.accounts
            .filter((a) => !a.notMine)
            .map((a) => (
              <button key={a.id} type="button" role="menuitem" className={a.id === me.id ? 'on' : ''} onClick={() => void pick(a.id, a.name)}>
                <span className="side-me-name">{a.name}</span>
                {a.role && <span className={'tag ' + a.role}>{roleLabel(a.role)}</span>}
                {a.current && <span className="ingame" title={t('Playing on this account now')} aria-label={t('Playing on this account now')} />}
                <span className="side-me-elo">{a.elo ?? ''}</span>
              </button>
            ))}
          <button type="button" role="menuitem" className="manage" onClick={() => void manage()}>
            {t('Manage accounts…')}
          </button>
        </div>
      )}
    </div>
  )
}

/** Which account is your main; someone else's account on a shared PC; show the link to others */
export function AccountsDialog(): React.JSX.Element | null {
  const state = useStore((s) => s.accounts)
  const close = (): void => useStore.getState().setAccounts(null)
  const [main, setMain] = useState<string | null>(null)
  const [notMine, setNotMine] = useState<Set<string>>(new Set())
  const [pub, setPub] = useState(false)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!state) return
    const mine = state.accounts.filter((a) => !a.notMine)
    setMain(mine.find((a) => a.role === 'main')?.id ?? mine.slice().sort((a, b) => (b.elo ?? 0) - (a.elo ?? 0))[0]?.id ?? null)
    setNotMine(new Set(state.accounts.filter((a) => a.notMine).map((a) => a.id)))
    setPub(state.public)
  }, [state])

  useEffect(() => {
    if (!state) return
    const esc = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') void later()
    }
    window.addEventListener('keydown', esc)
    return () => window.removeEventListener('keydown', esc)
  })

  if (!state) return null
  const later = async (): Promise<void> => {
    if (state.ask) await window.BA.accountsLater()
    close()
  }
  const save = async (): Promise<void> => {
    setBusy(true)
    const m = main && !notMine.has(main) ? main : null
    await window.BA.saveAccounts({ main: m, notMine: [...notMine], public: pub })
    setBusy(false)
    close()
  }
  const toggleNot = (id: string): void => {
    const n = new Set(notMine)
    if (n.has(id)) n.delete(id)
    else n.add(id)
    setNotMine(n)
    if (n.has(id) && main === id) setMain(state.accounts.find((a) => !n.has(a.id))?.id ?? null)
  }
  const newest = state.accounts.slice().sort((a, b) => b.seenAt - a.seenAt)[0]

  return (
    <div className="setup-backdrop" role="dialog" aria-modal="true" aria-labelledby="acc-title">
      <div className="setup acc">
        <h2 id="acc-title">{state.ask && newest ? t('New account on this PC: {name}').replace('{name}', newest.name) : t('Your accounts')}</h2>
        <p className="setup-lead">{t('Which one is your main? The others are marked as smurfs. Reports from any of them count as one reporter, and if one is a verified reporter, they all are.')}</p>
        <table className="tbl acc-tbl">
          <thead>
            <tr>
              <th>{t('Main')}</th>
              <th>{t('Account')}</th>
              <th className="num">ELO</th>
              <th>{t('Not my account')}</th>
            </tr>
          </thead>
          <tbody>
            {state.accounts.map((a) => {
              const not = notMine.has(a.id)
              return (
                <tr key={a.id} className={not ? 'off' : ''}>
                  <td>
                    <input type="radio" name="acc-main" aria-label={t('Main') + ': ' + a.name} checked={!not && main === a.id} disabled={not} onChange={() => setMain(a.id)} />
                  </td>
                  <td>
                    <b>{a.name}</b> {!not && <span className={'tag ' + (main === a.id ? 'main' : 'smurf')}>{main === a.id ? t('main') : t('smurf')}</span>}
                    {a.current && <span className="dim small"> {t('in game')}</span>}
                  </td>
                  <td className="num">{a.elo ?? '–'}</td>
                  <td>
                    <input type="checkbox" aria-label={t('Not my account') + ': ' + a.name} checked={not} onChange={() => toggleNot(a.id)} />
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
        <p className="dim small">{t('"Not my account": someone else played on this PC. It isn\'t linked to you and doesn\'t get your verified status.')}</p>
        <label className="acc-public">
          <input type="checkbox" checked={pub} onChange={(e) => setPub(e.target.checked)} />
          <span>
            {t('Show other BA Scout users that these accounts are mine')}
            <span className="dim small"> {t('(off: only the cheater list admin sees the link)')}</span>
          </span>
        </label>
        {state.verified && <p className="small"><span className="tag verified">{t('Verified reporter')}</span> {t('Your reports from any of these accounts count as verified.')}</p>}
        <div className="setup-foot">
          <button type="button" className="btn" onClick={() => void later()}>
            {state.ask ? t('Later') : t('Cancel')}
          </button>
          <button type="button" className="btn primary" disabled={busy} onClick={() => void save()}>
            {t('Save')}
          </button>
        </div>
      </div>
    </div>
  )
}
