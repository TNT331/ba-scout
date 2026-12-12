// The game's own label colours
import { execFile } from 'node:child_process'
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { GameColors, PlayerColors } from '@shared/ipc'
import { log } from '../logger'
import { decodeColorCode } from '@shared/colorCode'

const REG_KEYS = [
  'HKCU\\Software\\SteelBalalaikaStudio\\BrokenArrow',
  'HKCU\\Software\\Steel Balalaika\\Broken Arrow',
  'HKCU\\Software\\SteelBalalaika\\BrokenArrow',
  'HKCU\\Software\\Slitherine\\Broken Arrow'
]
const LOCAL_LOW = join(homedir(), 'AppData', 'LocalLow', 'SteelBalalaikaStudio', 'BrokenArrow')
const COLOR_WORD = /colou?r/i
const TEXT_FILE = /\.(json|txt|ini|cfg|xml|yaml|yml|settings|prefs)$/i

interface Found {
  where: string
  name: string
  value: string
}

function reg(key: string): Promise<string> {
  return new Promise((resolve) => {
    if (process.platform !== 'win32') return resolve('')
    execFile('reg', ['query', key, '/s'], { timeout: 5000, windowsHide: true, maxBuffer: 8 * 1024 * 1024 }, (err, out) => resolve(err ? '' : String(out)))
  })
}

/** Unity stores strings as REG_BINARY (UTF-8, zero-terminated); numbers as DWORD / QWORD */
function decodeReg(type: string, data: string): string {
  if (type === 'REG_BINARY') {
    try {
      return Buffer.from(data.replace(/\s+/g, ''), 'hex').toString('utf8').replace(/\0+$/, '')
    } catch {
      return data
    }
  }
  return data
}

async function fromRegistry(): Promise<Found[]> {
  const found: Found[] = []
  for (const key of REG_KEYS) {
    const out = await reg(key)
    if (!out) continue
    let section = key
    for (const line of out.split(/\r?\n/)) {
      if (/^HKEY_/.test(line)) section = line.trim()
      const m = line.match(/^\s{2,}(.+?)\s{2,}(REG_\w+)\s{2,}(.*)$/)
      if (!m) continue
      const [, name, type, data] = m
      const value = decodeReg(type, data)
      if (COLOR_WORD.test(name) || COLOR_WORD.test(value.slice(0, 200))) found.push({ where: section, name, value: value.slice(0, 4000) })
    }
  }
  return found
}

function fromFiles(): Found[] {
  const found: Found[] = []
  const walk = (dir: string, depth: number): void => {
    let names: string[] = []
    try {
      names = readdirSync(dir)
    } catch {
      return
    }
    for (const n of names) {
      if (/^decks$/i.test(n) || /^(logs?|cache|crash)/i.test(n)) continue
      const full = join(dir, n)
      let st
      try {
        st = statSync(full)
      } catch {
        continue
      }
      if (st.isDirectory()) {
        if (depth < 2) walk(full, depth + 1)
        continue
      }
      if (st.size > 2 * 1024 * 1024 || (!TEXT_FILE.test(n) && st.size > 256 * 1024)) continue
      let text = ''
      try {
        text = readFileSync(full, 'utf8')
      } catch {
        continue
      }
      if (!COLOR_WORD.test(text)) continue
      const lines = text.split(/\r?\n/).filter((l) => COLOR_WORD.test(l))
      for (const l of lines.slice(0, 40)) found.push({ where: full, name: '', value: l.trim().slice(0, 400) })
    }
  }
  if (existsSync(LOCAL_LOW)) walk(LOCAL_LOW, 0)
  return found
}

// turning what we found into colours

const hex2 = (v: number): string => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')

/** Every colour in a piece of text, in order: #RRGGBB(AA), RGBA(r,g,b,a) with 0–1 floats, {"r":..,"g":..,"b":..} */
export function colorsIn(text: string): string[] {
  const out: { at: number; c: string }[] = []
  for (const m of text.matchAll(/#([0-9a-f]{6})(?:[0-9a-f]{2})?\b/gi)) out.push({ at: m.index || 0, c: '#' + m[1].toLowerCase() })
  for (const m of text.matchAll(/RGBA?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)/gi)) {
    const [r, g, b] = [m[1], m[2], m[3]].map(Number)
    const k = r <= 1 && g <= 1 && b <= 1 ? 255 : 1
    out.push({ at: m.index || 0, c: '#' + hex2(r * k) + hex2(g * k) + hex2(b * k) })
  }
  for (const m of text.matchAll(/"r"\s*:\s*([\d.]+)\s*,\s*"g"\s*:\s*([\d.]+)\s*,\s*"b"\s*:\s*([\d.]+)/gi)) {
    const [r, g, b] = [m[1], m[2], m[3]].map(Number)
    const k = r <= 1 && g <= 1 && b <= 1 ? 255 : 1
    out.push({ at: m.index || 0, c: '#' + hex2(r * k) + hex2(g * k) + hex2(b * k) })
  }
  return out.sort((a, b) => a.at - b.at).map((x) => x.c)
}

/** The game's own format (registry value labels_colors_settings_h…) */
export function fromLabelJson(value: string): PlayerColors | null {
  const hex = (v: unknown): string | null => {
    const m = typeof v === 'string' ? v.trim().match(/^#?([0-9a-f]{6})(?:[0-9a-f]{2})?$/i) : null
    return m ? '#' + m[1].toLowerCase() : null
  }
  let j: Record<string, unknown> | null = null
  try {
    const start = value.indexOf('{')
    j = start >= 0 ? (JSON.parse(value.slice(start, value.lastIndexOf('}') + 1)) as Record<string, unknown>) : null
  } catch {
    j = null
  }
  if (!j) return null
  const player = hex(j.PlayerColor)
  const transferred = hex(j.TransferredUnitsColor)
  const allies = Array.isArray(j.AllyColors) ? j.AllyColors.map(hex) : []
  const enemies = Array.isArray(j.EnemyColors) ? j.EnemyColors.map(hex) : []
  if (!player || allies.length < 4 || enemies.length < 5 || [...allies.slice(0, 4), ...enemies.slice(0, 5)].some((c) => !c)) return null
  return { player, transferred: transferred || player, allies: allies.slice(0, 4) as string[], enemies: enemies.slice(0, 5) as string[] }
}

/** Named keys (Ally2Color, EnemyColor_3, PlayerMainColor…) or one list of 11 in the game's order */
export function toPalette(found: Found[]): PlayerColors | null {
  const p: PlayerColors = { player: '', transferred: '', allies: ['', '', '', ''], enemies: ['', '', '', '', ''] }
  let hits = 0
  // The game's own label colour settings (JSON with bare hex values)
  for (const f of found) {
    const j = fromLabelJson(f.value)
    if (j) return j
  }
  // The game's own export format (base64 of 11 RGB colours) may be what's stored
  for (const f of found) {
    for (const m of f.value.matchAll(/[A-Za-z0-9+/]{44}/g)) {
      const fromCode = decodeColorCode(m[0])
      if (fromCode) return fromCode
    }
  }
  for (const f of found) {
    const c = colorsIn(f.value)
    if (!c.length) continue
    const label = (f.name + ' ' + f.value.slice(0, 80)).toLowerCase()
    if (c.length >= 11) {
      // A single list in the order the settings screen shows them
      p.player = c[0]
      p.transferred = c[1]
      p.allies = c.slice(2, 6)
      p.enemies = c.slice(6, 11)
      return p
    }
    const ally = label.match(/all(?:y|ied)[^\d]{0,12}(\d)/)
    const enemy = label.match(/enem(?:y|ies)[^\d]{0,12}(\d)/)
    if (ally && +ally[1] >= 1 && +ally[1] <= 4) {
      p.allies[+ally[1] - 1] = c[0]
      hits++
    } else if (enemy && +enemy[1] >= 1 && +enemy[1] <= 5) {
      p.enemies[+enemy[1] - 1] = c[0]
      hits++
    } else if (/transfer/.test(label)) {
      p.transferred = c[0]
      hits++
    } else if (/player|main|own|self/.test(label)) {
      p.player = c[0]
      hits++
    }
  }
  return hits >= 3 ? p : null
}

export async function detectGameColors(): Promise<GameColors> {
  const found = [...(await fromRegistry()), ...fromFiles()]
  const candidates = found.slice(0, 60).map((f) => `${f.where}${f.name ? ' :: ' + f.name : ''} = ${f.value.slice(0, 160)}`)
  const colors = toPalette(found)
  const source = colors ? (found.find((f) => fromLabelJson(f.value)) || found.find((f) => colorsIn(f.value).length))?.where || null : null
  log(colors ? 'INFO' : 'WARN', 'data', colors ? `game label colours found in ${source}` : `game label colours not found (${found.length} places mention colour)`, {
    localLow: existsSync(LOCAL_LOW),
    candidates: candidates.slice(0, 20)
  })
  return { found: !!colors, source, colors, candidates }
}
