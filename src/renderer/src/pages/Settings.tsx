// Settings: game folder, overlay, hotkeys, scouting
import { useEffect, useRef, useState } from 'react'
import type { DisplayChoice, Hotkeys, OverlayCorner, Settings as S } from '@shared/ipc'
import { useStore } from '../store'
import { Button, Check, Keys, Segmented } from '../components/ui'
import { DEFAULT_COLORS, palette } from '../lib/colors'
import { decodeColorCode, encodeColorCode } from '@shared/colorCode'
import { t, tf } from '../lib/i18n'
import { AdminKeyBox, GlobalSettings, MarksSettings } from '../components/Marks'
import { UpdateSettings } from '../components/Update'

export default function Settings(): React.JSX.Element {
  const config = useStore((s) => s.config)
  const setConfig = useStore((s) => s.setConfig)
  const status = useStore((s) => s.status)
  const toast = useStore((s) => s.toast)
  const globalState = useStore((s) => s.globalState)
  const [displays, setDisplays] = useState<DisplayChoice[]>([])
  const [bench, setBench] = useState<string | null>(null)
  const taps = useRef(0)
  const lastTap = useRef(0)
  const [benching, setBenching] = useState(false)

  useEffect(() => void window.BA.listDisplays().then(setDisplays), [])

  if (!config) return <div className="page" />

  const save = async (patch: Partial<S>): Promise<void> => setConfig(await window.BA.setConfig(patch))
  const cols = config.overlayColumns

  return (
    <div className="page settings">
      <header className="page-head">
        <div>
          <h1>{t("Settings")}</h1>
          <p className="sub">{t("Changes save as you make them.")}</p>
        </div>
      </header>

      <section className="panel">
        <h3>{t("Game folder")}</h3>
        <p className="path">
          {config.logDir || <span className="dim">{t("Not set")}</span>}
          {config.logDir && !status?.logFound && <span className="warn-text">{' '}{t("(folder not found)")}</span>}
        </p>
        <div className="btn-row">
          <Button
            kind="primary"
            onClick={async () => {
              const r = await window.BA.detectGameDir()
              if ('error' in r) toast('warn', r.error)
              else setConfig(r)
            }}
          >{t("Find automatically")}</Button>
          <Button
            onClick={async () => {
              const r = await window.BA.selectGameDir()
              if (!r) return
              if ('error' in r) toast('warn', r.error)
              else setConfig(r)
            }}
          >{t("Choose folder…")}</Button>
          <Button kind="quiet" onClick={() => void window.BA.openLogDir()} disabled={!config.logDir}>{t("Open log folder")}</Button>
        </div>
        <p className="dim small">{t("The Broken Arrow install folder (the one with BrokenArrow.exe), usually under steamapps\\common\\broken_arrow.")}</p>
      </section>

      <section className="panel">
        <h3>{t('Startup')}</h3>
        <Check
          checked={config.launchWithGame}
          onChange={(v) => void save({ launchWithGame: v })}
          hint="Starts hidden with Windows and opens when the game starts. Closing the window keeps it in the tray; quit from the tray icon. Works in the portable app."
        >
          {t('Open with Broken Arrow')}
        </Check>
        <Check checked={config.winterTheme !== false} onChange={(v) => void save({ winterTheme: v })} hint="Snow, lights and a Santa hat, in December and early January.">
          {t('Winter look')}
        </Check>
        <div className="btn-row">
          <Button kind="quiet" onClick={() => void save({ setupDone: false })}>
            {t('Run first-launch setup again')}
          </Button>
        </div>
      </section>

      <section className="panel">
        <h3>{t("In-game overlay")}</h3>
        <div className="form-grid">
          <Check checked={config.overlayEnabled} onChange={(v) => void save({ overlayEnabled: v })} hint="Needs the game in Borderless or Windowed mode.">{t("Use the overlay")}</Check>
          <Check
            checked={config.overlayAutoShow}
            onChange={(v) => void save({ overlayAutoShow: v })}
            hint="Appears once per match, when everyone's basic stats are in. Close it with × or the hotkey."
          >{t("Show it automatically in each match")}</Check>
          <label className="field">
            <span>{t("Hide automatically after")}</span>
            <select value={config.overlayAutoHideSec} onChange={(e) => void save({ overlayAutoHideSec: Number(e.target.value) })}>
              <option value={0}>{t("Never (hide with the hotkey)")}</option>
              <option value={30}>{t("30 seconds")}</option>
              <option value={60}>{t("1 minute")}</option>
              <option value={120}>{t("2 minutes")}</option>
              <option value={180}>{t("3 minutes")}</option>
              <option value={300}>{t("5 minutes")}</option>
            </select>
          </label>
          <div className="field">
            <span>{t("Position")}</span>
            <Segmented<OverlayCorner>
              value={config.overlayCorner}
              onChange={(v) => void save({ overlayCorner: v, overlayPos: null })}
              options={[
                { value: 'top-left', label: 'Top left' },
                { value: 'top-center', label: 'Top' },
                { value: 'top-right', label: 'Top right' },
                { value: 'bottom-left', label: 'Bottom left' },
                { value: 'bottom-right', label: 'Bottom right' }
              ]}
            />
            {config.overlayPos && <small className="dim">{t("Using the spot you dragged it to.")}</small>}
          </div>
          {displays.length > 1 && (
            <label className="field">
              <span>{t("Screen")}</span>
              <select value={config.overlayDisplayId} onChange={(e) => void save({ overlayDisplayId: e.target.value, overlayPos: null })}>
                <option value="">{t("The game's screen (auto)")}</option>
                {displays.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.label}
                  </option>
                ))}
              </select>
            </label>
          )}
          <RangeField min={0.7} max={1.6} step={0.05} value={config.overlayScale} onCommit={(v) => void save({ overlayScale: v })}>
            {(v) => <span>{t("Size")}{' '}{Math.round(v * 100)}%</span>}
          </RangeField>
          <RangeField min={0} max={1} step={0.05} value={config.overlayOpacity} onCommit={(v) => void save({ overlayOpacity: v })}>
            {(v) => <span>{t("Background")}{' '}{Math.round(v * 100)}{t("% (text always stays solid)")}</span>}
          </RangeField>
        </div>

        <div className="form-grid">
          <Check
            checked={config.overlayBreakdown !== false}
            onChange={(v) => void save({ overlayBreakdown: v })}
            hint="Under the players: each enemy's deck, key units and warnings. The breakdown hotkey flips to your team."
          >{t("Show the team breakdown")}</Check>
          <Check
            checked={config.replayOverlay !== false}
            onChange={(v) => void save({ replayOverlay: v })}
            hint={tf('Timer bar, kill feed and side panels when you watch a replay. {key} hides or shows all of it during a replay.', { key: config.hotkeys.overlayToggle || 'F7' })}
          >{t('Show the replay overlay')}</Check>
        </div>

        <h4>{t("Overlay columns")}</h4>
        <div className="check-row">
          {(
            [
              ['skill', 'Skill'],
              ['elo', 'ELO'],
              ['kd', 'K/D'],
              ['winRate', 'Win rate'],
              ['form', 'Last 10'],
              ['nation', 'Flag'],
              ['met', 'Met before']
            ] as [keyof S['overlayColumns'], string][]
          ).map(([k, label]) => (
            <Check key={k} checked={cols[k]} onChange={(v) => void save({ overlayColumns: { ...cols, [k]: v } })}>
              {t(label)}
            </Check>
          ))}
        </div>

        <div className="btn-row">
          <Button kind="primary" onClick={() => void window.BA.overlaySimulate()} disabled={!config.overlayEnabled}>{t("Simulate a full lobby")}</Button>
          <Button onClick={() => void window.BA.overlayPreview()} disabled={!config.overlayEnabled}>{t("Preview and drag into place")}</Button>
          <Button onClick={async () => setConfig(await window.BA.overlayResetPosition())}>{t("Reset position")}</Button>
        </div>
        <p className="dim small">{t("Simulate shows a made-up 5v5 over your screen exactly as in a match, breakdown and warnings included; press")}{' '}
          <Keys combo={config.hotkeys.breakdownPage || 'F6'} small />{' '}{t("to flip the breakdown and")}{' '}<Keys combo={config.hotkeys.overlayToggle || 'F7'} small />{' '}{t("to close it.")}</p>
        <p className="dim small">{t("The preview shows sample players. Drag the title bar to move it, then press")}{' '}<Keys combo={config.hotkeys.overlayInteract || 'F8'} small />{' '}{t("or")}{' '}
          <Keys combo={config.hotkeys.overlayToggle || 'F7'} small />{' '}{t("to finish.")}</p>
      </section>

      <PlayerColorsPanel />

      <section className="panel">
        <h3>{t("Hotkeys")}</h3>
        <p className="dim small">{t("These work while the game is focused. Click a key to change it, then press the new key or combination.")}</p>
        <div className="hotkeys">
          {(
            [
              ['overlayToggle', 'Show or hide the overlay'],
              ['breakdownPage', 'Switch the breakdown between enemies and your team'],
              ['overlayInteract', 'Make the overlay clickable (to move it or open a player)'],
              ['refresh', 'Scout the current match again'],
              ['showWindow', 'Bring this window to the front']
            ] as [keyof Hotkeys, string][]
          ).map(([k, label]) => (
            <HotkeyRow
              key={k}
              label={label}
              value={config.hotkeys[k]}
              failed={!!status?.hotkeyErrors.includes(config.hotkeys[k])}
              onChange={(v) => void save({ hotkeys: { ...config.hotkeys, [k]: v } })}
            />
          ))}
        </div>
      </section>

      <section className="panel">
        <h3>{t("Scouting")}</h3>
        <div className="form-grid">
          <Check checked={config.autoQuery} onChange={(v) => void save({ autoQuery: v })}>{t("Look up every player when a match loads")}</Check>
          <Check
            checked={config.sampleFullMatches}
            onChange={(v) => void save({ sampleFullMatches: v })}
            hint="Pulls each player's latest 2 full games after the basic stats and skill: about 25 extra seconds for a full lobby."
          >{t("Nation flags and sharper skill scores")}</Check>
          <label className="field">
            <span>{t('Leave games shorter than this out of K/D and skill')}</span>
            <select value={config.kdMinMinutes} onChange={(e) => void save({ kdMinMinutes: Number(e.target.value) })}>
              <option value={15}>{t("15 minutes")}</option>
              <option value={20}>{t("20 minutes (recommended)")}</option>
              <option value={25}>{t("25 minutes")}</option>
            </select>
            <small className="dim">{t('Early surrenders say little about how someone plays, so they count for neither K/D nor the skill score. They still count for win rate. Applies from the next scout.')}</small>
          </label>
          <Check
            checked={config.matchSyncEnabled}
            onChange={(v) => void save({ matchSyncEnabled: v })}
            hint="Checks your last 10 games once an hour so 'played with before' stays complete."
          >{t("Keep my match history up to date")}</Check>
          <Check
            checked={config.unitsPrefetchEnemies}
            onChange={(v) => void save({ unitsPrefetchEnemies: v })}
            hint="After scouting, reads every player's last 30 games (enemy team first) for the breakdown: about 1.2 s per game, so a full lobby takes a few minutes the first time and is quick after that."
          >{t("Build the team breakdowns")}</Check>
          <Check
            checked={config.secondChannel !== false}
            onChange={(v) => void save({ secondChannel: v })}
            hint="Uses BA Scout's second BATRACE channel, Beta, too, so two lookups run at once: scouting takes about half as long. It turns itself off if BATRACE doesn't answer on it."
          >{t("Second BATRACE channel")}</Check>
          {config.secondChannel !== false && status?.api.ch?.[1]?.state === 'off' && status.api.ch[1].message && (
            <p className="warn-text small">{tf('Channel Beta is off for now: {why}. Turn it off and on again to retry.', { why: status.api.ch[1].message })}</p>
          )}
          {/* 1.2 to 3 s; dev mode goes down to 0.4 s */}
          <RangeField
            min={config.devMode ? 0.4 : 1.2}
            max={3}
            step={0.1}
            value={(!config.devMode && config.apiDelayMs < 1200 ? 1200 : config.apiDelayMs) / 1000}
            onCommit={(v) => void save({ apiDelayMs: Math.round(v * 1000) })}
          >
            {(sec) => {
              const gap = Math.round(sec * 1000)
              const note = gap === 1200 ? ' ' + t('(recommended)') : gap < 1200 ? ' ' + t('(dev testing)') : ''
              return (
                <span>
                  {t('Gap between BATRACE requests')}{' '}{(gap / 1000).toFixed(1)} s{note}
                </span>
              )
            }}
          </RangeField>
          {config.devMode && config.apiDelayMs < 1200 && (
            <p className="dim small">
              {t('Faster than 1.2 s is for testing only. BA Scout stays under the per-minute limit it has learned (100 a minute at most) and pauses whenever BATRACE says slow down.')}
            </p>
          )}
          {config.devMode && status?.api.paced && status.api.perMin != null && (
            <p className="dim small">
              {status.api.ch?.[1] && status.api.ch[1].state !== 'off'
                ? tf('BATRACE limit learned: about {n} requests a minute on channel Alpha, {m} on channel Beta.', { n: status.api.perMin, m: status.api.ch[1].perMin })
                : tf('BATRACE limit learned: about {n} requests a minute.', { n: status.api.perMin })}
              {status.api.gamesPerMin != null && ' ' + tf('Full games: about {n} a minute.', { n: status.api.gamesPerMin })}
            </p>
          )}
          {/* Dev mode only: nightly test builds as updates */}
          {config.devMode && (
            <div className="field">
              <label>{t('Update channel')}</label>
              <div className="seg">
                {(['official', 'nightly'] as const).map((c) => (
                  <button
                    key={c}
                    type="button"
                    className={'seg-btn' + ((config.updateChannel || 'official') === c ? ' on' : '')}
                    onClick={async () => {
                      setConfig(await window.BA.setConfig({ updateChannel: c }))
                      useStore.getState().setUpdate(await window.BA.updateCheck())
                    }}
                  >
                    {c === 'official' ? t('Official') : t('Nightly (test builds)')}
                  </button>
                ))}
              </div>
              <small className="dim">{t('Nightly also offers the test builds Claude uploads, as normal updates. Back on Official, you get the next official release.')}</small>
            </div>
          )}
          {/* Dev mode only (hidden: tap the version at the bottom 7 times): measure BATRACE's real limit */}
          {config.devMode && (
            <div className="field">
              <Button
                disabled={benching}
                onClick={async () => {
                  setBenching(true)
                  setBench(t('Testing… up to 4 minutes. Lookups wait until it finishes.'))
                  const r = await window.BA.limitTest()
                  setBenching(false)
                  if ('error' in r && !('sent' in r)) return setBench(r.error)
                  const chans = r.channels?.length
                    ? r.channels
                    : [{ channel: 1 as const, clientId: '', sent: r.sent, hit: r.hit, atPace: r.atPace, perMinute: r.perMinute, retryAfter: r.retryAfter, budget: r.budget, error: r.error }]
                  const lines: string[] = []
                  for (const c of chans) {
                    lines.push((c.channel === 1 ? t('Channel Alpha') : t('Channel Beta')) + '' + ':')
                    lines.push(
                      '  ' +
                        (c.hit
                          ? tf('BATRACE said slow down after {n} requests in a minute (asked to wait {w} s; fastest pace tried: {p} a minute).', { n: c.perMinute, w: c.retryAfter ?? '?', p: c.atPace })
                          : tf('No slow-down: the limit is at least {n} requests a minute.', { n: c.perMinute }))
                    )
                    if (c.error) lines.push('  ' + tf('Stopped early: {why}', { why: c.error }))
                    lines.push('  ' + tf('Now paces itself to {n} a minute.', { n: c.budget }))
                  }
                  if (r.shared === true) lines.push(t('Both channels hit the limit together: BATRACE counts them as one, so channel Beta is off for now.'))
                  else if (r.shared === false) lines.push(t('The channels have separate limits: two at once is twice as fast.'))
                  const g = r.games
                  if (g) {
                    lines.push(t('Full games (both channels together):'))
                    lines.push(
                      '  ' +
                        (g.hit
                          ? tf('BATRACE said slow down after {n} requests in a minute (asked to wait {w} s; fastest pace tried: {p} a minute).', { n: g.perMinute, w: g.retryAfter ?? '?', p: g.atPace })
                          : tf('No slow-down: the limit is at least {n} requests a minute.', { n: g.perMinute }))
                    )
                    if (g.error) lines.push('  ' + tf('Stopped early: {why}', { why: g.error }))
                    lines.push('  ' + tf('Now paces itself to {n} a minute.', { n: g.budget }))
                  } else if (g === null) lines.push(t('Full games: skipped (scout a match first, so there are games to test with).'))
                  lines.push(tf('Spacing that stays under the limit: {ms} ms.', { ms: r.safeSpacingMs }))
                  setBench(lines.join('\n'))
                }}
              >
                {t('Test BATRACE rate limit')}
              </Button>
              <small>{t('Looks up TNT331 for real (history, player info, form analysis) on each channel in turn, then their full games, faster and faster (1.2 s apart down to 0.3 s), until BATRACE says slow down. At most 250 requests per channel; a few minutes in all.')}</small>
              {bench && <small style={{ whiteSpace: 'pre-line' }}>{bench}</small>}
            </div>
          )}
        </div>
      </section>

      <GlobalSettings />

      <MarksSettings />

      {globalState?.enabled && (
        <section className="panel">
          <h3>{t('Admin tools')}</h3>
          <p className="small">{t('For the cheater-list owner and moderators: review reports in the admin panel. Sign in with your key; the panel keeps it on this PC only if you tick "Remember".')}</p>
          <div className="admin-btns">
            <Button kind="primary" onClick={() => void window.BA.openAdmin()}>{t('Open admin panel')}</Button>
            <Button onClick={() => void window.BA.openAdmin(true)}>{t('Open in browser')}</Button>
          </div>
          <AdminKeyBox />
        </section>
      )}

      <UpdateSettings />

      <section className="panel">
        <h3>{t("Diagnostics")}</h3>
        <p className="small">{t("BA Scout keeps a log of every BATRACE request, what it read from the game log, and anything missing or unexpected. After a test match, save a report and send the file.")}</p>
        <div className="btn-row">
          <Button
            kind="primary"
            onClick={async () => {
              const r = await window.BA.saveDiagnostics()
              if ('error' in r) toast('error', t("Couldn't save the report: ") + r.error)
              else toast('info', t('Saved to your Desktop: ') + r.file.split(/[\\/]/).pop())
            }}
          >{t("Save diagnostics report")}</Button>
          <Button kind="quiet" onClick={() => void window.BA.openLogs()}>{t("Open log folder")}</Button>
        </div>
        {status?.pcId && <p className="dim small">{t('PC id (matches the admin panel):')} <span className="mono">{status.pcId}</span></p>}
        <p className="dim small">{t("The report is one zip on your Desktop. It contains the logs, BATRACE's replies for the players in your last scouted match (public data: names, IDs, match stats), what BA Scout calculated from them, your settings, and the end of the game log.")}</p>
      </section>

      <p className="dim small">{t('Replay map idea: BA-Briefing by JohnJinHM. Deck file format: BA Deck Editor by Mike-iLeech.')}</p>
      {/* Version */}
      <p
        className="dim small settings-version"
        onClick={() => {
          const now = Date.now()
          // Taps more than 1.5 s apart start the count over
          taps.current = now - lastTap.current > 1500 ? 1 : taps.current + 1
          lastTap.current = now
          const left = 7 - taps.current
          if (left <= 0) {
            taps.current = 0
            const on = !config.devMode
            void save({ devMode: on })
            toast('info', on ? t('Dev mode on') : t('Dev mode off'))
          } else if (left <= 3) toast('info', tf(config.devMode ? '{n} more taps to turn dev mode off' : '{n} more taps to dev mode', { n: left }))
        }}
      >
        BA Scout {status?.version || ''}
        {config.devMode ? ' · ' + t('dev mode') : ''}
      </p>
    </div>
  )
}

/**
 * Slider / colour input that shows the value live while dragging but saves once, when released
 * (the native change event: mouse up, a key step, or the colour picker closing). Each save rewrites
 * settings.json and resizes the overlay, so saving every drag step was slow.
 */
function useDraft<T extends string | number>(value: T, onCommit: (v: T) => void, parse: (s: string) => T): [T, { current: HTMLInputElement | null }, (s: string) => void] {
  const [draft, setDraft] = useState<T | null>(null)
  const ref = useRef<HTMLInputElement>(null)
  const commit = useRef(onCommit)
  commit.current = onCommit
  const parser = useRef(parse)
  parser.current = parse
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const onChange = (): void => commit.current?.(parser.current?.(el.value) as T)
    el.addEventListener('change', onChange)
    return () => el.removeEventListener('change', onChange)
  }, [])
  // The saved value arrived (or changed elsewhere): show it again
  useEffect(() => setDraft(null), [value])
  return [draft ?? value, ref, (s) => setDraft(parse(s))]
}

function RangeField({ min, max, step, value, onCommit, children }: { min: number; max: number; step: number; value: number; onCommit: (v: number) => void; children: (live: number) => React.JSX.Element }): React.JSX.Element {
  const [live, ref, setLive] = useDraft(value, onCommit, Number)
  return (
    <label className="field">
      {children(live)}
      <input ref={ref} type="range" min={min} max={max} step={step} value={live} onChange={(e) => setLive(e.target.value)} />
    </label>
  )
}

function ColorInput({ value, disabled, onCommit }: { value: string; disabled?: boolean; onCommit: (v: string) => void }): React.JSX.Element {
  const [live, ref, setLive] = useDraft(value, onCommit, String)
  return <input ref={ref} type="color" value={live} disabled={disabled} onChange={(e) => setLive(e.target.value)} />
}

/** Click, then press keys */
function HotkeyRow({ label, value, failed, onChange }: { label: string; value: string; failed: boolean; onChange: (v: string) => void }): React.JSX.Element {
  const [recording, setRecording] = useState(false)
  const change = useRef(onChange)
  change.current = onChange

  useEffect(() => {
    if (!recording) return
    void window.BA.suspendHotkeys(true)
    const onKey = (e: KeyboardEvent): void => {
      e.preventDefault()
      e.stopPropagation()
      if (e.key === 'Escape') return setRecording(false)
      if (e.key === 'Backspace' || e.key === 'Delete') {
        change.current('')
        return setRecording(false)
      }
      const acc = toAccelerator(e)
      if (!acc) return // only modifiers so far
      change.current(acc)
      setRecording(false)
    }
    window.addEventListener('keydown', onKey, true)
    return () => {
      window.removeEventListener('keydown', onKey, true)
      void window.BA.suspendHotkeys(false)
    }
  }, [recording])

  return (
    <div className={'hk-set' + (failed ? ' failed' : '')}>
      <span>{t(label)}</span>
      <button type="button" data-capture className={'hk-btn' + (recording ? ' rec' : '')} onClick={() => setRecording((r) => !r)}>
        {recording ? t('Press keys… (Esc cancels, Backspace clears)') : value ? <Keys combo={value} /> : <span className="dim">{t("Not set")}</span>}
      </button>
      {failed && <small className="warn-text">{t("Another app already uses this key.")}</small>}
    </div>
  )
}

/** KeyboardEvent → Electron accelerator ("Ctrl+Shift+F7") */
function toAccelerator(e: KeyboardEvent): string | null {
  const mods: string[] = []
  if (e.ctrlKey) mods.push('Ctrl')
  if (e.altKey) mods.push('Alt')
  if (e.shiftKey) mods.push('Shift')
  const code = e.code
  let key: string | null = null
  if (/^Key[A-Z]$/.test(code)) key = code.slice(3)
  else if (/^Digit\d$/.test(code)) key = code.slice(5)
  else if (/^F\d{1,2}$/.test(code)) key = code
  else if (/^Numpad\d$/.test(code)) key = 'num' + code.slice(6)
  else {
    const map: Record<string, string> = {
      Backquote: '`',
      Minus: '-',
      Equal: '=',
      BracketLeft: '[',
      BracketRight: ']',
      Backslash: '\\',
      Semicolon: ';',
      Quote: "'",
      Comma: ',',
      Period: '.',
      Slash: '/',
      Space: 'Space',
      Tab: 'Tab',
      Insert: 'Insert',
      Home: 'Home',
      End: 'End',
      PageUp: 'PageUp',
      PageDown: 'PageDown',
      ArrowUp: 'Up',
      ArrowDown: 'Down',
      ArrowLeft: 'Left',
      ArrowRight: 'Right',
      Pause: 'Pause',
      ScrollLock: 'Scrolllock',
      NumpadAdd: 'numadd',
      NumpadSubtract: 'numsub',
      NumpadMultiply: 'nummult',
      NumpadDivide: 'numdiv',
      NumpadDecimal: 'numdec'
    }
    key = map[code] || null
  }
  if (!key) return null
  // A bare letter/number would fire while typing in chat; require a modifier for those
  if (!mods.length && /^[A-Z0-9`\-=[\]\\;',./]$|^Space$|^Tab$/.test(key)) return null
  return [...mods, key].join('+')
}

const SLOT_LABELS: { key: 'player' | 'transferred' | `a${number}` | `e${number}`; label: string }[] = [
  { key: 'player', label: 'You' },
  { key: 'transferred', label: 'Transferred units' },
  ...[1, 2, 3, 4].map((n) => ({ key: `a${n}` as const, label: `Ally ${n}` })),
  ...[1, 2, 3, 4, 5].map((n) => ({ key: `e${n}` as const, label: `Enemy ${n}` }))
]

/** Player colours: the game's Label colors when found, otherwise set here */
function PlayerColorsPanel(): React.JSX.Element | null {
  const config = useStore((s) => s.config)
  const setConfig = useStore((s) => s.setConfig)
  const status = useStore((s) => s.status)
  const [looking, setLooking] = useState(false)
  const [code, setCode] = useState('')
  const [codeMsg, setCodeMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const toast = useStore((s) => s.toast)
  if (!config) return null
  const own = config.playerColors || DEFAULT_COLORS
  const shown = palette(config, status)
  const gc = status?.gameColors
  const usingGame = config.colorsFromGame !== false && !!gc?.found
  const get = (k: string): string => (k === 'player' ? shown.player : k === 'transferred' ? shown.transferred : k[0] === 'a' ? shown.allies[+k.slice(1) - 1] : shown.enemies[+k.slice(1) - 1])
  const set = async (k: string, v: string): Promise<void> => {
    const next = { ...own, allies: [...own.allies], enemies: [...own.enemies] }
    if (k === 'player') next.player = v
    else if (k === 'transferred') next.transferred = v
    else if (k[0] === 'a') next.allies[+k.slice(1) - 1] = v
    else next.enemies[+k.slice(1) - 1] = v
    setConfig(await window.BA.setConfig({ playerColors: next, colorsFromGame: false }))
  }
  return (
    <section className="panel">
      <h3>{t("Player colours")}</h3>
      <p className="small">{t("Names are coloured like the game's Label colors: you, then Ally 1–4 and Enemy 1–5 in the order of the game's player list. To match yours, export the code from the game (Settings, Label colors, export button) and paste it here.")}</p>
      <form
        className="code-row"
        onSubmit={async (e) => {
          e.preventDefault()
          const p = decodeColorCode(code)
          if (!p) {
            setCodeMsg({ ok: false, text: t("That isn't a Label colors code. Copy it with the game's export button and paste it again.") })
            return
          }
          setConfig(await window.BA.setConfig({ playerColors: p, colorsFromGame: false }))
          setCodeMsg({ ok: true, text: t('Colours applied.') })
          setCode('')
        }}
      >
        <input value={code} onChange={(e) => setCode(e.target.value)} placeholder={t("Paste the game's colour code")} spellCheck={false} autoComplete="off" />
        <Button kind="primary" type="submit" disabled={!code.trim()}>{t("Apply code")}</Button>
        <Button
          kind="quiet"
          title={t("Copy these colours as a code the game can import")}
          onClick={async () => {
            await navigator.clipboard.writeText(encodeColorCode(shown))
            toast('info', t('Colour code copied'))
          }}
        >{t("Copy as code")}</Button>
      </form>
      {codeMsg && <p className={codeMsg.ok ? 'good small' : 'warn-text'}>{codeMsg.text}</p>}
      <div className="swatches">
        {SLOT_LABELS.map((s) => (
          <label key={s.key} className="swatch">
            <ColorInput value={get(s.key)} disabled={usingGame} onCommit={(v) => void set(s.key, v)} />
            <span>{t(s.label)}</span>
          </label>
        ))}
      </div>
      <div className="btn-row">
        {gc?.found && (
          <Check checked={config.colorsFromGame !== false} onChange={async (v) => setConfig(await window.BA.setConfig({ colorsFromGame: v }))}>{t("Use the colours from the game")}</Check>
        )}
        <Button
          disabled={looking}
          onClick={async () => {
            setLooking(true)
            await window.BA.detectColors()
            setLooking(false)
          }}
        >
          {looking ? t('Looking…') : t("Look for the game's colours again")}
        </Button>
        <Button kind="quiet" onClick={async () => setConfig(await window.BA.setConfig({ playerColors: DEFAULT_COLORS }))}>{t("Reset to defaults")}</Button>
      </div>
    </section>
  )
}
