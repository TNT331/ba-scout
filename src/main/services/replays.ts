// Replays the game downloaded: the list in the game's Replays folder, and each one's summary.
// Local files only (the game saved them when you downloaded the replay); nothing is fetched.
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { gameMapName } from '@shared/maps'
import { buildReplay, type ReplayFile, type ReplayView } from '@shared/replay/model'
import { readScoreboard } from '@shared/replay/stream'
import { readScene, type ReplayScene } from '@shared/replay/scene'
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

/** Player ids in each replay file (players.json only), kept per file */
const idsCache = new Map<string, { at: number; ids: Set<string> }>()

function replayIds(f: ReplayFile): Set<string> {
  const hit = idsCache.get(f.file)
  if (hit && hit.at === f.savedAt) return hit.ids
  let ids = new Set<string>()
  try {
    const b = zipRead(readFileSync(join(replaysDir(), f.file)), ['players.json']).get('players.json')
    const j = b ? (JSON.parse(b.toString('utf8').replace(/^﻿/, '')) as { players?: { id?: unknown }[] }) : null
    ids = new Set((j?.players || []).map((p) => String(p.id ?? '')).filter(Boolean))
  } catch {
    /* unreadable: not a match */
  }
  idsCache.set(f.file, { at: f.savedAt, ids })
  return ids
}

/**
 * Is the game showing one of the downloaded replays rather than a live match?
 * A live match can't have a replay file yet, so: its match id has a file in the Replays folder,
 * or (no id yet) the players match one of the newest replays. Answers that replay's id, or null.
 */
export function replayOfMatch(fid: string | null, playerIds: string[]): string | null {
  const files = listReplays()
  if (!files.length) return null
  if (fid && files.some((f) => f.fid === String(fid))) return String(fid)
  const want = playerIds.map(String).filter(Boolean)
  if (want.length < 4) return null
  for (const f of files.slice(0, 8)) {
    const ids = replayIds(f)
    const same = want.filter((id) => ids.has(id)).length
    if (same >= Math.max(4, Math.ceil(want.length * 0.8))) return f.fid
  }
  return null
}

const sceneCache = new Map<string, { at: number; scene: ReplayScene }>()

/** Unit movement, shots, missiles and zone owners for the replay map (read once per replay, kept for the last one) */
export function readReplayScene(fid: string): ReplayScene {
  const f = listReplays().find((x) => x.fid === String(fid))
  if (!f) throw new Error('That replay is not in the Replays folder.')
  const hit = sceneCache.get(f.file)
  if (hit && hit.at === f.savedAt) return hit.scene
  const view = readReplay(fid)
  const parts = zipRead(readFileSync(join(replaysDir(), f.file)), ['stream/session.bin'])
  const stream = parts.get('stream/session.bin')
  if (!stream) throw new Error('The replay has no recording to draw the map from.')
  const scene = readScene(new Uint8Array(stream.buffer, stream.byteOffset, stream.byteLength), view)
  sceneCache.clear()
  sceneCache.set(f.file, { at: f.savedAt, scene })
  return scene
}
