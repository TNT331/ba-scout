// App updates: the bottom-left line, the "What's new" panel beside the sidebar, and Settings > Updates
import { useEffect, useRef, useState } from 'react'
import type { UpdateError, UpdateNote, UpdateState } from '@shared/ipc'
import { useStore } from '../store'
import { Button, Check } from './ui'
import { getLang, t, tf } from '../lib/i18n'
import { ago } from '../lib/format'

/** -1 / 0 / 1, "3.29.0" style; a 4th number is a nightly build that comes before its version (3.33.0.14 < 3.33.0) */
function cmpVer(a: string, b: string): number {
  const x = a.split('.').map((n) => parseInt(n, 10) || 0)
  const y = b.split('.').map((n) => parseInt(n, 10) || 0)
  for (let i = 0; i < 3; i++) {
    const d = (x[i] || 0) - (y[i] || 0)
    if (d) return d > 0 ? 1 : -1
  }
  const nx = x.length > 3 ? x[3] : null
  const ny = y.length > 3 ? y[3] : null
  if (nx === ny) return 0
  if (nx == null) return 1
  if (ny == null) return -1
  return nx > ny ? 1 : -1
}

/** A nightly test build (4 numbers) */
export const isNightlyVer = (v: string): boolean => v.split('.').length > 3

const mb = (bytes: number | null | undefined): string => (bytes == null ? '?' : bytes >= 100e6 ? String(Math.round(bytes / 1e6)) : (bytes / 1e6).toFixed(1))

/** A newer version is known (a failed later check keeps showing it) */
function hasNew(u: UpdateState): boolean {
  return !!u.latest && cmpVer(u.latest, u.current) > 0
}

/** Failed download/install (a failed check is only shown in Settings) */
function failed(u: UpdateState): boolean {
  return u.phase === 'error' && !!u.error && u.error.during !== 'check'
}

type View = 'restarting' | 'downloading' | 'verifying' | 'ready' | 'failed' | 'undone' | 'updated' | 'available' | null

function viewOf(u: UpdateState | null): View {
  if (!u) return null
  if (u.phase === 'restarting') return 'restarting'
  if (u.phase === 'downloading') return 'downloading'
  if (u.phase === 'verifying') return 'verifying'
  if (u.phase === 'ready') return 'ready'
  if (failed(u)) return 'failed'
  if (u.last?.kind === 'rolledBack') return 'undone'
  // A newer update replaces "Updated to x" (its notes stay under the version at the bottom left)
  if (hasNew(u) && (u.phase === 'available' || u.phase === 'checking' || u.phase === 'error' || u.phase === 'idle')) return 'available'
  if (u.last?.kind === 'updated') return 'updated'
  return null
}

/** Translated reason for an error code */
export function errorText(e: UpdateError): string {
  switch (e.code) {
    case 'offline':
      return t('No internet connection.')
    case 'server':
      return t("Couldn't reach the update server.")
    case 'badFile':
      return t('The download was damaged.')
    case 'disk':
      return e.needMb ? tf('Not enough disk space ({mb} MB needed).', { mb: e.needMb }) : t('Not enough disk space.')
    case 'blocked':
      return t('Windows or your antivirus blocked the files.')
    case 'locked':
      return t('Some files were busy (antivirus or OneDrive).')
    case 'noHash':
      return t('The update file is incomplete.')
    default:
      return e.detail ? tf('Something went wrong: {detail}', { detail: e.detail }) : t('Something went wrong.')
  }
}

function whyText(why: UpdateState['why']): string {
  switch (why) {
    case 'readonly':
      return t("Can't update in this folder (read-only, e.g. Program Files).")
    case 'dev':
      return t('Running from source: update with git.')
    case 'temp':
      return t('Running from a temporary folder. Unzip BA Scout first.')
    case 'space':
      return t('Not enough disk space for the update.')
    case 'minVersion':
      return t('This version is too old to update itself. Download the new one.')
    default:
      return ''
  }
}

/** Rollback reason (main sends a short code or a text) */
function rollbackReason(r: string | undefined): string {
  if (!r || r === 'start') return ''
  if (r === 'locked') return t('Some files were busy (antivirus or OneDrive).')
  if (r === 'blocked') return t('Windows or your antivirus blocked the files.')
  if (r === 'move') return t("Some files couldn't be moved into place.")
  return tf('Something went wrong: {detail}', { detail: r })
}

/** Restart into the new version; an error comes back as a toast */
async function restart(): Promise<void> {
  const r = await window.BA.updateRestart()
  if (r && r.error) useStore.getState().toast('error', tf("Couldn't restart: {why}", { why: r.error }))
}

// ---------- bottom-left line

export function UpdateLine(): React.JSX.Element | null {
  const u = useStore((s) => s.update)
  const open = useStore((s) => s.updOpen)
  const setOpen = useStore((s) => s.setUpdOpen)
  const view = viewOf(u)
  if (!u || !view) return null
  const v = u.latest || ''
  const lvl = u.level === 'major' ? 'major' : 'minor'
  const pct = u.progress && u.progress.total ? Math.floor((u.progress.got / u.progress.total) * 100) : 0

  let mark: 'minor' | 'major' | 'warn' | 'good' = lvl
  let text = ''
  if (view === 'restarting') text = t('Restarting…')
  else if (view === 'downloading') text = tf('Downloading {v} · {p}%', { v, p: pct })
  else if (view === 'verifying') text = t('Checking download…')
  else if (view === 'ready') text = tf('{v} ready', { v })
  else if (view === 'failed') {
    mark = 'warn'
    text = t('Update failed')
  } else if (view === 'undone') {
    mark = 'warn'
    text = t('Update undone')
  } else if (view === 'updated') {
    mark = 'good'
    text = tf('Updated to {v}', { v: u.last?.to || u.current })
  } else if (u.queued) text = tf('{v} after match', { v })
  else text = tf(lvl === 'major' ? 'Major update {v}' : 'Update {v} available', { v })

  const canClick = view !== 'restarting'
  return (
    <div className={'upd-line upd-' + mark}>
      <button
        type="button"
        id="upd-line-btn"
        className="upd-line-main"
        disabled={!canClick}
        aria-haspopup="dialog"
        aria-expanded={open}
        title={text}
        onClick={() => setOpen(!open)}
      >
        <span className="upd-mark" aria-hidden />
        <span className="upd-line-text">{text}</span>
        {view !== 'ready' && canClick && <span className="upd-chev" aria-hidden>›</span>}
      </button>
      {view === 'ready' && (
        <button type="button" className={'upd-line-act' + (u.inMatch ? ' off' : '')} disabled={u.inMatch} title={u.inMatch ? t('Finish the match first.') : undefined} onClick={() => void restart()}>
          {u.inMatch ? t('After the match') : t('Restart now')}
        </button>
      )}
      {view === 'downloading' && (
        <span className="upd-line-bar" aria-hidden>
          <span style={{ width: pct + '%' }} />
        </span>
      )}
    </div>
  )
}

// ---------- bottom-left version (always): hover for what's new, the channel and "Check for updates"

export function VersionLine(): React.JSX.Element | null {
  const u = useStore((s) => s.update)
  const status = useStore((s) => s.status)
  const [open, setOpen] = useState(false)
  const [checking, setChecking] = useState(false)
  const [checkErr, setCheckErr] = useState<UpdateError | null>(null)
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const current = u?.current || status?.version || ''
  if (!current) return null
  const nightly = isNightlyVer(current)
  const busy = checking || u?.phase === 'checking'
  const n = u?.currentNotes
  const lines = n ? noteLines(n) : []
  const show = (): void => {
    if (closeTimer.current) clearTimeout(closeTimer.current)
    setOpen(true)
  }
  // A short delay, so the mouse can move from the version onto the menu
  const hide = (): void => {
    if (closeTimer.current) clearTimeout(closeTimer.current)
    closeTimer.current = setTimeout(() => setOpen(false), 250)
  }
  const check = async (): Promise<void> => {
    setChecking(true)
    setCheckErr(null)
    try {
      const r = await window.BA.updateCheck()
      useStore.getState().setUpdate(r)
      setCheckErr(r.phase === 'error' && r.error ? r.error : null)
    } catch (e) {
      setCheckErr({ code: 'other', during: 'check', detail: e instanceof Error ? e.message : String(e) })
    } finally {
      setChecking(false)
    }
  }
  let state: string
  if (busy) state = t('Checking…')
  else if (checkErr) state = tf("Couldn't check: {reason}", { reason: errorText(checkErr) })
  else if (u && hasNew(u)) state = tf('{v} available', { v: u.latest || '' })
  else if (u?.checkedAt) state = t('Up to date') + ' · ' + tf('checked {ago}', { ago: ago(u.checkedAt) })
  else state = t('Not checked yet')
  return (
    <div className="ver-line" onMouseEnter={show} onMouseLeave={hide} onFocus={show} onBlur={hide}>
      <button type="button" className="ver-line-btn" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        {t('Version')} <b>{current}</b>
        {nightly && <span className="ver-tag">nightly</span>}
      </button>
      {open && (
        <div className="ver-pop" role="dialog" aria-label={t("What's new")}>
          <h4>{tf("What's new in {v}", { v: current })}</h4>
          <div className="ver-sub">
            {nightly ? t('Nightly test build') : t('Release')}
            {n?.date ? ' · ' + noteDate(n.date) : ''}
          </div>
          {lines.length ? (
            <ul>
              {lines.slice(0, 12).map((l, i) => (
                <li key={i}>{clean(l)}</li>
              ))}
            </ul>
          ) : (
            <p className="dim">{t('No notes for this version yet. They show after the next update check.')}</p>
          )}
          <div className="ver-row">
            <span className="dim">
              {u?.channel === 'nightly' ? t('Channel: Nightly (dev mode)') : t('Channel: Official')} · {state}
            </span>
            <Button disabled={busy || !u} onClick={() => void check()}>{busy ? t('Checking…') : t('Check for updates')}</Button>
          </div>
        </div>
      )}
    </div>
  )
}

// ---------- release notes (plain text only: React escapes it, no HTML, links stay text)

const MAX_CHARS = 6000
const MAX_LINES = 200

function noteLines(n: UpdateNote): string[] {
  const ja = getLang() === 'ja' && n.ja && n.ja.some((l) => l.trim())
  return (ja ? n.ja! : n.text).flatMap((l) => String(l).split(/\r?\n/))
}

function clean(s: string): string {
  return s.replace(/\*\*/g, '').replace(/`/g, '')
}

function noteDate(ms: number | null): string {
  if (!ms) return ''
  try {
    return new Date(ms).toLocaleDateString(getLang() === 'ja' ? 'ja-JP' : 'en-GB', { day: 'numeric', month: 'short' })
  } catch {
    return ''
  }
}

export function Notes({ notes }: { notes: UpdateNote[] }): React.JSX.Element | null {
  if (!notes.length) return null
  let chars = 0
  let lines = 0
  const out: React.JSX.Element[] = []
  for (const n of notes) {
    if (chars >= MAX_CHARS || lines >= MAX_LINES) break
    const blocks: React.JSX.Element[] = []
    let items: string[] = []
    const flush = (): void => {
      if (items.length) blocks.push(<ul key={'u' + blocks.length}>{items.map((x, i) => <li key={i}>{x}</li>)}</ul>)
      items = []
    }
    for (const raw of noteLines(n)) {
      let l = raw.trim()
      if (!l) continue
      if (chars >= MAX_CHARS || lines >= MAX_LINES) break
      if (chars + l.length > MAX_CHARS) l = l.slice(0, MAX_CHARS - chars) + '…'
      chars += l.length
      lines++
      const h = /^#{1,6}\s+(.*)$/.exec(l)
      if (h) {
        flush()
        blocks.push(<h6 key={'h' + blocks.length}>{clean(h[1])}</h6>)
      } else items.push(clean(l.replace(/^[-*•]\s+/, '')))
    }
    flush()
    out.push(
      <section key={n.version} className="upd-note">
        <div className="upd-note-head">
          <b>{n.version}</b>
          {n.level === 'major' && <span className="upd-tag upd-major">{t('Major')}</span>}
          <span className="upd-note-date">{noteDate(n.date)}</span>
        </div>
        {blocks}
      </section>
    )
  }
  return <div className="upd-notes">{out}</div>
}

// ---------- the "What's new" panel

export function UpdatePanel(): React.JSX.Element | null {
  const u = useStore((s) => s.update)
  const open = useStore((s) => s.updOpen)
  const setOpen = useStore((s) => s.setUpdOpen)
  const mainBtn = useRef<HTMLDivElement>(null)
  const view = viewOf(u)
  const shown = open && !!u && !!view && view !== 'restarting'

  // Focus the main button on open
  useEffect(() => {
    if (!shown) return
    const id = setTimeout(() => {
      const b = mainBtn.current?.querySelector<HTMLButtonElement>('.btn.primary:not(:disabled)') || mainBtn.current?.querySelector<HTMLButtonElement>('.btn:not(:disabled)')
      b?.focus()
    }, 0)
    return () => clearTimeout(id)
  }, [shown, view])

  // Nothing left to show: close
  useEffect(() => {
    if (open && !view) setOpen(false)
  }, [open, view, setOpen])

  if (!shown || !u || !view) return null

  const close = (): void => {
    setOpen(false)
    setTimeout(() => document.getElementById('upd-line-btn')?.focus(), 0)
  }
  const dismiss = (): void => {
    void window.BA.updateDismiss()
    close()
  }
  const lvl = u.level === 'major' ? 'major' : 'minor'
  const pct = u.progress && u.progress.total ? Math.floor((u.progress.got / u.progress.total) * 100) : 0
  const edge = view === 'failed' || view === 'undone' ? 'warn' : view === 'updated' ? 'good' : lvl
  const title = view === 'failed' ? t('Update failed') : view === 'undone' ? t('Update undone') : view === 'updated' ? tf('Updated to {v}', { v: u.last?.to || u.current }) : t("What's new")
  const notes = view === 'updated' ? u.last?.notes || [] : view === 'undone' ? [] : u.notes

  // Rolled back: the version that was tried and the one we are on again
  const tried = u.last ? (u.last.from === u.current ? u.last.to : u.last.from) : ''

  let body: React.JSX.Element | null = null
  let foot: React.JSX.Element | null = null
  if (view === 'failed' && u.error) {
    body = (
      <div className="upd-msg">
        {errorText(u.error)}
        <small>{tf('Nothing was changed. You are still on {v}.', { v: u.current })}</small>
      </div>
    )
    foot = (
      <>
        <span />
        <Button kind="quiet" onClick={close}>{t('Close')}</Button>
        <Button kind="primary" onClick={() => void window.BA.updateDownload()}>{t('Retry')}</Button>
      </>
    )
  } else if (view === 'undone') {
    const why = rollbackReason(u.last?.reason)
    body = (
      <div className="upd-msg">
        {tf("Version {new} didn't start properly, so BA Scout went back to {old}.", { new: tried, old: u.current })}
        {why && <small>{why}</small>}
        <small>{t('Nothing was lost. Its files were removed.')}</small>
      </div>
    )
    foot = (
      <>
        <span />
        <Button kind="primary" onClick={dismiss}>{t('OK')}</Button>
        <Button
          onClick={() => {
            void window.BA.updateDownload(true)
            void window.BA.updateDismiss()
          }}
        >
          {t('Try again')}
        </Button>
      </>
    )
  } else if (view === 'updated') {
    foot = (
      <>
        <span />
        <Button kind="primary" onClick={dismiss}>{t('OK')}</Button>
      </>
    )
  } else if (view === 'downloading' || view === 'verifying') {
    const p = view === 'verifying' ? 100 : pct
    body = (
      <div className="upd-progress">
        <div className="upd-bar" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={p} aria-label={t('Download')}>
          <span style={{ width: p + '%' }} />
        </div>
        <small>{view === 'verifying' ? t('Checking download…') : `${pct}% · ` + tf('{a} of {b} MB', { a: mb(u.progress?.got), b: mb(u.progress?.total ?? u.size) })}</small>
      </div>
    )
    foot =
      view === 'downloading' ? (
        <>
          <span className="upd-foot-note">{t('You can keep using BA Scout.')}</span>
          <Button onClick={() => void window.BA.updateCancel()}>{t('Cancel')}</Button>
        </>
      ) : null
  } else if (view === 'ready') {
    foot = (
      <>
        <span className="upd-foot-note">{u.inMatch ? t('Finish the match first.') : t('Takes a few seconds. Settings stay.')}</span>
        <Button kind="quiet" onClick={close}>{t('Later')}</Button>
        <Button kind="primary" disabled={u.inMatch} onClick={() => void restart()}>{t('Restart now')}</Button>
      </>
    )
  } else if (u.queued) {
    foot = (
      <>
        <span className="upd-foot-note">{t('Will download after this match.')}</span>
        <Button onClick={() => void window.BA.updateCancel()}>{t('Cancel')}</Button>
      </>
    )
  } else if (!u.canInstall) {
    body = <div className="upd-msg">{whyText(u.why) || t("BA Scout can't update itself here.")}</div>
    foot = (
      <>
        <span className="upd-foot-note">{u.size ? tf('{mb} MB download', { mb: mb(u.size) }) : ''}</span>
        <Button kind="quiet" onClick={close}>{t('Later')}</Button>
        <Button kind="primary" onClick={() => void window.BA.updateOpenReleases()}>{t('Download manually')}</Button>
      </>
    )
  } else {
    foot = (
      <>
        <span className="upd-foot-note">{u.size ? tf('{mb} MB download', { mb: mb(u.size) }) : ''}</span>
        <Button kind="quiet" onClick={close}>{t('Later')}</Button>
        <Button kind="primary" onClick={() => void window.BA.updateDownload()}>{t('Update')}</Button>
      </>
    )
  }

  const showRange = view !== 'undone' && view !== 'updated' && !!u.latest
  return (
    <div
      className={'upd-panel upd-' + edge}
      role="dialog"
      aria-labelledby="upd-title"
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.stopPropagation()
          close()
        }
      }}
    >
      <header className="upd-head">
        <h3 id="upd-title">{title}</h3>
        {showRange && (
          <span className="upd-range">
            {u.current} → <b>{u.latest}</b>
          </span>
        )}
        {showRange && u.level && <span className={'upd-tag upd-' + lvl}>{lvl === 'major' ? t('Major') : t('Minor')}</span>}
        <button type="button" className="upd-x" aria-label={t('Close')} onClick={close}>
          ×
        </button>
      </header>
      <div className="upd-body" tabIndex={notes.length ? 0 : -1}>
        {body}
        <Notes notes={notes} />
      </div>
      {foot && (
        <footer className="upd-foot" ref={mainBtn}>
          {foot}
        </footer>
      )}
    </div>
  )
}

// ---------- Settings > Updates

export function UpdateSettings(): React.JSX.Element | null {
  const u = useStore((s) => s.update)
  const config = useStore((s) => s.config)
  const setConfig = useStore((s) => s.setConfig)
  const status = useStore((s) => s.status)
  const setOpen = useStore((s) => s.setUpdOpen)
  const [checking, setChecking] = useState(false)
  const [checkErr, setCheckErr] = useState<UpdateError | null>(null)
  if (!config) return null

  const current = u?.current || status?.version || ''
  const view = viewOf(u)
  const busy = checking || u?.phase === 'checking'
  const skip = config.updateSkip && current && cmpVer(config.updateSkip, current) > 0 ? config.updateSkip : null

  let line: React.JSX.Element
  if (busy) line = <span>{t('Checking…')}</span>
  else if (checkErr) line = <span className="warn-text">{tf("Couldn't check: {reason}", { reason: errorText(checkErr) })}</span>
  else if (u && hasNew(u) && view) line = <span className={'upd-avail upd-' + (u.level === 'major' ? 'major' : 'minor')}>{tf('{v} available', { v: u.latest || '' })}</span>
  else if (u?.checkedAt) line = <span>{t('Up to date')} · {tf('checked {ago}', { ago: ago(u.checkedAt) })}</span>
  else line = <span>{t('Not checked yet')}</span>

  return (
    <section className="panel upd-settings">
      <h3>{t('Updates')}</h3>
      <div className="upd-set-row">
        <div>
          <b>BA Scout {current}</b>
          <small className="dim">{line}</small>
        </div>
        {u && hasNew(u) && view && !busy && !checkErr ? (
          <Button kind="primary" onClick={() => setOpen(true)}>{t("What's new")}</Button>
        ) : (
          <small className="dim">{t('Check for updates: hover the version at the bottom left.')}</small>
        )}
      </div>
      {skip && view !== 'downloading' && view !== 'ready' && (
        <div className="upd-set-row">
          <small className="dim">{tf("Version {v} was skipped because it didn't start properly.", { v: skip })}</small>
          <Button onClick={() => void window.BA.updateDownload(true)}>{t('Try again')}</Button>
        </div>
      )}
      <Check checked={config.updateCheck !== false} onChange={async (v) => setConfig(await window.BA.setConfig({ updateCheck: v }))} hint="When BA Scout starts and every 6 hours. Never downloads without you.">
        {t('Check automatically')}
      </Check>
    </section>
  )
}
