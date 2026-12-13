// Replays the game downloaded: the list in the game's Replays folder, and each one's summary.
// Local files only (the game saved them when you downloaded the replay); nothing is fetched.
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { gameMapName } from '@shared/maps'
import { buildReplay, type ReplayFile, type ReplayView } from '@shared/replay/model'
import { readScoreboard } from '@shared/replay/stream'
import { zipRead } from '../zip'

export function replaysDir(): string {
  return join(homedir(), 'AppData', 'LocalLow', 'SteelBalalaikaStudio', 'BrokenArrow', 'Downloads', 'Replays')
}

const FILE = /^(?:[a-z]+_)?fight_(\d+)\.replay\.zip$/i

export function listReplays(): ReplayFile[] {
  const dir = replaysDir()
  if (!existsSync(dir)) return []
  const out: ReplayFile[] = []
  for (const name of readdirSync(dir)) {
    const m = FILE.exec(name)
    if (!m) continue
    try {
      const st = statSync(join(dir, name))
      out.push({ fid: m[1], file: name, size: st.size, savedAt: st.mtimeMs })
    } catch {
      /* removed meanwhile */
    }
  }
  return out.sort((a, b) => b.savedAt - a.savedAt)
}

const cache = new Map<string, { at: number; view: ReplayView }>()

export function readReplay(fid: string): ReplayView {
  const f = listReplays().find((x) => x.fid === String(fid))
  if (!f) throw new Error('That replay is not in the Replays folder. Download it in the game first (Match History).')
  const hit = cache.get(f.file)
  if (hit && hit.at === f.savedAt) return hit.view
  const parts = zipRead(readFileSync(join(replaysDir(), f.file)), ['metadata.json', 'players.json', 'replay_model.json', 'stream/session.bin'])
  const json = (n: string): unknown => {
    const b = parts.get(n)
    if (!b) throw new Error(`The replay has no ${n}: the game may have changed its replay format`)
    return JSON.parse(b.toString('utf8').replace(/^﻿/, ''))
  }
  const view = buildReplay(json('metadata.json'), parts.has('players.json') ? json('players.json') : null, json('replay_model.json'), gameMapName)
  // The scoreboard (zone bars, phase scores) from the recording; the rest of the replay still works without it
  const stream = parts.get('stream/session.bin')
  if (stream) {
    try {
      view.scoreboard = readScoreboard(stream)
    } catch {
      view.scoreboard = null
    }
  }
  cache.clear()
  cache.set(f.file, { at: f.savedAt, view })
  return view
}
