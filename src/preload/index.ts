// Preload: the only bridge between the UI and the main process (contextIsolation on, no nodeIntegration)
import { contextBridge, ipcRenderer } from 'electron'
import type { EventMap, IpcMap } from '@shared/ipc'

const invoke = <K extends keyof IpcMap>(ch: K, arg?: IpcMap[K][0]): Promise<IpcMap[K][1]> => ipcRenderer.invoke(ch, arg)

const api = {
  getConfig: () => invoke('config:get'),
  setConfig: (patch: IpcMap['config:set'][0]) => invoke('config:set', patch),
  selectGameDir: () => invoke('config:selectDir'),
  detectGameDir: () => invoke('config:detectDir'),
  openLogDir: () => invoke('config:openLogDir'),
  listDisplays: () => invoke('config:displays'),
  getStatus: () => invoke('app:status'),
  probeApi: () => invoke('api:probe'),
  limitTest: () => invoke('dev:limitTest'),
  game: (fid: string) => invoke('game:get', { fid }),
  eloNow: (pid: string) => invoke('game:eloNow', pid),
  replays: () => invoke('replays:list', undefined),
  replay: (fid: string) => invoke('replay:get', fid),
  replayScene: (fid: string) => invoke('replay:scene', fid),
  replayMapFile: (path: string) => invoke('replay:mapFile', path),
  openReplaysFolder: () => invoke('replays:openFolder', undefined),
  setReplayBar: (fid: string | null) => invoke('replayBar:set', fid),
  getReplayBar: () => invoke('replayBar:get', undefined),
  gamesWithMe: (fids: string[]) => invoke('games:withMe', fids),
  setEnemyNation: (nation: 'US' | 'RU' | null) => invoke('query:setEnemyNation', { nation }),
  getSession: () => invoke('session:get'),

  searchPlayers: (q: string) => invoke('players:search', q),
  getPlayerCard: (stbid: string, opts?: { name?: string; refresh?: boolean }) => invoke('player:card', { stbid, ...(opts || {}) }),
  getMet: (pid: string) => invoke('player:met', pid),
  rescorePlayer: (pid: string) => invoke('player:rescore', pid),
  getRecentUnits: (id: string, fetch?: boolean, allNations?: boolean) => invoke('player:units', { id, fetch, allNations }),
  queryRoster: (refresh?: boolean) => invoke('match:query', { refresh }),
  getQueryState: () => invoke('match:state'),
  listMarks: () => invoke('marks:list'),
  setMark: (arg: IpcMap['marks:set'][0]) => invoke('marks:set', arg),
  exportMarks: () => invoke('marks:export'),
  importMarks: () => invoke('marks:import'),
  globalState: () => invoke('global:state'),
  globalList: () => invoke('global:list'),
  globalRefresh: (maxAgeMs?: number) => invoke('global:refresh', maxAgeMs),
  globalReport: (arg: IpcMap['global:report'][0]) => invoke('global:report', arg),
  globalMine: () => invoke('global:mine'),
  globalLinked: (pid: string) => invoke('global:linked', pid),
  globalAdmin: () => invoke('global:admin'),
  globalAdminKey: (key: string) => invoke('global:adminKey', key),
  globalAdminClear: () => invoke('global:adminClear'),
  globalAdminMark: (arg: IpcMap['global:adminMark'][0]) => invoke('global:adminMark', arg),
  openAdmin: (external?: boolean) => invoke('admin:open', { external }),
  updateCheck: () => invoke('update:check'),
  updateDownload: (force?: boolean) => invoke('update:download', { force }),
  updateCancel: () => invoke('update:cancel'),
  updateRestart: () => invoke('update:restart'),
  updateDismiss: () => invoke('update:dismiss'),
  updateOpenReleases: () => invoke('update:openReleases'),
  listFavs: () => invoke('favs:list'),
  toggleFav: (id: string, name: string) => invoke('favs:toggle', { id, name }),
  refreshFavs: (force?: boolean) => invoke('favs:refresh', { force }),
  getAccounts: () => invoke('accounts:get'),
  saveAccounts: (arg: IpcMap['accounts:save'][0]) => invoke('accounts:save', arg),
  accountsLater: () => invoke('accounts:later'),
  setActiveAccount: (id: string | null) => invoke('accounts:setActive', { id }),
  decks: () => invoke('decks:get'),
  transferDeck: (arg: IpcMap['decks:transfer'][0]) => invoke('decks:transfer', arg),
  removeDeck: (arg: IpcMap['decks:remove'][0]) => invoke('decks:remove', arg),

  getOverlayState: () => invoke('overlay:state'),
  toggleOverlay: (force?: boolean) => invoke('overlay:toggle', force),
  setOverlayInteractive: (on?: boolean) => invoke('overlay:interactive', on),
  overlayResize: (width: number, height: number) => invoke('overlay:resize', { width, height }),
  overlayOpenPlayer: (id: string, name?: string) => invoke('overlay:openPlayer', { id, name }),
  overlayResetPosition: () => invoke('overlay:resetPosition'),
  overlayPreview: () => invoke('overlay:preview'),
  overlaySimulate: () => invoke('overlay:simulate'),
  overlayScaleLive: (scale: number) => invoke('overlay:scaleLive', scale),

  suspendHotkeys: (on: boolean) => invoke('hotkeys:suspend', on),
  saveDiagnostics: () => invoke('diag:save'),
  detectColors: () => invoke('colors:detect'),
  openLogs: () => invoke('diag:openLogs'),
  logError: (msg: string) => invoke('log:renderer', { level: 'error', msg }),
  showWindow: () => invoke('window:show'),
  openExternal: (url: string) => ipcRenderer.invoke('shell:open', url),

  /** Subscribe to a push event; returns an unsubscribe function */
  on: <K extends keyof EventMap>(channel: K, cb: (payload: EventMap[K]) => void): (() => void) => {
    const listener = (_e: unknown, payload: EventMap[K]): void => cb(payload)
    ipcRenderer.on(channel, listener)
    return () => ipcRenderer.removeListener(channel, listener)
  }
}

export type BridgeApi = typeof api

contextBridge.exposeInMainWorld('BA', api)
