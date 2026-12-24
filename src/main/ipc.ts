// IPC handlers: everything the UI can ask the main process for
import { buildGame } from '@shared/stats/game'
import { readGame } from '@shared/stats/basic'
import { app, dialog, ipcMain, screen, shell } from 'electron'
import { readFileSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import type { IpcMap, Settings, FavPlayer } from '@shared/ipc'
import { detectLogDir, resolveGameDir } from './services/config'
import type { Services } from './index'
import { saveDiagnostics } from './diagnostics'
import { log, logDir } from './logger'
import { openAdminWindow } from './adminWindow'
import { mapName } from './services/players'
import { storedRaw } from './services/sampleStore'
import { listReplays, readReplay, readReplayScene, replaysDir } from './services/replays'

export function registerIpc(s: Services): void {
  const on = <K extends keyof IpcMap>(ch: K, fn: (arg: IpcMap[K][0]) => IpcMap[K][1] | Promise<IpcMap[K][1]>): void => {
    ipcMain.handle(ch, (_e, arg) => fn(arg))
  }

  /** Apply side effects of a settings change */
  const afterConfig = (before: Settings, after: Settings): void => {
    if (before.logDir !== after.logDir || before.pollMs !== after.pollMs) s.restartWatcher()
    if (JSON.stringify(before.hotkeys) !== JSON.stringify(after.hotkeys)) s.hotkeys.apply()
    if (before.launchWithGame !== after.launchWithGame) s.autoLaunch.apply(after.launchWithGame)
    if (before.language !== after.language) s.autoLaunch.refresh()
    // Second channel turned back on: fresh start, check it works
    if (before.secondChannel === false && after.secondChannel !== false) {
      s.client.resetSecond()
      void s.client.checkSecond().then(() => s.send('app:status', null))
    }
    if (before.secondChannel !== after.secondChannel) s.send('app:status', null)
    // Global list server changed (dev): check the new one now
    if (before.globalServer !== after.globalServer || before.devMode !== after.devMode) void s.global.refresh()
    if (before.updateCheck !== after.updateCheck) s.updater.autoChanged()
    if (before.matchSyncEnabled !== after.matchSyncEnabled) {
      if (after.matchSyncEnabled) s.sync.start()
      else s.sync.stop()
    }
    s.overlay.refresh()
    s.send('config:changed', after)
    s.send('app:status', null)
  }
  const setConfig = (patch: Partial<Settings>): Settings => {
    const before = s.config.all()
    const after = s.config.set(patch)
    afterConfig(before, after)
    return after
  }

  on('config:get', () => s.config.all())
  on('config:set', (patch) => {
    // updateSkip is main's own (set after an undone update, cleared by "Try again")
    const { updateSkip: _skip, ...rest } = (patch || {}) as Partial<Settings>
    return setConfig(rest)
  })
  on('config:selectDir', async () => {
    const r = await dialog.showOpenDialog({ title: 'Select the Broken Arrow game folder', properties: ['openDirectory'] })
    if (r.canceled || !r.filePaths[0]) return null
    const found = resolveGameDir(r.filePaths[0])
    if (!found) return { error: 'That folder doesn\'t look like the game folder (no BrokenArrow.exe or GameLogs inside).' }
    return setConfig(found)
  })
  on('config:detectDir', () => {
    const logDir = detectLogDir()
    if (!logDir) return { error: 'Couldn\'t find Broken Arrow in the usual Steam folders. Pick the folder manually.' }
    const found = resolveGameDir(logDir)
    return setConfig(found || { logDir })
  })
  on('config:openLogDir', () => {
    const dir = String(s.config.get('logDir') || '')
    if (dir) void shell.openPath(dir)
  })
  on('config:displays', () => {
    const primary = screen.getPrimaryDisplay().id
    return screen.getAllDisplays().map((d, i) => ({
      id: String(d.id),
      label: `Display ${i + 1} — ${d.size.width}×${d.size.height}${d.id === primary ? ' (primary)' : ''}`,
      primary: d.id === primary
    }))
  })

  on('app:status', () => s.status())
  // Updater (state is also pushed as update:state)
  on('update:check', () => s.updater.check(true))
  on('update:download', (o) => s.updater.download({ force: !!(o && o.force) }))
  on('update:cancel', () => s.updater.cancel())
  on('update:restart', () => s.updater.restart())
  on('update:dismiss', () => s.updater.dismiss())
  on('update:openReleases', () => s.updater.openReleases())
  on('global:linked', (pid) => s.global.linkedOf(String(pid)))
  // Favourites: cards up to 30 days old are shown; Refresh reloads the stale ones
  const FAV_SHOW_MS = 30 * 24 * 3600e3
  const FAV_FRESH_MS = 30 * 60e3
  const favList = (): FavPlayer[] =>
    s.favs.all().map((f) => {
      const card = s.players.cached(f.id, FAV_SHOW_MS)
      return { ...f, name: card?.name || f.name, card, checkedAt: card ? s.players.cachedAt(f.id) : null }
    })
  let favRefreshing = false
  on('admin:open', ({ external }) => {
    const base = s.global.state().server
    if (!base) return { error: 'No cheater-list server is set.' }
    if (external) void shell.openExternal(base + '/admin')
    else openAdminWindow(base)
    return null
  })
  on('favs:list', () => favList())
  on('favs:toggle', ({ id, name }) => {
    s.favs.toggle(String(id), String(name || ''))
    const l = favList()
    s.send('favs:changed', l)
    return l
  })
  on('favs:refresh', async (o) => {
    if (favRefreshing) return
    favRefreshing = true
    try {
      // Live scouting (match or lobby) always first: wait here until it's idle
      const gate = async (): Promise<void> => {
        while (s.scoutBusy()) await new Promise((r) => setTimeout(r, 1000))
      }
      for (const f of s.favs.all()) {
        await gate()
        const at = s.players.cachedAt(f.id)
        if (!o?.force && at && Date.now() - at < FAV_FRESH_MS) continue
        try {
          const c = await s.players.fullCard(f.id, { name: f.name, refresh: !!o?.force, gate })
          if (c?.name) s.favs.rename(f.id, c.name)
        } catch (e) {
          log('WARN', 'favs', `couldn't load ${f.id}: ` + String((e as Error)?.message || e))
        }
        s.send('favs:changed', favList())
      }
    } finally {
      favRefreshing = false
    }
  })
  on('accounts:get', () => s.accountsState())
  on('decks:get', () => s.decks.state())
  on('decks:transfer', (o) => s.decks.transfer(String(o.from), String(o.file), String(o.to)))
  on('decks:remove', (o) => s.decks.remove(String(o.acc), String(o.file)))
  on('accounts:save', (o) => {
    s.accounts.setRoles({ main: o.main ? String(o.main) : null, notMine: (o.notMine || []).map(String), public: !!o.public })
    s.accountsChanged()
    return s.accountsState()
  })
  on('accounts:later', () => {
    s.accounts.dismiss()
    return s.accountsState()
  })
  on('accounts:setActive', ({ id }) => {
    s.accounts.setActive(id ? String(id) : null)
    s.accountsChanged()
    return s.accountsState()
  })
  on('game:get', async ({ fid }) => {
    try {
      const mi = (await s.client.matchById(fid))?.matchInfo
      if (!mi?.Data || !Object.keys(mi.Data).length) return { error: 'BATRACE has no data for this game yet.' }
      const g = buildGame(fid, mi, mapName)
      const mine = new Set(s.accounts.mine().map((a) => a.id))
      for (const p of [...g.teams[0], ...g.teams[1]]) if (mine.has(p.id)) p.mine = true
      return g
    } catch (e) {
      return { error: String((e as Error)?.message || e) }
    }
  })

  on('game:eloNow', async (pid) => {
    const id = String(pid)
    const saved = s.players.cached(id, 24 * 3600e3)?.basic?.elo
    if (saved != null) return saved
    try {
      const hist = await s.client.recentHistory(id, { full: false })
      const g = hist
        .map((e) => readGame(e, id, 0))
        .filter((x): x is NonNullable<typeof x> => !!x && x.rated && x.newRating != null)
        .sort((a, b) => (b.at || 0) - (a.at || 0))[0]
      return g ? Math.round(g.newRating as number) : null
    } catch {
      return null
    }
  })

  on('replays:list', () => listReplays())
  on('replay:get', (fid) => {
    try {
      return readReplay(String(fid))
    } catch (e) {
      log('WARN', 'replay', (e as Error).message, { fid })
      return { error: (e as Error).message }
    }
  })
  // Replay map data ships with the renderer (out/renderer/maps). Read it here: fetch() can't load file:// pages' files
  on('replay:mapFile', (path) => {
    const rel = String(path)
    if (!/^[a-z0-9_.-]+(\/[a-z0-9_.-]+)?$/i.test(rel) || rel.includes('..')) return null
    try {
      return new Uint8Array(readFileSync(join(__dirname, '../renderer/maps', rel)))
    } catch {
      return null
    }
  })
  on('replay:scene', (fid) => {
    try {
      return readReplayScene(String(fid))
    } catch (e) {
      log('WARN', 'replay', (e as Error).message, { fid })
      return { error: (e as Error).message }
    }
  })
  on('replayBar:set', (fid) => {
    if (!fid) {
      s.replayBar.stop()
      return null
    }
    const view = readReplay(String(fid))
    s.replayBar.start(view)
    return view.fid
  })
  on('replayBar:get', () => s.replayBar.running())
  on('replays:openFolder', () => {
    void shell.openPath(replaysDir())
  })

  on('games:withMe', (fids) => {
    const want = [...new Set((fids || []).map(String))].slice(0, 200)
    const mine = new Set(s.accounts.mine().map((a) => a.id))
    if (!want.length || !mine.size) return []
    const hit = new Set<string>()
    const marks = want.map(() => '?').join(',')
    const ids = [...mine]
    try {
      const rows = s.db.all<{ fid: string }>(
        `SELECT DISTINCT fid FROM encounter WHERE fid IN (${marks}) AND local_id IN (${ids.map(() => '?').join(',')})`,
        [...want, ...ids]
      )
      for (const r of rows) hit.add(String(r.fid))
    } catch {
      /* no encounter table yet */
    }
    const raw = storedRaw(s.db, want.filter((f) => !hit.has(f)))
    for (const [fid, mi] of Object.entries(raw)) {
      if (Object.values(mi?.Data || {}).some((p) => mine.has(String(p.Id)))) hit.add(fid)
    }
    return want.filter((f) => hit.has(f))
  })

  on('query:setEnemyNation', ({ nation }) => {
    s.setEnemyNation(nation)
  })

  on('dev:limitTest', async () => {
    if (!s.config.get('devMode')) return { error: 'Turn on dev mode first' }
    const r = await s.client.limitTest()
    // Printed in the Quickstart terminal too
    console.log(
      [
        '',
        '=== BATRACE rate limit test ===',
        ...(r.channels || []).map(
          (c) =>
            `channel ${c.channel === 1 ? 'Alpha' : 'Beta'}: ${c.sent} answered, fastest pace ${c.atPace}/min, ` +
            (c.hit ? `429 after ${c.perMinute} in a minute (Retry-After ${c.retryAfter ?? '?'} s)` : `no 429: at least ${c.perMinute} a minute`) +
            (c.error ? `, stopped: ${c.error}` : '') +
            `, pacing now ${c.budget}/min`
        ),
        r.shared === true ? 'both channels share one limit: channel Beta off for now' : r.shared === false ? 'separate limits per channel' : '',
        r.games
          ? `full games (both channels): ${r.games.sent} answered, fastest pace ${r.games.atPace}/min, ` +
            (r.games.hit ? `429 after ${r.games.perMinute} in a minute (Retry-After ${r.games.retryAfter ?? '?'} s)` : `no 429: at least ${r.games.perMinute} a minute`) +
            (r.games.error ? `, stopped: ${r.games.error}` : '') +
            `, pacing now ${r.games.budget}/min`
          : 'full games: skipped (no full games on disk yet)',
        `safe spacing ${r.safeSpacingMs} ms`,
        ''
      ].join('\n')
    )
    s.send('app:status', null)
    return r
  })
  on('api:probe', async () => {
    const ok = await s.client.probe()
    s.send('app:status', null)
    return ok
  })
  on('session:get', () => s.session())

  on('players:search', async (q) => {
    const query = String(q || '').trim()
    if (!query) return []
    const res = await s.client.searchPlayers(query, 20)
    s.players.noteLevels(res?.players)
    return (res?.players || []).map((p) => {
      const id = String(p.id)
      const card = s.players.cached(id) || s.players.emptyCard(id, p.name)
      card.name = p.name || card.name
      card.staleElo = p.rating ?? null
      card.level = p.level ?? null
      return card
    })
  })

  on('player:card', async ({ stbid, name, refresh }) => {
    const id = String(stbid)
    const known = name || s.players.knownName(id)
    if (!refresh) {
      const cached = s.players.cached(id)
      if (cached && cached.skillState === 'done') return { ...cached, name: cached.name || known }
    }
    return s.players.fullCard(id, { name: known, refresh })
  })
  on('player:met', (pid) => s.tracker.met(String(pid)))
  on('player:rescore', async (pid) => {
    const card = s.players.cached(String(pid), 24 * 3600e3)
    if (!card?.skill) return null
    await s.players.rescore(card)
    s.players.saveCard(card, null)
    return card
  })
  on('player:units', async ({ id, fetch, allNations }) => {
    try {
      return await s.loadUnits(String(id), !!fetch, 30, !!allNations)
    } catch (e) {
      return { error: String((e as Error)?.message || e) }
    }
  })

  // Player marks (cheater / suspicious)
  /** After any change: refresh that player in the live match and tell both windows */
  const marksChanged = (pids: string[]): void => {
    for (const pid of pids) s.query.patch(pid, { mark: s.marks.get(pid) })
    s.send('marks:changed', s.marks.list())
  }
  on('marks:list', () => s.marks.list())
  on('marks:set', ({ pid, name, kind, note }) => {
    const m = s.marks.set(String(pid), String(name || ''), kind ?? null, note ?? '')
    log('INFO', 'marks', kind ? `marked ${pid} as ${kind}` : `cleared mark on ${pid}`)
    marksChanged([String(pid)])
    return m
  })
  on('marks:export', async () => {
    const list = s.marks.list()
    if (!list.length) return { error: 'You haven\'t marked anyone yet.' }
    const r = await dialog.showSaveDialog({
      title: 'Save your marked players',
      defaultPath: join(app.getPath('desktop'), 'BA Scout marks.json'),
      filters: [{ name: 'BA Scout marks', extensions: ['json'] }]
    })
    if (r.canceled || !r.filePath) return null
    try {
      writeFileSync(r.filePath, JSON.stringify(s.marks.toFile(), null, 2), 'utf8')
      return { file: r.filePath, count: list.length }
    } catch (e) {
      return { error: String((e as Error)?.message || e) }
    }
  })
  on('marks:import', async () => {
    const r = await dialog.showOpenDialog({ title: 'Add marked players from a file', properties: ['openFile'], filters: [{ name: 'BA Scout marks', extensions: ['json'] }] })
    if (r.canceled || !r.filePaths[0]) return null
    const file = r.filePaths[0]
    try {
      const res = s.marks.importFile(JSON.parse(readFileSync(file, 'utf8')), basename(file))
      log('INFO', 'marks', `imported ${res.added} marks from ${basename(file)} (${res.skipped} skipped)`)
      marksChanged(s.query.current().cards.map((c) => c.id))
      return { ...res, file: basename(file) }
    } catch (e) {
      return { error: e instanceof SyntaxError ? "That file isn't valid JSON." : String((e as Error)?.message || e) }
    }
  })

  // Global cheater list
  on('global:state', () => s.global.state())
  on('global:list', () => s.global.list())
  // maxAgeMs: skip if checked that recently (opening a player checks quietly)
  on('global:refresh', async (maxAgeMs) => {
    await s.global.refresh(Number(maxAgeMs) || 0)
    return s.global.state()
  })
  on('global:report', async (input) => {
    const reason = String(input?.reason || '').trim()
    if (!/^\d+$/.test(String(input?.pid || ''))) return { error: 'That player id is not valid.' }
    return s.global.report({ ...input, reason, evidence: String(input.evidence || '').trim(), replay: String(input.replay || '').trim(), when: String(input.when || '').trim() })
  })
  on('global:mine', () => s.global.mine())
  on('global:admin', () => s.global.adminState())
  on('global:adminKey', (key) => s.global.adminSetKey(String(key || '')))
  on('global:adminClear', () => s.global.adminClear())
  on('global:adminMark', (a) => s.global.adminMark({ pid: String(a?.pid || ''), name: String(a?.name || ''), note: String(a?.note || ''), remove: !!a?.remove }))

  on('match:query', (arg) => s.queryRoster({ refresh: !!(arg && arg.refresh) }))
  on('match:state', () => s.query.current())

  on('overlay:state', () => s.overlay.state())
  on('overlay:toggle', (force) => s.overlay.toggle(typeof force === 'boolean' ? force : undefined))
  on('overlay:interactive', (v) => s.overlay.setInteractive(typeof v === 'boolean' ? v : undefined))
  on('overlay:resize', (size) => s.overlay.resize(Number(size?.width) || 0, Number(size?.height) || 0))
  on('overlay:openPlayer', ({ id, name }) => {
    s.overlay.setInteractive(false)
    s.showMain()
    s.send('nav:player', { id, name })
  })
  on('overlay:resetPosition', () => {
    s.overlay.resetPosition()
    return s.config.all()
  })
  on('overlay:preview', () => s.overlay.startPreview())
  on('overlay:simulate', () => s.overlay.simulate())
  on('overlay:scaleLive', (v) => s.overlay.scaleLive(Number(v) || 1))

  on('hotkeys:suspend', (v) => s.hotkeys.suspend(!!v))
  on('diag:save', () => {
    const r = saveDiagnostics(s)
    if ('file' in r) shell.showItemInFolder(r.file)
    return r
  })
  on('colors:detect', () => s.detectColors())
  on('diag:openLogs', () => {
    const d = logDir()
    if (d) void shell.openPath(d)
  })
  on('log:renderer', ({ level, msg }) => log(level === 'error' ? 'ERROR' : level === 'warn' ? 'WARN' : 'INFO', 'ui', String(msg).slice(0, 2000)))
  on('window:show', () => s.showMain())

  ipcMain.handle('shell:open', (_e, url: string) => {
    if (typeof url === 'string' && /^https?:\/\//.test(url)) void shell.openExternal(url)
  })
}
