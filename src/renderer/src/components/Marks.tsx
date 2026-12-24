// Cheater marks, two kinds kept apart: Your marks (cheater / suspicious): private, on this PC only
import { useEffect, useRef, useState } from 'react'
import type { GlobalStatus, MarkKind, MyReport, MyReports, PlayerCard, PlayerMark } from '@shared/ipc'
import { GLOBAL_CONTACT } from '@shared/globalServer'
import { useStore } from '../store'
import { Button } from './ui'
import { ago } from '../lib/format'
import { t, tf } from '../lib/i18n'

export const markLabel = (k: MarkKind): string => t(k === 'cheater' ? 'Cheater' : 'Suspicious')

const day = (at: number): string => new Date(at).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' })

/** One line describing a mark, for tooltips and banners */
export function markText(m: PlayerMark, currentName?: string): string {
  const renamed = currentName && m.name && m.name !== currentName ? tf(' (marked as {n})', { n: m.name }) : ''
  return (
    tf(m.kind === 'cheater' ? 'Marked as cheater on {d}' : 'Marked as suspicious on {d}', { d: day(m.at) }) +
    renamed +
    (m.source ? tf(', from {f}', { f: m.source }) : '') +
    (m.note ? '\n' + m.note : '')
  )
}

/** The player's mark: the main window keeps every mark in the store (always current) */
export function useMark(pid: string, card?: PlayerCard | null): PlayerMark | null {
  const fromStore = useStore((s) => s.marks[pid])
  const loaded = useStore((s) => Object.keys(s.marks).length > 0 || s.config != null)
  return loaded ? fromStore || null : card?.mark || null
}

export function MarkTag({ mark, name, short }: { mark: PlayerMark | null | undefined; name?: string; short?: boolean }): React.JSX.Element | null {
  if (!mark) return null
  const label = short ? t(mark.kind === 'cheater' ? 'Cheat' : 'Sus') : markLabel(mark.kind)
  return (
    <span className={(short ? 'ov-mark ' : 'tag mark ') + mark.kind} title={markText(mark, name)}>
      {label}
    </span>
  )
}

/** Global status for a player: the main window's store, or the card's copy (overlay) */
export function useGlobal(pid: string, card?: PlayerCard | null): GlobalStatus | null {
  const fromStore = useStore((s) => s.global[pid])
  const known = useStore((s) => s.globalState != null)
  return known ? fromStore || null : card?.globalMark || null
}

/** "Reported by: Kestrel · Approved by: TNT331" / "Added by: TNT331" / "Reported by: … · Auto approved (verified reporter)" */
export function globalWho(g: GlobalStatus): string {
  const by = g.reportedBy?.length ? tf('Reported by: {n}', { n: g.reportedBy.join(', ') }) : ''
  if (g.status === 'cheater') {
    const ok = g.manual ? tf('Added by: {a}', { a: g.approvedBy || GLOBAL_CONTACT }) : tf('Approved by: {a}', { a: g.approvedBy || GLOBAL_CONTACT })
    return [g.manual ? '' : by || t('Reported by: unknown player'), ok].filter(Boolean).join(' · ')
  }
  return [by || t('Reported by: unknown player'), t('Auto approved (verified reporter)')].join(' · ')
}

export function globalText(g: GlobalStatus, currentName?: string): string {
  const renamed = currentName && g.name && g.name !== currentName ? tf(' (listed as {n})', { n: g.name }) : ''
  return g.status === 'cheater'
    ? tf('On the BA Scout global list as a cheater since {d}', { d: day(g.since) }) + renamed + '\n' + globalWho(g) + (g.note ? '\n' + g.note : '')
    : tf('Suspected: open cheating report since {d}, not reviewed yet', { d: day(g.since) }) + renamed + '\n' + globalWho(g)
}

/** Small shield: marks the global list's badges apart from your own marks */
const Shield = (): React.JSX.Element => (
  <svg className="gshield" viewBox="0 0 10 12" aria-hidden>
    <path d="M5 0.6 L9.4 2.2 V5.6 C9.4 8.4 7.5 10.4 5 11.4 C2.5 10.4 0.6 8.4 0.6 5.6 V2.2 Z" />
  </svg>
)

export function GlobalTag({ g, name, short }: { g: GlobalStatus | null | undefined; name?: string; short?: boolean }): React.JSX.Element | null {
  if (!g) return null
  // Overlay rows: shield only (the lines at the top of the overlay spell it out), so names keep their room
  if (short)
    return (
      <span className={'ov-gmark ' + g.status} title={globalText(g, name)} aria-label={t(g.status === 'cheater' ? 'Listed cheater' : 'Suspected')}>
        <Shield />
      </span>
    )
  const label = t(g.status === 'cheater' ? 'Listed cheater' : 'Suspected')
  return (
    <span className={'tag gmark ' + g.status} title={globalText(g, name)}>
      <Shield />
      {label}
    </span>
  )
}

/** Mark / unmark a player and keep a note */
export function MarkBox({ pid, name, fid, isMe }: { pid: string; name: string; fid?: string | null; isMe?: boolean }): React.JSX.Element {
  return (
    <div className="markwrap">
      {!isMe && <PersonalMark pid={pid} name={name} />}
      <GlobalBox pid={pid} name={name} fid={fid} isMe={isMe} />
    </div>
  )
}

function PersonalMark({ pid, name }: { pid: string; name: string }): React.JSX.Element {
  const mark = useStore((s) => s.marks[pid]) || null
  const setMarks = useStore((s) => s.setMarks)
  const toast = useStore((s) => s.toast)
  const [note, setNote] = useState(mark?.note || '')
  const [busy, setBusy] = useState(false)
  const noteRef = useRef<HTMLTextAreaElement>(null)
  const focusNext = useRef(false)

  useEffect(() => setNote(mark?.note || ''), [mark?.note, pid])
  useEffect(() => {
    if (mark && focusNext.current) {
      focusNext.current = false
      noteRef.current?.focus()
    }
  }, [mark])

  const save = async (kind: MarkKind | null, n = note): Promise<void> => {
    setBusy(true)
    try {
      await window.BA.setMark({ pid, name, kind, note: n })
      setMarks(await window.BA.listMarks())
    } catch (e) {
      toast('error', t("Couldn't save the mark: ") + String((e as Error)?.message || e))
    } finally {
      setBusy(false)
    }
  }

  if (!mark) {
    return (
      <div className="markbox none">
        <span className="markbox-l">{t('Mark this account')}</span>
        <button
          type="button"
          className="mark-pick suspicious"
          disabled={busy}
          onClick={() => {
            focusNext.current = true
            void save('suspicious', '')
          }}
        >
          {t('Suspicious')}
        </button>
        <button
          type="button"
          className="mark-pick cheater"
          disabled={busy}
          onClick={() => {
            focusNext.current = true
            void save('cheater', '')
          }}
        >
          {t('Cheater')}
        </button>
        <span className="dim small">{t('Only you see this. BA Scout warns you when they show up in your lobby again, even under a new name.')}</span>
      </div>
    )
  }

  return (
    <div className={'markbox ' + mark.kind}>
      <div className="markbox-top">
        <b className="markbox-what">{t(mark.kind === 'cheater' ? 'Marked as cheater' : 'Marked as suspicious')}</b>
        <span className="dim small">
          {tf('since {d}', { d: day(mark.at) })}
          {mark.name && mark.name !== name ? tf(', as {n}', { n: mark.name }) : ''}
          {mark.source ? tf(', from {f}', { f: mark.source }) : ''}
        </span>
        <span className="markbox-acts">
          <span className="seg" role="radiogroup" aria-label={t('Mark')}>
            {(['suspicious', 'cheater'] as const).map((k) => (
              <button key={k} type="button" role="radio" aria-checked={mark.kind === k} className={'seg-btn ' + k + (mark.kind === k ? ' on' : '')} disabled={busy} onClick={() => mark.kind !== k && void save(k)}>
                {markLabel(k)}
              </button>
            ))}
          </span>
          <Button kind="quiet" disabled={busy} onClick={() => void save(null)}>
            {t('Remove mark')}
          </Button>
        </span>
      </div>
      <textarea
        ref={noteRef}
        className="markbox-note"
        rows={2}
        maxLength={500}
        value={note}
        placeholder={t('What did you see? For example: units through fog, impossible reaction, aimbot artillery.')}
        onChange={(e) => setNote(e.target.value)}
        onBlur={() => note !== mark.note && void save(mark.kind, note)}
      />
    </div>
  )
}

/** The global list on one player: their status, and a form to report cheating or ask for an unmark */
function GlobalBox({ pid, name, fid, isMe }: { pid: string; name: string; fid?: string | null; isMe?: boolean }): React.JSX.Element | null {
  const state = useStore((s) => s.globalState)
  const g = useStore((s) => s.global[pid]) || null
  const toast = useStore((s) => s.toast)
  const [form, setForm] = useState<'mark' | 'unmark' | null>(null)
  const [reason, setReason] = useState('')
  const [replay, setReplay] = useState('')
  const [when, setWhen] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [sent, setSent] = useState<{ id: number; type: 'mark' | 'unmark'; duplicate?: boolean; trusted?: boolean } | null>(null)
  const setGlobal = useStore((s) => s.setGlobal)
  const admin = useStore((s) => s.admin)
  const isAdmin = !!admin && !admin.error && admin.role !== 'mod'
  // Admins: list / edit / remove straight away (no report)
  const [aForm, setAForm] = useState<'list' | 'remove' | null>(null)
  const [aNote, setANote] = useState('')
  const adminSend = async (remove: boolean): Promise<void> => {
    setBusy(true)
    setErr(null)
    try {
      const r = await window.BA.globalAdminMark({ pid, name, note: aNote, remove })
      if ('error' in r) setErr(r.error)
      else {
        setAForm(null)
        await refreshList(0)
        toast('info', remove ? tf('{n} is off the global list.', { n: name || pid }) : tf('{n} is on the global list as a cheater.', { n: name || pid }))
      }
    } catch (e) {
      toast('error', String((e as Error)?.message || e))
    } finally {
      setBusy(false)
    }
  }
  /** Fetch the latest list (maxAgeMs skips it if it was checked that recently) */
  const refreshList = async (maxAgeMs: number): Promise<void> => {
    const st = await window.BA.globalRefresh(maxAgeMs)
    setGlobal({ state: st, list: await window.BA.globalList() })
  }
  const [mine, setMine] = useState<MyReport[]>([])
  const [me, setMe] = useState<Pick<MyReports, 'trusted' | 'blocked'>>({ trusted: false, blocked: false })
  const loadMine = async (): Promise<void> => {
    const r = await window.BA.globalMine()
    if ('error' in r) return
    setMine(r.reports.filter((x) => x.pid === pid))
    setMe({ trusted: r.trusted, blocked: r.blocked })
  }

  useEffect(() => {
    setForm(null)
    setAForm(null)
    setSent(null)
    setErr(null)
    if (!state?.enabled) return
    void loadMine()
    // Opening a player: make sure their global status is current (skipped if checked in the last 30 s)
    void refreshList(30_000)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pid, state?.enabled])
  // The match you're reporting from fills in the replay ID
  useEffect(() => {
    if (form === 'mark' && !replay && fid) setReplay(fid)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [form])

  if (!state?.enabled) return null
  // Your own account: only shown when you're on the list (so you can ask for an unmark)
  if (isMe && !g) return null

  const openMark = mine.find((r) => r.status === 'pending' && r.type === 'mark')
  const openUnmark = mine.find((r) => r.status === 'pending' && r.type === 'unmark')
  const latest = mine[0]
  const replayOk = !replay.trim() || /^[A-Za-z0-9_-]{3,64}$/.test(replay.trim())
  // Required: replay ID, and for a cheating report the time(s)
  const canSend = !!replay.trim() && replayOk && (form !== 'mark' || !!when.trim()) && !busy

  const send = async (): Promise<void> => {
    if (!form) return
    setBusy(true)
    setErr(null)
    try {
      const r = await window.BA.globalReport({ type: form, pid, name, reason: reason.trim(), replay: replay.trim(), when: form === 'mark' ? when.trim() : '', fid: fid || null })
      if ('error' in r) setErr(r.error)
      else {
        setSent({ id: r.id, type: form, duplicate: r.duplicate, trusted: r.trusted })
        setForm(null)
        setReason('')
        setReplay('')
        setWhen('')
        await loadMine()
        if (r.trusted) await refreshList(0)
      }
    } catch (e) {
      toast('error', String((e as Error)?.message || e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className={'gbox ' + (g ? g.status : 'none')}>
      <div className="gbox-top">
        <span className="gbox-l">
          <Shield />
          {t('Global list')}
        </span>
        {g ? (
          <span className="gbox-status">
            <GlobalTag g={g} name={name} />{' '}
            {g.status === 'cheater' ? tf('since {d}', { d: day(g.since) }) : tf('open cheating report since {d}, waiting for review', { d: day(g.since) })}
          </span>
        ) : (
          <span className="dim small">{t('Not on the global list.')}</span>
        )}
        <span className="gbox-acts">
          {isAdmin && !aForm && !isMe && (
            <>
              <button type="button" className="mark-pick cheater" onClick={() => { setANote(g?.status === 'cheater' ? g.note || '' : ''); setErr(null); setAForm('list') }}>
                {t(g?.status === 'cheater' ? 'Edit note' : 'Mark as cheater')}
              </button>
              {g?.status === 'cheater' && (
                <button type="button" className="mark-pick unmark" onClick={() => { setErr(null); setAForm('remove') }}>
                  {t('Remove from the list')}
                </button>
              )}
            </>
          )}
          {!isAdmin && !form && !isMe && g?.status !== 'cheater' && !me.blocked && (
            <button type="button" className="mark-pick cheater" onClick={() => setForm('mark')} disabled={!!openMark} title={openMark ? tf('Your report #{id} is still open', { id: openMark.id }) : undefined}>
              {t(g ? 'Add your report' : 'Report cheating')}
            </button>
          )}
          {!isAdmin && !form && g && !me.blocked && (
            <button type="button" className="mark-pick unmark" onClick={() => setForm('unmark')} disabled={!!openUnmark} title={openUnmark ? tf('Your unmark request #{id} is still open', { id: openUnmark.id }) : undefined}>
              {t(isMe ? 'Appeal: ask to unmark me' : 'Ask to unmark')}
            </button>
          )}
        </span>
      </div>
      {g && <p className="gbox-who">{globalWho(g)}</p>}
      {g?.status === 'cheater' && g.note && <p className="gbox-note">{g.note}</p>}
      {!form &&
        [openMark, openUnmark]
          .filter((r): r is MyReport => !!r && r.id !== sent?.id)
          .map((r) => (
            <p key={r.id} className="gbox-mine">
              {tf(r.type === 'mark' ? 'Your report #{id} is waiting for review.' : 'Your unmark request #{id} is waiting for review.', { id: r.id })}
            </p>
          ))}
      {!form && !openMark && !openUnmark && !sent && latest && latest.status !== 'pending' && (
        <p className="gbox-mine">
          {tf(latest.status === 'approved' ? 'Your {what} #{id} was approved.' : 'Your {what} #{id} was rejected.', { what: t(latest.type === 'mark' ? 'report' : 'unmark request'), id: latest.id })}
          {latest.note && <> {latest.note}</>}
        </p>
      )}
      {sent && !form && (
        <p className="gbox-sent" role="status">
          {sent.duplicate
            ? tf('You already have #{id} open for this player.', { id: sent.id })
            : sent.type === 'unmark'
              ? tf('Unmark request #{id} sent.', { id: sent.id })
              : sent.trusted
                ? tf('Report #{id} sent. They show as Suspected until it\'s reviewed.', { id: sent.id })
                : tf('Report #{id} sent. It\'s reviewed before anyone else sees it.', { id: sent.id })}
        </p>
      )}
      {me.blocked && !form && <p className="gbox-mine">{t("You can't send reports.")}</p>}
      {aForm === 'list' && (
        <div className="gform">
          <label className="gform-desc">
            <span>{t('Public note (everyone with BA Scout sees it, optional)')}</span>
            <textarea className="markbox-note" rows={2} maxLength={500} value={aNote} onChange={(e) => setANote(e.target.value)} placeholder={t('For example: wallhack, seen in replay 12345 at 8:30')} autoFocus />
          </label>
          {err && <p className="warn-text small">{err}</p>}
          <div className="btn-row">
            <Button kind="primary" disabled={busy} onClick={() => void adminSend(false)}>
              {t(busy ? 'Saving…' : g?.status === 'cheater' ? 'Save note' : 'Put on the global list')}
            </Button>
            <Button kind="quiet" onClick={() => setAForm(null)}>
              {t('Cancel')}
            </Button>
          </div>
          <p className="gform-help">{tf('As {n}: no report, it shows for everyone within minutes.', { n: admin?.name || '' })}</p>
        </div>
      )}
      {aForm === 'remove' && (
        <div className="gform">
          <p>{tf('Take {n} off the global list?', { n: name || pid })}</p>
          {err && <p className="warn-text small">{err}</p>}
          <div className="btn-row">
            <Button kind="danger" disabled={busy} onClick={() => void adminSend(true)}>
              {t(busy ? 'Removing…' : 'Remove')}
            </Button>
            <Button kind="quiet" onClick={() => setAForm(null)}>
              {t('Cancel')}
            </Button>
          </div>
        </div>
      )}
      {form && (
        <div className="gform">
          <div className="gform-grid">
            <label className="gform-row">
              <span>{t('Replay ID')}</span>
              <input type="text" value={replay} onChange={(e) => setReplay(e.target.value)} placeholder={t('Match / replay number')} aria-invalid={!replayOk} autoFocus={!fid} />
            </label>
            {form === 'mark' && (
              <label className="gform-row">
                <span>{t('Time')}</span>
                <input type="text" value={when} maxLength={100} onChange={(e) => setWhen(e.target.value)} placeholder={t('When it looked off, e.g. 8:30, 12:40')} autoFocus={!!fid} />
              </label>
            )}
          </div>
          {fid && replay === fid && <p className="dim small">{t('Replay ID filled in from the match you were in.')}</p>}
          <label className="gform-desc">
            <span>{t(form === 'mark' ? 'What did you see? (optional)' : 'Why should it come off? (optional)')}</span>
            <textarea className="markbox-note" rows={2} maxLength={form === 'mark' ? 300 : 1000} value={reason} onChange={(e) => setReason(e.target.value)} />
          </label>
          {!replayOk && <p className="warn-text small">{t('The replay ID is letters and numbers only.')}</p>}
          {err && <p className="warn-text small">{err}</p>}
          <div className="btn-row">
            <Button kind="primary" disabled={!canSend} onClick={() => void send()}>
              {t(busy ? 'Sending…' : form === 'mark' ? 'Send report' : 'Send unmark request')}
            </Button>
            <Button kind="quiet" onClick={() => setForm(null)}>
              {t('Cancel')}
            </Button>
          </div>
          <p className="gform-help">{tf('Need help? Contact {c} on Discord.', { c: GLOBAL_CONTACT })}</p>
        </div>
      )}
    </div>
  )
}

/** "Marked player in this match" lines above the teams (main window) or in the overlay */
export function MarkedBanner({ cards, overlay }: { cards: PlayerCard[]; overlay?: boolean }): React.JSX.Element | null {
  const marks = useStore((s) => s.marks)
  const global = useStore((s) => s.global)
  const known = useStore((s) => s.globalState != null)
  const go = useStore((s) => s.go)
  // One line per flag: global Cheater first, then your cheater marks, Suspected, your suspicious marks
  type Hit = { c: PlayerCard; m?: PlayerMark; g?: GlobalStatus; rank: number }
  const hits: Hit[] = []
  for (const c of cards) {
    if (c.isMe) continue
    const g = (overlay || !known ? c.globalMark : global[c.id]) || null
    const m = (overlay ? c.mark : marks[c.id]) || null
    if (g) hits.push({ c, g, rank: g.status === 'cheater' ? 0 : 2 })
    if (m) hits.push({ c, m, rank: m.kind === 'cheater' ? 1 : 3 })
  }
  hits.sort((a, b) => a.rank - b.rank)
  if (!hits.length) return null
  const label = (h: Hit): string => (h.g ? t(h.g.status === 'cheater' ? 'Listed cheater' : 'Suspected') : tf('Your mark: {k}', { k: markLabel(h.m!.kind).toLowerCase() }))
  const cls = (h: Hit): string => (h.g ? 'global ' + (h.g.status === 'cheater' ? 'cheater' : 'suspected') : 'mine ' + h.m!.kind)
  const note = (h: Hit): string => (h.g ? (h.g.status === 'cheater' ? h.g.note : t('Open cheating report, not reviewed yet')) : h.m!.note)
  if (overlay) {
    return (
      <div className="ov-marks">
        {hits.map((h) => (
          <div key={h.c.id + (h.g ? 'g' : 'm')} className={'ov-markline ' + cls(h)} title={h.g ? globalText(h.g, h.c.name) : markText(h.m!, h.c.name)}>
            {h.g && <Shield />}
            <b>{label(h)}</b> {h.c.name || h.c.id}
            {note(h) && <span className="ov-marknote"> {note(h)}</span>}
          </div>
        ))}
      </div>
    )
  }
  return (
    <div className="mark-banner" role="alert">
      {hits.map((h) => (
        <div key={h.c.id + (h.g ? 'g' : 'm')} className={'mark-line ' + cls(h)}>
          <b>
            {h.g && <Shield />}
            {label(h)}
          </b>
          <button type="button" className="linklike" onClick={() => go({ name: 'player', id: h.c.id, label: h.c.name })}>
            {h.c.name || h.c.id}
          </button>
          <span className="dim small">
            {h.g
              ? h.g.name && h.g.name !== h.c.name
                ? tf('listed as {n}', { n: h.g.name })
                : h.g.status === 'cheater'
                  ? tf('listed {d}', { d: day(h.g.since) })
                  : tf('reported {d}', { d: day(h.g.since) })
              : h.m!.name && h.m!.name !== h.c.name
                ? tf('marked as {n}', { n: h.m!.name })
                : tf('marked {d}', { d: day(h.m!.at) })}
          </span>
          {note(h) && <span className="mark-note">{note(h)}</span>}
        </div>
      ))}
    </div>
  )
}

/** Settings: everyone you marked, alerts on/off, share with friends (export / import a file) */
export function MarksSettings(): React.JSX.Element {
  const config = useStore((s) => s.config)
  const setConfig = useStore((s) => s.setConfig)
  const marks = useStore((s) => s.marks)
  const setMarks = useStore((s) => s.setMarks)
  const toast = useStore((s) => s.toast)
  const go = useStore((s) => s.go)
  const list = Object.values(marks).sort((a, b) => b.updatedAt - a.updatedAt)
  const [filter, setFilter] = useState<'all' | MarkKind>('all')
  const shown = list.filter((m) => filter === 'all' || m.kind === filter)
  const refresh = async (): Promise<void> => setMarks(await window.BA.listMarks())

  return (
    <section className="panel">
      <h3>{t('Your marks')}</h3>
      <p className="small">{t("Accounts you marked as cheaters or suspicious. Marks follow the account, not the name, and you're warned when one is in your lobby or match.")}</p>
      <label className="check">
        <input type="checkbox" checked={config?.markAlerts !== false} onChange={async (e) => setConfig(await window.BA.setConfig({ markAlerts: e.target.checked }))} />
        <span className="box" aria-hidden />
        <span className="check-text">
          {t('Windows notification when someone you marked joins your lobby or match')}
          <small>{t('Shows over the game. The warning on the overlay and in the live match is always on.')}</small>
        </span>
      </label>
      <div className="btn-row">
        <Button
          onClick={async () => {
            const r = await window.BA.exportMarks()
            if (!r) return
            if ('error' in r) toast('error', r.error)
            else toast('info', tf('Saved {n} marks to {f}', { n: r.count, f: r.file.split(/[\\/]/).pop() || r.file }))
          }}
          disabled={!list.length}
        >
          {t('Export to share…')}
        </Button>
        <Button
          onClick={async () => {
            const r = await window.BA.importMarks()
            if (!r) return
            if ('error' in r) toast('error', t("Couldn't import: ") + r.error)
            else {
              toast('info', tf('Added {a} marks from {f}', { a: r.added, f: r.file }) + (r.skipped ? tf(' ({s} skipped: already marked or invalid)', { s: r.skipped }) : ''))
              await refresh()
            }
          }}
        >
          {t('Import from a friend…')}
        </Button>
        {list.length > 0 && (
          <span className="seg small-seg" role="radiogroup">
            {(['all', 'cheater', 'suspicious'] as const).map((k) => (
              <button key={k} type="button" role="radio" aria-checked={filter === k} className={'seg-btn' + (filter === k ? ' on' : '')} onClick={() => setFilter(k)}>
                {k === 'all' ? tf('All {n}', { n: list.length }) : markLabel(k) + ' ' + list.filter((m) => m.kind === k).length}
              </button>
            ))}
          </span>
        )}
      </div>
      <p className="dim small">{t("Exported files hold the account IDs, names, marks and notes. Imported marks never replace your own; you can edit or remove them like any other.")}</p>
      {list.length ? (
        <table className="tbl marks-tbl">
          <thead>
            <tr>
              <th>{t('Player')}</th>
              <th>{t('Mark')}</th>
              <th>{t('Note')}</th>
              <th>{t('Marked')}</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {shown.map((m) => (
              <tr key={m.pid}>
                <td>
                  <button type="button" className="linklike" onClick={() => go({ name: 'player', id: m.pid, label: m.name })}>
                    {m.name || m.pid}
                  </button>
                </td>
                <td>
                  <MarkTag mark={m} />
                </td>
                <td className="marks-note">{m.note || <span className="dim">—</span>}</td>
                <td className="dim small">
                  {day(m.at)}
                  {m.source ? <div>{tf('from {f}', { f: m.source })}</div> : null}
                </td>
                <td>
                  <Button
                    kind="quiet"
                    onClick={async () => {
                      await window.BA.setMark({ pid: m.pid, name: m.name, kind: null })
                      await refresh()
                    }}
                  >
                    {t('Remove')}
                  </Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p className="dim small">{t('No one yet. Open a player (click their name in a match, or search) and mark them as suspicious or a cheater.')}</p>
      )}
    </section>
  )
}

/** Settings: global list status, your reports, dev server override */
export function GlobalSettings(): React.JSX.Element | null {
  const state = useStore((s) => s.globalState)
  const setGlobal = useStore((s) => s.setGlobal)
  const config = useStore((s) => s.config)
  const setConfig = useStore((s) => s.setConfig)
  const go = useStore((s) => s.go)
  const [mine, setMine] = useState<MyReport[] | null>(null)
  const [me, setMe] = useState<{ trusted: boolean; blocked: boolean } | null>(null)
  const [mineErr, setMineErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [server, setServer] = useState(config?.globalServer || '')

  useEffect(() => {
    if (!state?.enabled) return
    void window.BA.globalMine().then((r) => {
      if ('error' in r) return setMineErr(r.error)
      setMine(r.reports)
      setMe({ trusted: r.trusted, blocked: r.blocked })
      setMineErr(null)
    })
  }, [state?.enabled, state?.checkedAt])

  const refresh = async (): Promise<void> => {
    setBusy(true)
    try {
      const st = await window.BA.globalRefresh()
      setGlobal({ state: st, list: await window.BA.globalList() })
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="panel">
      <h3>{t('Global cheater list')}</h3>
      <p className="small">
        {tf('Shared by every BA Scout user. Listed cheater: {c} checked the evidence and approved it. Suspected: a verified reporter reported the account and it hasn\'t been reviewed yet. Report or ask for an unmark from a player\'s page.', { c: GLOBAL_CONTACT })}
      </p>
      {!state?.enabled ? (
        <p className="dim small">{t('Not set up in this version of BA Scout.')}</p>
      ) : (
        <>
          <p className={state.error ? 'warn-text small' : 'small'}>
            {state.error
              ? tf("Couldn't reach the list: {e}. Using the copy from {d}.", { e: state.error, d: state.checkedAt ? ago(state.checkedAt) : t('never') })
              : tf('{a} listed cheaters, {b} suspected. Checked {d}.', { a: state.cheaters, b: state.suspected, d: state.checkedAt ? ago(state.checkedAt) : t('never') })}
          </p>
          <div className="btn-row">
            <Button onClick={() => void refresh()} disabled={busy}>
              {t(busy ? 'Checking…' : 'Check now')}
            </Button>
          </div>
          <h4 className="sub-h">
            {t('Your reports')}
            {me?.trusted && <span className="rstatus approved"> · {t('You\'re a verified reporter')}</span>}
            {me?.blocked && <span className="rstatus rejected"> · {t('Blocked from reporting')}</span>}
          </h4>
          {me && !me.trusted && !me.blocked && (
            <p className="dim small">{tf('{c} reviews your cheating reports before anyone else sees them. Verified reporters\' reports show the player as Suspected right away.', { c: GLOBAL_CONTACT })}</p>
          )}
          {mineErr && <p className="warn-text small">{mineErr}</p>}
          {mine && mine.length ? (
            <table className="tbl marks-tbl">
              <thead>
                <tr>
                  <th>#</th>
                  <th>{t('Player')}</th>
                  <th>{t('Request')}</th>
                  <th>{t('Status')}</th>
                  <th>{t('Sent')}</th>
                </tr>
              </thead>
              <tbody>
                {mine.map((r) => (
                  <tr key={r.id}>
                    <td className="dim">{r.id}</td>
                    <td>
                      <button type="button" className="linklike" onClick={() => go({ name: 'player', id: r.pid, label: r.name })}>
                        {r.name || r.pid}
                      </button>
                    </td>
                    <td>{t(r.type === 'mark' ? 'Cheating report' : 'Unmark request')}</td>
                    <td>
                      <span className={'rstatus ' + r.status}>{t(r.status === 'pending' ? 'Waiting for review' : r.status === 'approved' ? 'Approved' : 'Rejected')}</span>
                      {r.note && <div className="dim small">{r.note}</div>}
                    </td>
                    <td className="dim small">{ago(r.at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            !mineErr && <p className="dim small">{t("You haven't sent any reports from this PC.")}</p>
          )}
        </>
      )}
      {config?.devMode && (
        <label className="field">
          <span>{t('Server (dev mode; empty = built-in)')}</span>
          <input
            type="text"
            value={server}
            placeholder="https://ba-scout-global.you.workers.dev"
            onChange={(e) => setServer(e.target.value)}
            onBlur={async () => server !== (config.globalServer || '') && setConfig(await window.BA.setConfig({ globalServer: server.trim() }))}
          />
        </label>
      )}
    </section>
  )
}

/** Settings: your personal admin key, so Mark as cheater goes straight onto the global list */
export function AdminKeyBox(): React.JSX.Element {
  const admin = useStore((s) => s.admin)
  const setAdmin = useStore((s) => s.setAdmin)
  const [key, setKey] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const save = async (): Promise<void> => {
    setBusy(true)
    setErr(null)
    try {
      const r = await window.BA.globalAdminKey(key)
      if (!('role' in r)) setErr(r.error)
      else {
        setAdmin(r)
        setKey('')
      }
    } finally {
      setBusy(false)
    }
  }
  if (admin && !admin.error) {
    return (
      <div className="admin-key">
        <p className="small">
          {admin.role === 'mod'
            ? tf('Signed in as {n} (moderator). This key can only review reports; to mark cheaters from BA Scout, the owner can make you an admin in the admin panel (Members).', { n: admin.name })
            : tf('Signed in as {n} ({r}). Mark as cheater on a player puts them straight on the global list.', { n: admin.name, r: t(admin.role === 'owner' ? 'owner' : 'admin') })}
        </p>
        <Button
          kind="quiet"
          onClick={async () => {
            await window.BA.globalAdminClear()
            setAdmin(null)
          }}
        >
          {t('Remove key')}
        </Button>
      </div>
    )
  }
  return (
    <form
      className="admin-key"
      onSubmit={(e) => {
        e.preventDefault()
        void save()
      }}
    >
      <p className="small">{t('Moderators: paste your personal key (admin panel, Members) to mark cheaters straight from a player, without a report. It is kept encrypted on this PC.')}</p>
      {admin?.error && <p className="warn-text small">{t(admin.error)}</p>}
      <div className="btn-row">
        <input type="password" value={key} onChange={(e) => setKey(e.target.value)} placeholder="bsk_…" autoComplete="off" spellCheck={false} />
        <Button kind="primary" type="submit" disabled={busy || !key.trim()}>
          {t(busy ? 'Checking…' : 'Save key')}
        </Button>
      </div>
      {err && <p className="warn-text small">{t(err)}</p>}
    </form>
  )
}
