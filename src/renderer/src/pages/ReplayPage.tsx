// Replays the game downloaded: pick one, read its summary, scrub through it with a time slider.
// Version 1: plain tables to check the numbers; the observer-style overlay comes later.
import { useEffect, useMemo, useState } from 'react'
import type { ReplayFile, ReplayView } from '@shared/replay/model'
import { KILL_STEP, PHASE_SEC, phaseOf, replayAt, scoreAt, surrenderedTeam } from '@shared/replay/model'
import { ZONE_STEP } from '@shared/replay/stream'
import { useStore } from '../store'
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
  useEffect(() => void window.BA.getReplayBar().then(setOnGame), [])
  useEffect(() => {
    void window.BA.replay(fid).then((x) => {
      if ('error' in x) setError(x.error)
      else {
        setR(x)
        setTime(x.length)
      }
    })
  }, [fid])
  const at = useMemo(() => (r ? replayAt(r, time) : null), [r, time])
  const sc = useMemo(() => (r ? scoreAt(r, time) : null), [r, time])
  // Deploy and loss marks along the slider, one per 30 seconds
  const strip = useMemo(() => {
    if (!r) return null
    const n = Math.ceil(r.length / 30)
    const dep = [new Array(n).fill(0), new Array(n).fill(0)]
    const lost = [new Array(n).fill(0), new Array(n).fill(0)]
    const team = new Map<string, 0 | 1>(r.players.map((p) => [p.id, p.team]))
    for (const u of r.units) {
      const tm = team.get(u.owner)
      if (tm == null) continue
      dep[tm][Math.min(n - 1, Math.floor(u.spawn / 30))]++
      if (u.death != null) lost[tm][Math.min(n - 1, Math.floor(u.death / 30))]++
    }
    return { n, dep, lost, max: Math.max(1, ...dep.flat(), ...lost.flat()) }
  }, [r])

  if (error)
    return (
      <div className="page">
        <Button kind="quiet" onClick={goBack} keys="Esc">{t('Back')}</Button>
        <p className="warn-text">{error}</p>
      </div>
    )
  if (!r || !at || !strip || !sc) return <div className="page"><p className="dim">{t('Reading the replay…')}</p></div>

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
    <div className="page">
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
          <input type="range" min={0} max={r.length} step={1} value={time} onChange={(e) => setTime(Number(e.target.value))} aria-label={t('Replay time')} />
          <span className="dim">{clock(r.length)}</span>
        </div>
        <div className="rp-strip" title={t('Deployed (up) and lost (down) every 30 seconds')}>
          {Array.from({ length: strip.n }, (_, i) => (
            <div key={i} className={'rp-col' + (i * 30 <= time ? ' past' : '')}>
              <i className="a" style={{ height: (strip.dep[0][i] / strip.max) * 22 + 'px' }} />
              <i className="b" style={{ height: (strip.dep[1][i] / strip.max) * 22 + 'px' }} />
              <i className="la" style={{ height: (strip.lost[0][i] / strip.max) * 22 + 'px' }} />
              <i className="lb" style={{ height: (strip.lost[1][i] / strip.max) * 22 + 'px' }} />
            </div>
          ))}
        </div>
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
            <colgroup>
              <col style={{ width: 112 }} />
              <col />
              <col style={{ width: 104 }} />
              <col style={{ width: 64 }} />
              <col style={{ width: 96 }} />
              <col style={{ width: 76 }} />
              <col style={{ width: 56 }} />
              <col style={{ width: 56 }} />
              {[0, 1, 2].map((k) => <col key={k} style={{ width: 96 }} />)}
            </colgroup>
            <thead>
              <tr>
                <th>{t('Deck')}</th>
                <th>{t('Player')}</th>
                <th className="num" title={t('ELO after this game, and the change')}>{t('ELO')}</th>
                <th className="num" title={t('Units on the map at this moment')}>{t('Alive')}</th>
                <th className="num" title={t('Cost of their units on the map, loadouts included')}>{t('Value on map')}</th>
                <th className="num">{t('Deployed')}</th>
                <th className="num">{t('Lost')}</th>
                <th className="num">{t('Kills')}</th>
                {[0, 1, 2].map((k) => (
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
                    <td className="num">{a.deployed}</td>
                    <td className="num">{a.lost}</td>
                    <td className="num">{a.kills}</td>
                    {phases[i].map((x, k) => (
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
