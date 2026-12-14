// Diagnostics report
import { APP_VERSION } from './appVersion'
import { app } from 'electron'
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { readCareer, VICTORY_LEVELS } from '@shared/stats/basic'
import type { MatchEntry } from '@shared/types/batrace'
import { log, logDir, maskInstallId, shortInstallId } from './logger'
import type { Services } from './index'
import { zipCreate } from './zip'

export function saveDiagnostics(s: Services): { file: string } | { error: string } {
  try {
    const files: { name: string; data: string | Buffer }[] = []
    const dir = logDir()
    if (dir && existsSync(dir)) {
      for (const f of readdirSync(dir).filter((f) => f.endsWith('.log'))) files.push({ name: 'logs/' + f, data: readFileSync(join(dir, f)) })
    }

    const q = s.query.current()
    const victory: Record<string, { wins: number; losses: number; unrated: number }> = {}
    const careerKeys = new Set<string>()
    for (const c of q.cards) {
      const folder = `raw/${safe(c.name || c.id)}_${c.id}/`
      const take = (name: string, key: string): unknown => {
        const v = s.db.cacheStale<unknown>(key)
        if (v !== null) files.push({ name: folder + name, data: JSON.stringify(v, null, 2) })
        return v
      }
      const info = take('player-info.json', 'info:' + c.id)
      if (info) for (const k of readCareer(info).keys) careerKeys.add(k)
      const hist = take('history.json', `pmh:${c.id}:100:0`) as { matches?: MatchEntry[] } | null
      take('analysis.json', 'analysis:' + c.id)
      if (c.name) take('search.json', `search:${c.name}:20`)
      for (const m of hist?.matches || []) {
        const p = Object.values(m.data?.Data || {}).find((x) => String(x.Id) === c.id)
        const vl = m.data?.VictoryLevel
        if (vl == null || !p) continue
        const rated = typeof p.NewRating === 'number' && typeof p.OldRating === 'number' && p.NewRating !== p.OldRating
        const b = (victory[String(vl)] ||= { wins: 0, losses: 0, unrated: 0 })
        if (!rated) b.unrated++
        else if ((p.NewRating as number) > (p.OldRating as number)) b.wins++
        else b.losses++
      }
      // One full game per player (the newest we have), to check unit and nation data
      const fid = String(hist?.matches?.[0]?.matchId ?? '')
      if (fid) {
        const row = s.db.get<{ raw: string }>('SELECT raw FROM sample_match WHERE fid = ? UNION SELECT raw FROM match WHERE fid = ? AND raw IS NOT NULL LIMIT 1', [fid, fid])
        if (row?.raw) files.push({ name: folder + `full-game-${fid}.json`, data: row.raw })
      }
    }
    files.push({ name: 'cards.json', data: JSON.stringify(q, null, 2) })

    const logDirGame = String(s.config.get('logDir') || '')
    const gl = newestGameLog(logDirGame)
    if (gl) {
      const lines = readFileSync(gl, 'utf8').split('\n')
      files.push({ name: 'gamelog-tail.txt', data: lines.slice(-3000).join('\n') })
    }

    files.push({
      name: 'summary.json',
      data: JSON.stringify(
        {
          app: APP_VERSION,
          electron: process.versions.electron,
          savedAt: new Date().toISOString(),
          status: s.status(),
          // The install id is this PC's id on the cheater server: first 8 characters only
          settings: { ...s.config.all(), installId: shortInstallId(String(s.config.get('installId') || '')) },
          lastMatch: { fid: q.fid, map: q.map, players: q.cards.length },
          playerInfoKeysSeen: [...careerKeys].sort(),
          victoryLevelsSeen: victory,
          victoryLevelTable: VICTORY_LEVELS
        },
        null,
        2
      )
    })

    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 16)
    const file = join(app.getPath('desktop'), `BA-Scout-diagnostics-${stamp}.zip`)
    // Older log lines (or anything else) with the full install id: first 8 characters only
    for (const f of files) {
      const text = typeof f.data === 'string' ? f.data : f.data.toString('utf8')
      const masked = maskInstallId(text)
      if (masked !== text) f.data = masked
    }
    writeFileSync(file, zipCreate(files))
    log('INFO', 'app', 'diagnostics saved', { file, entries: files.length })
    return { file }
  } catch (e) {
    log('ERROR', 'app', 'diagnostics failed', String((e as Error)?.stack || e))
    return { error: String((e as Error)?.message || e) }
  }
}

function newestGameLog(dir: string): string | null {
  try {
    if (!dir || !existsSync(dir)) return null
    const f = readdirSync(dir)
      .filter((x) => /\.(log|txt)$/i.test(x))
      .map((x) => ({ x, t: statSync(join(dir, x)).mtimeMs }))
      .sort((a, b) => b.t - a.t)[0]
    return f ? join(dir, f.x) : null
  } catch {
    return null
  }
}

const safe = (s: string): string => s.replace(/[^\w.-]+/g, '_').slice(0, 40)
