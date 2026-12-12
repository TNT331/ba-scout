// The cheater-list admin panel in its own app window (separate storage from the rest of the app)
import { BrowserWindow, shell } from 'electron'

let win: BrowserWindow | null = null

export function openAdminWindow(base: string): void {
  if (win && !win.isDestroyed()) {
    if (win.isMinimized()) win.restore()
    win.focus()
    return
  }
  const origin = new URL(base).origin
  win = new BrowserWindow({
    width: 1240,
    height: 880,
    title: 'BA Scout admin panel',
    autoHideMenuBar: true,
    backgroundColor: '#15181d',
    webPreferences: { partition: 'persist:admin', contextIsolation: true, sandbox: true, nodeIntegration: false }
  })
  // Links out of the panel (BATRACE, evidence) open in the browser; the window stays on the server
  const external = (url: string): void => {
    if (/^https?:\/\//.test(url)) void shell.openExternal(url)
  }
  win.webContents.setWindowOpenHandler(({ url }) => {
    external(url)
    return { action: 'deny' }
  })
  win.webContents.on('will-navigate', (e, url) => {
    if (new URL(url).origin !== origin) {
      e.preventDefault()
      external(url)
    }
  })
  win.on('closed', () => (win = null))
  void win.loadURL(base + '/admin')
}
