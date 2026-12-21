// Pieces of one finished game, shared by the game page and the live page after a match
import { useEffect, useState } from 'react'
import type { GamePlayer, GameView } from '@shared/ipc'
import { t } from '../lib/i18n'
import spec3 from '../assets/game/spec-3.png'
import spec4 from '../assets/game/spec-4.png'
import spec5 from '../assets/game/spec-5.png'
import spec6 from '../assets/game/spec-6.png'
import spec13 from '../assets/game/spec-13.png'
import spec16 from '../assets/game/spec-16.png'
import spec7 from '../assets/game/spec-7.png'
import spec8 from '../assets/game/spec-8.png'
import spec9 from '../assets/game/spec-9.png'
import spec10 from '../assets/game/spec-10.png'
import spec12 from '../assets/game/spec-12.png'
import spec15 from '../assets/game/spec-15.png'

// The game's specialization badges. US: USMC, Armored, Airborne, Stryker, SOF, Baltic. RU: VDV, Guard Tank, Motorized, Coastal, Defense Forces, Mechanized
const ICONS: Record<number, string> = { 3: spec3, 4: spec4, 5: spec5, 6: spec6, 13: spec13, 16: spec16, 7: spec7, 8: spec8, 9: spec9, 10: spec10, 12: spec12, 15: spec15 }
const specIcon = (id: number): string | null => ICONS[id] ?? null
/** A real spec with its own icon (not the editor's) */
export const hasSpecIcon = (id: number): boolean => !!ICONS[id]

/** A deck's specializations as the game's own badges; the names are in the tooltip */
export function SpecIcons({ ids, names }: { ids: number[]; names: string[] }): React.JSX.Element | null {
  if (!ids.length) return null
  return (
    <span className="spec-icons" title={names.join(' + ')}>
      {ids.map((id, i) => {
        const src = specIcon(id)
        return src ? (
          <img key={id} src={src} alt={names[i] || ''} draggable={false} />
        ) : (
          <span key={id} className="spec-word">{names[i]}</span>
        )
      })}
    </span>
  )
}

/** A deck's specializations as badges; text when it's core units only */
export function DeckSpecs({ specs, fallback }: { specs: { id: number; name: string }[]; fallback: string }): React.JSX.Element {
  if (!specs.length) return <span className="spec-word">{fallback}</span>
  return <SpecIcons ids={specs.map((x) => x.id)} names={specs.map((x) => x.name)} />
}

/** The game's replay ID (the game calls it FightID) with a copy button, to paste into the game's Match History search */
export function FightId({ id, compact }: { id: string | number; compact?: boolean }): React.JSX.Element {
  const [done, setDone] = useState(false)
  const copy = (e: React.MouseEvent): void => {
    e.stopPropagation()
    void navigator.clipboard.writeText(String(id)).then(() => {
      setDone(true)
      setTimeout(() => setDone(false), 1500)
    })
  }
  return (
    <button
      type="button"
      className={'fight-id' + (compact ? ' compact' : '') + (done ? ' done' : '')}
      onClick={copy}
      onKeyDown={(e) => e.stopPropagation()}
      title={t("Copy the replay ID. In the game, open Match History and search it to watch the replay.")}
    >
      {!compact && <span className="dim">{t('Replay ID')}</span>} {String(id)} <b>{done ? t('Copied') : t('Copy')}</b>
    </button>
  )
}

export type Award = 'MVP' | 'SVP'

/** MVP: best game score on the winning team. SVP: best on the losing team. Unrated: the two teams' best, higher one is MVP */
export function awards(game: GameView): Map<string, Award> {
  const best = (team: GamePlayer[]): GamePlayer | null =>
    team.filter((p) => p.place != null).sort((a, b) => (a.place as number) - (b.place as number))[0] ?? null
  const a = best(game.teams[0])
  const b = best(game.teams[1])
  const out = new Map<string, Award>()
  let mvp: GamePlayer | null
  let svp: GamePlayer | null
  if (game.winner != null) {
    mvp = game.winner === 0 ? a : b
    svp = game.winner === 0 ? b : a
  } else {
    ;[mvp, svp] = !a || (b && (b.place as number) < (a.place as number)) ? [b, a] : [a, b]
  }
  if (mvp) out.set(mvp.id, 'MVP')
  if (svp) out.set(svp.id, 'SVP')
  return out
}

/** Place 1-10 in a square tag; MVP and SVP get their own tag instead */
export function PlaceTag({ place, award }: { place: number | null; award?: Award | null }): React.JSX.Element {
  if (award) return <span className={'tag ' + award.toLowerCase()} title={t(award === 'MVP' ? 'Best on the winning team' : 'Best on the losing team')}>{award}</span>
  if (place == null) return <span className="dim">—</span>
  return <span className="tag place" title={t('Place in this game, both teams (1 = MVP)')}>{place}</span>
}

/** Game score 0-10 with a small bar */
export function Score({ v }: { v: number | null }): React.JSX.Element {
  if (v == null) return <span className="dim">—</span>
  const cls = v >= 7 ? 'good' : v <= 3 ? 'bad' : ''
  return (
    <span className={'game-score ' + cls}>
      <b>{v.toFixed(1)}</b>
      <span className="game-score-track">
        <i style={{ width: `${v * 10}%` }} />
      </span>
    </span>
  )
}

export interface PostGameRow {
  score: number | null
  place: number | null
  award: Award | null
  inactive: boolean
}

/**
 * After a live match: each player's game score. BATRACE needs a little while to have the game,
 * so ask again every minute, up to 10 times
 */
export function usePostGame(fid: string | null | undefined): Map<string, PostGameRow> | null {
  return usePostGameView(fid)?.rows ?? null
}

/** The same, with the whole game (for the Game page banner on the Live page) */
export function usePostGameView(fid: string | null | undefined): { rows: Map<string, PostGameRow>; game: GameView } | null {
  const [rows, setRows] = useState<{ rows: Map<string, PostGameRow>; game: GameView } | null>(null)
  useEffect(() => {
    setRows(null)
    if (!fid) return
    let live = true
    let tries = 0
    let timer: ReturnType<typeof setTimeout> | undefined
    const load = (): void => {
      tries++
      void window.BA.game(String(fid)).then((g) => {
        if (!live) return
        if ('error' in g) {
          if (tries < 10) timer = setTimeout(load, 60_000)
          return
        }
        const aw = awards(g)
        const m = new Map<string, PostGameRow>()
        for (const p of [...g.teams[0], ...g.teams[1]]) m.set(p.id, { score: p.score, place: p.place, award: aw.get(p.id) ?? null, inactive: p.inactive })
        setRows({ rows: m, game: g })
      })
    }
    load()
    return () => {
      live = false
      if (timer) clearTimeout(timer)
    }
  }, [fid])
  return rows
}

/** Which of these games you played in (one of your accounts); no requests, just what's saved */
export function useGamesWithMe(fids: string[]): Set<string> {
  const key = fids.join(',')
  const [hit, setHit] = useState<Set<string>>(new Set())
  useEffect(() => {
    if (!key) return
    let live = true
    void window.BA.gamesWithMe(key.split(',')).then((r) => live && setHit(new Set(r)))
    return () => {
      live = false
    }
  }, [key])
  return hit
}

/** Victory with a crown, Defeat with an arrow snapped in half */
export function ResultRibbon({ won }: { won: boolean }): React.JSX.Element {
  return (
    <span className={'result-ribbon ' + (won ? 'win' : 'loss')}>
      {won ? (
        <svg viewBox="0 0 24 24" aria-hidden="true">
          {/* Crown */}
          <path d="M3 8.5 7.5 12 12 5l4.5 7L21 8.5 19 18H5Z" fill="currentColor" strokeLinejoin="round" />
          <path d="M5 20h14" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
        </svg>
      ) : (
        <svg viewBox="0 0 24 24" aria-hidden="true">
          {/* Head half, tipped up and away from the break */}
          <g transform="rotate(-24 18 6)">
            <path d="M22 2 14.6 4l5.4 5.4Z" fill="currentColor" />
            <path d="M17.6 6.4 14 10" stroke="currentColor" strokeWidth="2.8" />
            <path d="m12.9 9 1.5 2.3.9-1.4" fill="currentColor" stroke="currentColor" strokeWidth="1" strokeLinejoin="round" />
          </g>
          {/* Tail half, dropped and turned the other way: a clear gap in the middle */}
          <g transform="rotate(28 6 18)">
            <path d="M9.6 14.4 3.6 20.4" stroke="currentColor" strokeWidth="2.8" />
            <path d="m10.8 15.4-2.4-1.6 1.6-.8" fill="currentColor" stroke="currentColor" strokeWidth="1" strokeLinejoin="round" />
            <path d="M6 18 2.2 17M6 18l1 3.8M4.2 19.8 1 19M4.2 19.8l.8 3.2" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
          </g>
          {/* Splinters */}
          <path d="M12.6 13.8l1.4.6M11.2 11.6l-.2-1.4" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
        </svg>
      )}
      {t(won ? 'Victory' : 'Broken Arrow')}
    </span>
  )
}
