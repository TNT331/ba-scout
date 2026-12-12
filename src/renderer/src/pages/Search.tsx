// Find a player by name (or paste a BATRACE / Steam id)
import { useEffect, useRef } from 'react'
import { useStore } from '../store'
import { Button, Keys, Spinner } from '../components/ui'
import { MetTag, SkillBadge } from '../components/PlayerBits'
import { GlobalTag, MarkTag } from '../components/Marks'
import { derive, fmtElo } from '../lib/format'
import { t, tf } from '../lib/i18n'

export default function Search(): React.JSX.Element {
  const search = useStore((s) => s.search)
  const setSearch = useStore((s) => s.setSearch)
  const go = useStore((s) => s.go)
  const marks = useStore((s) => s.marks)
  const global = useStore((s) => s.global)
  const input = useRef<HTMLInputElement>(null)

  useEffect(() => input.current?.focus(), [])

  const run = async (): Promise<void> => {
    const q = search.q.trim()
    if (!q) return
    // A bare numeric id opens the player directly
    if (/^\d{6,}$/.test(q)) {
      go({ name: 'player', id: q })
      return
    }
    setSearch({ busy: true, error: null })
    try {
      const results = await window.BA.searchPlayers(q)
      setSearch({ results, busy: false, error: results.length ? null : tf('No players named "{q}".', { q }) })
    } catch (e) {
      setSearch({ busy: false, error: t('Search failed: ') + String((e as Error)?.message || e) })
    }
  }

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <h1>{t("Find a player")}</h1>
          <p className="sub">{t("Search by in-game name, or paste a player id.")}</p>
        </div>
      </header>
      <form
        className="searchbar"
        onSubmit={(e) => {
          e.preventDefault()
          void run()
        }}
      >
        <input
          id="search-input"
          ref={input}
          value={search.q}
          onChange={(e) => setSearch({ q: e.target.value })}
          placeholder={t("Player name")}
          spellCheck={false}
          autoComplete="off"
        />
        <Button kind="primary" type="submit" keys="Enter" disabled={search.busy}>{t("Search")}</Button>
      </form>
      <p className="hint-line">
        <Keys combo="Ctrl+F" small />{' '}{t("jumps here from anywhere in the app.")}</p>

      {search.busy && (
        <p className="dim">
          <Spinner />{' '}{t("Searching…")}</p>
      )}
      {search.error && <p className="warn-text">{search.error}</p>}

      {search.results.length > 0 && (
        <div className="results">
          {search.results.map((c) => {
            const d = derive(c)
            return (
              <button key={c.id} type="button" className="result" onClick={() => go({ name: 'player', id: c.id, label: c.name })}>
                <SkillBadge value={d.skill} tier={d.tier} />
                <span className="pname">
                  <span className="n">{c.name}</span>
                  <GlobalTag g={global[c.id]} name={c.name} />
                  <MarkTag mark={marks[c.id]} name={c.name} />
                  <MetTag met={c.met} />
                </span>
                <span className="dim">{d.level != null ? `${t('Level')} ${d.level}` : ''}</span>
                <span className={'num big' + (!c.basic && c.staleElo != null ? ' stale' : '')} title={!c.basic && c.staleElo != null ? t('Old profile value; open the player for the current one') : undefined}>
                  {fmtElo(d.elo)}
                </span>
                <span className="dim mono">{c.id}</span>
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}
