// Main window shell: sidebar, current page, toasts, and the in-app keyboard shortcuts
import brandMark from './assets/brand.svg'
import { useEffect } from 'react'
import { useStore, type Page } from './store'
import { Keys, Light } from './components/ui'
import LiveMatch from './pages/LiveMatch'
import Search from './pages/Search'
import PlayerPage from './pages/PlayerPage'
import ReplayPage from './pages/ReplayPage'
import GamePage from './pages/GamePage'
import Settings from './pages/Settings'
import Favourites from './pages/Favourites'
import { DecksPanel } from './components/Decks'
import Setup from './components/Setup'
import { AccountsDialog, SideMe } from './components/Accounts'
import { Greeting, Hat, HolidaySwitch, Lights, Snow, winterOn } from './components/Winter'
import { UpdateLine, UpdatePanel, VersionLine } from './components/Update'
import { setLang, t, tf } from './lib/i18n'

const NAV: { page: Page['name']; label: string; keys: string }[] = [
  { page: 'live', label: 'Live match', keys: 'Ctrl+1' },
  { page: 'search', label: 'Find a player', keys: 'Ctrl+2' },
  { page: 'favs', label: 'Favourites', keys: 'Ctrl+3' },
  { page: 'decks', label: 'My decks', keys: '' },
  { page: 'settings', label: 'Settings', keys: 'Ctrl+4' },
  { page: 'replays', label: 'Replays', keys: '' }
]

export default function App(): React.JSX.Element {
  const page = useStore((s) => s.page)
  const go = useStore((s) => s.go)
  // Language first, so everything below renders in it
  setLang(useStore((s) => s.config?.language))

  // Wire up push events once
  useEffect(() => {
    const st = useStore.getState()
    const refreshStatus = (): void => void window.BA.getStatus().then(st.setStatus)
    void window.BA.getConfig().then(st.setConfig)
    void window.BA.getSession().then(st.setSession)
    void window.BA.getQueryState().then(st.setQuery)
    void window.BA.listMarks().then(st.setMarks)
    void Promise.all([window.BA.globalState(), window.BA.globalList()]).then(([state, list]) => st.setGlobal({ state, list }))
    void window.BA.globalAdmin().then((a) => st.setAdmin(a)).catch(() => undefined)
    refreshStatus()
    const offs = [
      window.BA.on('session:state', st.setSession),
      window.BA.on('query:state', st.setQuery),
      window.BA.on('query:card', st.patchCard),
      window.BA.on('app:status', refreshStatus),
      window.BA.on('overlay:state', st.setOverlay),
      window.BA.on('config:changed', st.setConfig),
      window.BA.on('marks:changed', st.setMarks),
      window.BA.on('global:changed', st.setGlobal),
      window.BA.on('nav:player', (p) => useStore.getState().go({ name: 'player', id: p.id, label: p.name })),
      window.BA.on('toast', (t) => useStore.getState().toast(t.kind, t.text)),
      window.BA.on('accounts:prompt', st.setAccounts),
      window.BA.on('favs:changed', st.setFavs),
      window.BA.on('update:state', st.setUpdate)
    ]
    void window.BA.listFavs().then(st.setFavs)
    // A second account was seen while the app was closed: ask now
    void window.BA.getAccounts().then((a) => a.ask && st.setAccounts(a))
    const timer = setInterval(refreshStatus, 15000)
    return () => {
      offs.forEach((f) => f())
      clearInterval(timer)
    }
  }, [])

  // In-app shortcuts (only while this window has focus)
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      const typing = (e.target as HTMLElement)?.closest('input, textarea, select, [data-capture]')
      if (e.ctrlKey && !e.shiftKey && !e.altKey) {
        const nav = NAV.find((n) => n.keys === 'Ctrl+' + e.key)
        if (nav) {
          e.preventDefault()
          go({ name: nav.page } as Page)
          return
        }
        if (e.key.toLowerCase() === 'f') {
          e.preventDefault()
          go({ name: 'search' })
          setTimeout(() => document.getElementById('search-input')?.focus(), 0)
          return
        }
        if (e.key.toLowerCase() === 'r' && useStore.getState().page.name === 'live') {
          e.preventDefault()
          void window.BA.queryRoster(true)
          return
        }
      }
      if (e.key === 'Escape' && !typing && ['player', 'game'].includes(useStore.getState().page.name)) {
        e.preventDefault()
        useStore.getState().goBack()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [go])

  // Winter look (December to early January, Settings can turn it off)
  const winter = winterOn(useStore((s) => s.config)?.winterTheme)
  useEffect(() => {
    document.body.classList.toggle('winter', winter)
  }, [winter])

  return (
    <div className="shell">
      <Sidebar />
      <main className="content">
        {page.name === 'live' && <LiveMatch />}
        {page.name === 'search' && <Search />}
        {page.name === 'favs' && <Favourites />}
        {page.name === 'decks' && (
          <div className="page">
            <DecksPanel />
          </div>
        )}
        {page.name === 'settings' && <Settings />}
        {page.name === 'player' && <PlayerPage key={page.id} id={page.id} label={page.label} />}
        {page.name === 'game' && <GamePage key={page.fid} fid={page.fid} />}
        {page.name === 'replays' && <ReplayPage key={page.fid || 'list'} fid={page.fid} />}
      </main>
      <Toasts />
      <Setup />
      <AccountsDialog />
      <UpdatePanel />
    </div>
  )
}

function Sidebar(): React.JSX.Element {
  const page = useStore((s) => s.page)
  const trail = useStore((s) => s.trail)
  const go = useStore((s) => s.go)
  const status = useStore((s) => s.status)
  const config = useStore((s) => s.config)
  const overlay = useStore((s) => s.overlay)
  // On a profile or game: highlight the main page it was opened from
  const active = page.name === 'player' || page.name === 'game' ? (trail.find((p) => p.name !== 'player' && p.name !== 'game')?.name ?? 'live') : page.name

  const logState = !status ? 'idle' : !status.logFound ? 'bad' : status.watching && !status.stale ? 'ok' : 'idle'
  const logText = t(!status ? 'Starting…' : !status.logFound ? 'Game folder not set' : status.watching && !status.stale ? 'Game running' : 'Waiting for the game')
  const api = status?.api
  // One status line per BATRACE channel
  const channels = (api?.ch?.length ? api.ch : [{ n: 1 as const, clientId: '', state: 'idle' as const, message: null, requests: 0, perMin: 0 }]).map((c) => {
    const name = c.n === 1 ? t('Channel Alpha') : t('Channel Beta')
    const light: 'ok' | 'warn' | 'bad' | 'idle' = c.state === 'ok' ? 'ok' : c.state === 'paused' ? 'warn' : c.state === 'bad' ? 'bad' : 'idle'
    const what =
      c.state === 'ok'
        ? t('connected')
        : c.state === 'paused'
          ? t('paused')
          : c.state === 'off'
            ? config?.secondChannel === false
              ? t('off in Settings')
              : t('off')
            : c.state === 'idle'
              ? t('checking')
              : c.message || t('error')
    const tip = tf('{n} requests this session, up to {m} a minute', { n: c.requests, m: c.perMin }) + (c.state === 'paused' ? '\n' + t('BATRACE said slow down; it carries on by itself.') : c.state !== 'ok' && c.message ? '\n' + c.message : '')
    return { n: c.n, light, text: `${name}: ${what}`, tip }
  })
  const hk = config?.hotkeys
  const winter = winterOn(config?.winterTheme)

  return (
    <aside className="sidebar">
      {winter && <Snow />}
      {winter && <Lights />}
      <div className="brand">
        {/* Same picture as the app icon (build/icon.svg) */}
        <span className="brand-mark-wrap">
          <img className="brand-mark" src={brandMark} alt="" draggable={false} />
          {winter && <Hat />}
        </span>
        <span>{t("BA Scout")}{winter ? <Greeting /> : <small>{t("for Broken Arrow")}</small>}
        </span>
      </div>
      <nav className="nav">
        {NAV.map((n) => (
          <button key={n.page} type="button" className={'nav-item' + (active === n.page ? ' on' : '')} onClick={() => go({ name: n.page } as Page)}>
            <span>{t(n.label)}</span>
            <Keys combo={n.keys} small />
          </button>
        ))}
      </nav>

      <div className="side-block">
        <h4>{t("In game")}</h4>
        <div className="hk-row">
          <span>{t(overlay?.visible ? 'Hide overlay' : 'Show overlay')}</span>
          {hk?.overlayToggle ? <Keys combo={hk.overlayToggle} /> : <span className="dim">{t("not set")}</span>}
        </div>
        <div className="hk-row">
          <span>{t(overlay?.interactive ? 'Lock overlay' : 'Move / click overlay')}</span>
          {hk?.overlayInteract ? <Keys combo={hk.overlayInteract} /> : <span className="dim">{t("not set")}</span>}
        </div>
        {!!hk?.refresh && (
          <div className="hk-row">
            <span>{t("Re-scout match")}</span>
            <Keys combo={hk.refresh} />
          </div>
        )}
        {!!status?.hotkeyErrors?.length && (
          <p className="warn-text">{t("Taken by another app:")}{' '}{status.hotkeyErrors.join(', ')}{t(". Pick other keys in Settings.")}</p>
        )}
      </div>

      <div className="side-status">
        <div>
          <Light state={logState} /> {logText}
        </div>
        {channels.map((c) => (
          <div key={c.n} title={c.tip}>
            <Light state={c.light} /> {c.text}
          </div>
        ))}
        <HolidaySwitch />
        <UpdateLine />
        <SideMe />
        <LanguagePicker />
        <VersionLine />
      </div>
    </aside>
  )
}

function Toasts(): React.JSX.Element {
  const toasts = useStore((s) => s.toasts)
  const dismiss = useStore((s) => s.dismiss)
  return (
    <div className="toasts" role="status">
      {toasts.map((t) => (
        <div key={t.id} className={'toast ' + t.kind} onClick={() => dismiss(t.id)}>
          {t.text}
        </div>
      ))}
    </div>
  )
}

/** Bottom-left language switch */
function LanguagePicker(): React.JSX.Element | null {
  const config = useStore((s) => s.config)
  const setConfig = useStore((s) => s.setConfig)
  if (!config) return null
  const set = async (language: 'en' | 'ja'): Promise<void> => setConfig(await window.BA.setConfig({ language }))
  return (
    <div className="lang" role="radiogroup" aria-label={t('Language')}>
      {(
        [
          ['en', 'English'],
          ['ja', '日本語']
        ] as const
      ).map(([code, label]) => (
        <button key={code} type="button" role="radio" aria-checked={config.language === code} className={config.language === code ? 'on' : ''} onClick={() => void set(code)}>
          {label}
        </button>
      ))}
    </div>
  )
}
