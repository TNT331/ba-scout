// Replays the game downloaded: pick one, read its summary, and scrub through it on its graphs.
// Version 1: plain tables to check the numbers; the observer-style overlay comes later.
import { useEffect, useMemo, useState } from 'react'
import type { ReplayFile, ReplayView } from '@shared/replay/model'
import { KILL_STEP, PHASE_SEC, phaseOf, replayAt, scoreAt, surrenderedTeam, replayStart } from '@shared/replay/model'
import { ZONE_STEP } from '@shared/replay/stream'
import { useStore } from '../store'
import { ReplayGraphs } from '../components/ReplayGraphs'
import { ReplayMap, ReplayPlayer, type MapView } from '../components/ReplayMap'
import { Button } from '../components/ui'
import { Flag } from '../components/PlayerBits'
import { FightId, ResultRibbon, SpecIcons } from '../components/GameBits'
import { ago, fmtElo } from '../lib/format'
import { t, tf } from '../lib/i18n'

const clock = (s: number): string => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`
const TEAM = ['Alpha', 'Bravo'] as const
const PHASES = ['Phase 1', 'Phase 2', 'Phase 3'] as const

export default function ReplayPage({ fid }: { fid?: string }): React.JSX.Element {
  const go = useStore((s) => s.go)
  const [files, setFiles] = useState<ReplayFile[] | null>(null)
  const load = (): void => void window.BA.replays().then(setFiles)
  useEffect(load, [])
  if (fid) return <ReplayView fid={fid} />
  return (
    <div className="page">
      <header className="page-head">
        <div className="title-row">
          <h1>{t('Replays')}</h1>
          <span className="tag">{t('Test')}</span>
        </div>
        <p className="sub">{t('Replays you downloaded in the game (Match History). Pick one to read it.')}</p>
      </header>
      <div className="row-gap">
        <Button kind="quiet" onClick={load}>{t('Refresh')}</Button>
        <Button kind="quiet" onClick={() => void window.BA.openReplaysFolder()}>{t('Open the Replays folder')}</Button>
      </div>
      {files && !files.length && <p className="dim">{t('No replays yet. In the game, open Match History and download one.')}</p>}
      {files && files.length > 0 && (
        <table className="tbl">
          <thead>
            <tr>
              <th>{t('Replay ID')}</th>
              <th>{t('Downloaded')}</th>
              <th className="num">{t('Size')}</th>
            </tr>
          </thead>
          <tbody>
            {files.map((f) => (
              <tr key={f.file} className="clickable" tabIndex={0} onClick={() => go({ name: 'replays', fid: f.fid })} onKeyDown={(e) => e.key === 'Enter' && go({ name: 'replays', fid: f.fid })}>
                <td>{f.fid}</td>
                <td className="dim">{ago(f.savedAt)}</td>
                <td className="num dim">{(f.size / 1048576).toFixed(1)} MB</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  )
}

function ReplayView({ fid }: { fid: string }): React.JSX.Element {
  const goBack = useStore((s) => s.goBack)
  const [r, setR] = useState<ReplayView | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [time, setTime] = useState(0)
  const [onGame, setOnGame] = useState<string | null>(null)
  // Replay map: a small window (default), half the screen next to the stats, or full screen (stats in a side panel)
  const [view, setView] = useState<MapView>('small')
  /** The stats have the whole page (small map) or sit in a narrow panel next to the big map */
  const wide = view === 'small'
  const [panel, setPanel] = useState(true)
  // Playback, shared by the map and the scoreboard's controls
  const [playing, setPlaying] = useState(false)
  const [speed, setSpeed] = useState(4)
  useEffect(() => void window.BA.getReplayBar().then(setOnGame), [])
  useEffect(() => {
    void window.BA.replay(fid).then((x) => {
      if ('error' in x) setError(x.error)
      else {
        setR(x)
        setTime(replayStart(x))
      }
    })
  }, [fid])
  const at = useMemo(() => (r ? replayAt(r, time) : null), [r, time])
  const sc = useMemo(() => (r ? scoreAt(r, time) : null), [r, time])
  if (error)
    return (
      <div className="page">
        <Button kind="quiet" onClick={goBack} keys="Esc">{t('Back')}</Button>
        <p className="warn-text">{error}</p>
      </div>
    )
  if (!r || !at || !sc) return <div className="page"><p className="dim">{t('Reading the replay…')}</p></div>

  const ph = phaseOf(r, time)
  const gaveUp = surrenderedTeam(r)
  const sum = (tm: 0 | 1, k: 'alive' | 'aliveValue' | 'lost' | 'kills' | 'deployed'): number =>
    r.players.filter((p) => p.team === tm).reduce((s, p) => s + (at.get(p.id)?.[k] || 0), 0)
  const bar = (label: string, k: 'alive' | 'aliveValue' | 'lost' | 'kills'): React.JSX.Element => {
    const a = sum(0, k)
    const b = sum(1, k)
    const pa = a + b ? (a / (a + b)) * 100 : 50
    return (
      <div className="rp-bar">
        <div className="rp-bar-lbl"><b className="a">{a.toLocaleString()}</b><span>{t(label)}</span><b className="b">{b.toLocaleString()}</b></div>
        <div className="rp-bar-track"><i className="a" style={{ width: pa + '%' }} /><i className="b" style={{ width: 100 - pa + '%' }} /></div>
      </div>
    )
  }
  // What each player deployed per phase (count and value, cost with loadout)
  const phases = r.players.map((p) => {
    const per = [0, 1, 2].map(() => ({ n: 0, v: 0 }))
    for (const u of r.units) {
      if (u.owner !== p.id) continue
      const k = phaseOf(r, u.spawn) ?? 0
      per[k].n++
      per[k].v += u.cost
    }
    return per
  })
  const reached = [0, 1, 2].map((k) => r.length - r.deployment > k * PHASE_SEC)

  return (
    <div className={'page' + (view === 'small' ? ' rp-with-map' : view === 'half' ? ' rp-half' : panel ? ' rp-full' : ' rp-full rp-hidden')}>
      <ReplayMap fid={fid} r={r} time={time} onTime={setTime} view={view} onView={setView} panel={panel} onPanel={setPanel} playing={playing} setPlaying={setPlaying} speed={speed} setSpeed={setSpeed} />
      <header className="page-head">
        <div className="title-row">
          <Button kind="quiet" onClick={goBack} keys="Esc">{t('Back')}</Button>
          <Button
            kind={onGame === r.fid ? 'quiet' : 'primary'}
            title={t('Shows this scoreboard at the top of the screen while you watch this replay in the game. It follows the replay clock at the top left; keep it visible.')}
            onClick={() => void window.BA.setReplayBar(onGame === r.fid ? null : r.fid).then(setOnGame)}
          >
            {onGame === r.fid ? t('Hide from game') : t('Show on game')}
          </Button>
        </div>
      </header>
      {/* Same banner as the Game page: map, length, Replay ID; the teams; the winner */}
      <section className={'panel game-banner' + (r.winner == null ? '' : r.winner === 0 ? ' tone-alpha' : ' tone-bravo')}>
        <div>
          <h1>{r.map || t('Replay')}</h1>
          <p className="sub">
            {clock(r.length)}, {ago(r.startedAt)}
          </p>
          <FightId id={r.fid} />
        </div>
        <div className="game-vs">
          {[0, 1].map((tm) => (
            <span key={tm} className={'game-vs-side ' + (tm ? 'tone-bravo' : 'tone-alpha') + (r.winner === tm ? ' won' : '')}>
              <Flag nation={teamNationOf(r, tm as 0 | 1)} />
              <span className="game-vs-name">
                {TEAM[tm]}
                <small>{r.score[tm]}</small>
              </span>
            </span>
          ))}
        </div>
        <div className={'game-winner' + (r.winner == null ? ' none' : '')}>
          {r.winner == null ? t('Unrated') : tf('{team} wins', { team: TEAM[r.winner] })}
          {gaveUp != null && <small className="game-winner-note">{tf('{team} surrendered', { team: TEAM[gaveUp] })}</small>}
        </div>
      </section>

      <section className="panel">
        <div className="rp-time">
          <b>{clock(time)}</b>
          <span className="dim">{ph == null ? t('Deployment') : t(PHASES[ph])}</span>
          {gaveUp != null && time >= r.length - 1 && <span className="tag over">{tf('{team} surrendered', { team: TEAM[gaveUp] })}</span>}
          <span className="dim">/ {clock(r.length)}</span>
        </div>
        {/* With the small map, the playback controls live here */}
        {view === 'small' && <ReplayPlayer r={r} time={time} onTime={setTime} playing={playing} setPlaying={setPlaying} speed={speed} setSpeed={setSpeed} />}
        {/* Graphs over the whole game (drop-downs pick the number and teams / players); click or drag to set the time */}
        <ReplayGraphs r={r} time={time} onTime={setTime} />
        <div className="rp-scoreboard">
          {[0, 1].map((tm) => {
            const zone = sc.zones ? sc.zones[tm] : null
            const lead = tm === 0 ? sc.destroyed[0] - sc.destroyed[1] : sc.destroyed[1] - sc.destroyed[0]
            return (
              <div key={tm} className={'rp-sb-team ' + (tm ? 'b' : 'a')}>
                <div className="rp-sb-name">{TEAM[tm]}</div>
                <Track label={t('Zones')} value={zone} step={ZONE_STEP} worth={sc.worth} title={t('Zone bar from the recording: each 200 is one step')} />
                <Track label={t('Destruction')} value={Math.max(0, lead)} step={KILL_STEP} worth={sc.worth} title={tf('Destroyed this phase: {a} vs {b}. Each 1,000 more than the other team is one step.', { a: sc.destroyed[tm].toLocaleString(), b: sc.destroyed[1 - tm].toLocaleString() })} />
                <div className="rp-sb-pending" title={t('Points this team gets if the phase ended now')}>{sc.phase == null ? '' : '+' + sc.pending[tm]}</div>
              </div>
            )
          })}
          <div className="rp-sb-score">
            <b className="a">{sc.score[0]}</b>
            <span>:</span>
            <b className="b">{sc.score[1]}</b>
            <small>{sc.phase == null ? t('Deployment') : tf('{phase}, each step +{n}', { phase: t(PHASES[sc.phase]), n: sc.worth })}</small>
          </div>
        </div>
        <div className="rp-bars">
          {bar('Units alive', 'alive')}
          {bar('Value on map', 'aliveValue')}
          {bar('Units lost', 'lost')}
          {bar('Kills', 'kills')}
        </div>
      </section>

      {[0, 1].map((tm) => (
        // Same team block as the Game page: name, result, flag, team totals; then Deck, Player, ELO and this page's columns
        <section key={tm} className={'panel game-team ' + (tm ? 'tone-bravo' : 'tone-alpha')}>
          <div className="game-team-head">
            <span className="game-team-name">{TEAM[tm]}</span>
            {r.winner != null && <ResultRibbon won={r.winner === tm} />}
            <Flag nation={teamNationOf(r, tm as 0 | 1)} />
            <span className="game-team-stats">
              <span>{t('Alive')} <b>{sum(tm as 0 | 1, 'alive')}</b></span>
              <span>{t('Value on map')} <b>{sum(tm as 0 | 1, 'aliveValue').toLocaleString()}</b></span>
              <span>{t('Kills')} <b>{sum(tm as 0 | 1, 'kills')}</b></span>
            </span>
          </div>
          <table className="tbl game-tbl">
            {/* Next to the big map the panel is narrow: no Deployed and phase columns, so the names keep their room */}
            <colgroup>
              <col style={{ width: 112 }} />
              <col />
              <col style={{ width: wide ? 104 : 88 }} />
              <col style={{ width: wide ? 64 : 52 }} />
              <col style={{ width: wide ? 96 : 76 }} />
              {wide && <col style={{ width: 76 }} />}
              <col style={{ width: wide ? 56 : 48 }} />
              <col style={{ width: wide ? 56 : 48 }} />
              {wide && [0, 1, 2].map((k) => <col key={k} style={{ width: 96 }} />)}
            </colgroup>
            <thead>
              <tr>
                <th>{t('Deck')}</th>
                <th>{t('Player')}</th>
                <th className="num" title={t('ELO after this game, and the change')}>{t('ELO')}</th>
                <th className="num" title={t('Units on the map at this moment')}>{t('Alive')}</th>
                <th className="num" title={t('Cost of their units on the map, loadouts included')}>{t('Value on map')}</th>
                {wide && <th className="num">{t('Deployed')}</th>}
                <th className="num">{t('Lost')}</th>
                <th className="num">{t('Kills')}</th>
                {wide && [0, 1, 2].map((k) => (
                  <th key={k} className={'num' + (reached[k] ? '' : ' dim')} title={t('Deployed in this phase: units, value')}>{t(PHASES[k])}</th>
                ))}
              </tr>
            </thead>
            {r.players.map((p, i) => {
              if (p.team !== tm) return null
              const a = at.get(p.id)!
              const delta = p.eloAfter != null && p.eloBefore != null ? p.eloAfter - p.eloBefore : null
              return (
                <tbody key={p.id} className={p.deserter ? 'afk' : undefined}>
                  <tr>
                    <td>
                      <span className="game-deck">
                        <Flag nation={p.country} />
                        <SpecIcons ids={p.specIds} names={p.specs} />
                      </span>
                    </td>
                    <td>
                      <b>{p.name}</b>
                      {p.deserter && <span className="tag afk">{t('Left')}</span>}
                    </td>
                    <td className="num">
                      {fmtElo(p.eloAfter)}{' '}
                      {delta != null && <span className={'game-delta ' + (delta >= 0 ? 'up' : 'down')}>{(delta > 0 ? '+' : delta < 0 ? '−' : '') + Math.abs(delta)}</span>}
                    </td>
                    <td className="num">{a.alive}</td>
                    <td className="num">{a.aliveValue.toLocaleString()}</td>
                    {wide && <td className="num">{a.deployed}</td>}
                    <td className="num">{a.lost}</td>
                    <td className="num">{a.kills}</td>
                    {wide && phases[i].map((x, k) => (
                      <td key={k} className="num dim">{reached[k] ? `${x.n} · ${x.v.toLocaleString()}` : '—'}</td>
                    ))}
                  </tr>
                </tbody>
              )
            })}
          </table>
        </section>
      ))}
      <p className="dim small">
        {t('Test version. From the replay file the game downloaded. Phase 1 starts after the 1-minute deployment. Zone bars come from the recording; destruction bars count the value each team destroyed this phase (1,000 more than the other team = one step). Refunded units (planes back home, units sold) are not counted as alive.')}
      </p>
    </div>
  )
}

/** One scoring bar: three steps; filled up to the current value */
function Track({ label, value, step, worth, title }: { label: string; value: number | null; step: number; worth: number; title: string }): React.JSX.Element {
  const steps = value == null ? 0 : Math.min(3, Math.floor(value / step))
  return (
    <div className="rp-track" title={title}>
      <span className="rp-track-lbl">{label}</span>
      {[0, 1, 2].map((i) => {
        const fill = value == null ? 0 : Math.max(0, Math.min(1, (value - i * step) / step))
        return (
          <span key={i} className={'rp-step' + (i < steps ? ' done' : '')}>
            <i style={{ width: fill * 100 + '%' }} />
            <em>+{worth || 1}</em>
          </span>
        )
      })}
      {value == null && <span className="dim small">{t('not in this replay')}</span>}
    </div>
  )
}

/** The faction most of a team played */
function teamNationOf(r: ReplayView, tm: 0 | 1): 'US' | 'RU' | null {
  const ps = r.players.filter((p) => p.team === tm)
  const us = ps.filter((p) => p.country === 'US').length
  const ru = ps.filter((p) => p.country === 'RU').length
  return us === 0 && ru === 0 ? null : us >= ru ? 'US' : 'RU'
}
