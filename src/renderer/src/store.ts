// UI state: whatever the main process pushes gets stored here; components just read
import { create } from 'zustand'
import type { AppStatus, GlobalState, GlobalStatus, OverlayState, PlayerCard, PlayerMark, QueryState, SessionState, Settings, AccountsState, FavPlayer, UpdateState, AdminState } from '@shared/ipc'

export type Page =
  | { name: 'live' }
  | { name: 'search' }
  | { name: 'favs' }
  | { name: 'decks' }
  | { name: 'settings' }
  | { name: 'player'; id: string; label?: string }
  | { name: 'game'; fid: string; label?: string }
  | { name: 'replays'; fid?: string }

interface State {
  config: Settings | null
  status: AppStatus | null
  /** The accounts dialog (main / smurf), open when set */
  accounts: AccountsState | null
  /** Pinned players */
  favs: FavPlayer[]
  session: SessionState | null
  query: QueryState
  overlay: OverlayState | null
  page: Page
  /** Where "Back" goes from a player page */
  /** Pages to go back to (profiles and games opened from each other) */
  trail: Page[]
  search: { q: string; results: PlayerCard[]; busy: boolean; error: string | null }
  toasts: { id: number; kind: 'info' | 'warn' | 'error'; text: string }[]
  /** Your cheater / suspicious marks, by player id */
  marks: Record<string, PlayerMark>
  setMarks: (list: PlayerMark[]) => void
  /** Global cheater list (Cheater / Suspected), by player id */
  global: Record<string, GlobalStatus>
  globalState: GlobalState | null
  /** You as a cheater-list admin (personal key saved), or null */
  admin: AdminState | null
  setAdmin: (a: AdminState | null) => void
  setGlobal: (g: { state: GlobalState; list: GlobalStatus[] }) => void
  setConfig: (c: Settings) => void
  setStatus: (s: AppStatus) => void
  /** App updater (from AppStatus.update and the update:state push) */
  update: UpdateState | null
  setUpdate: (u: UpdateState) => void
  /** The "What's new" panel beside the sidebar */
  updOpen: boolean
  setUpdOpen: (open: boolean) => void
  setAccounts: (a: AccountsState | null) => void
  setFavs: (f: FavPlayer[]) => void
  setSession: (s: SessionState) => void
  setQuery: (q: QueryState) => void
  patchCard: (c: PlayerCard) => void
  setOverlay: (o: OverlayState) => void
  go: (p: Page) => void
  goBack: () => void
  setSearch: (s: Partial<State['search']>) => void
  toast: (kind: 'info' | 'warn' | 'error', text: string) => void
  dismiss: (id: number) => void
}

export const emptyQuery: QueryState = { fid: null, map: '', pass: null, done: 0, total: 0, cards: [], startedAt: null }
let toastId = 0

export const useStore = create<State>((set, get) => ({
  config: null,
  status: null,
  accounts: null,
  favs: [],
  session: null,
  query: emptyQuery,
  overlay: null,
  page: { name: 'live' },
  trail: [],
  search: { q: '', results: [], busy: false, error: null },
  toasts: [],
  marks: {},
  global: {},
  globalState: null,
  admin: null,
  setAdmin: (admin) => set({ admin }),
  setGlobal: ({ state, list }) => set({ globalState: state, global: Object.fromEntries(list.map((g) => [g.pid, g])) }),
  setMarks: (list) => set({ marks: Object.fromEntries(list.map((m) => [m.pid, m])) }),
  setConfig: (config) => set({ config }),
  setStatus: (status) => set(status.update ? { status, overlay: status.overlay, update: status.update } : { status, overlay: status.overlay }),
  update: null,
  setUpdate: (update) => set({ update }),
  updOpen: false,
  setUpdOpen: (updOpen) => set({ updOpen }),
  setAccounts: (accounts) => set({ accounts }),
  setFavs: (favs) => set({ favs }),
  setSession: (session) => set({ session }),
  setQuery: (query) => set({ query }),
  patchCard: (c) =>
    set((st) => ({ query: { ...st.query, cards: st.query.cards.map((x) => (x.id === c.id ? { ...x, ...c } : x)) } })),
  setOverlay: (overlay) => set({ overlay }),
  go: (page) => {
    const cur = get().page
    // Profiles and games stack up so Back walks through them; the main pages start over
    if (page.name === 'player' || page.name === 'game') {
      if (JSON.stringify(cur) !== JSON.stringify(page)) set((st) => ({ page, trail: [...st.trail, cur].slice(-20) }))
    } else set({ page, trail: [] })
  },
  goBack: () =>
    set((st) => {
      const trail = st.trail.slice()
      return { page: trail.pop() || { name: 'live' }, trail }
    }),
  setSearch: (s) => set((st) => ({ search: { ...st.search, ...s } })),
  toast: (kind, text) => {
    const id = ++toastId
    set((st) => ({ toasts: [...st.toasts, { id, kind, text }] }))
    setTimeout(() => get().dismiss(id), 6000)
  },
  dismiss: (id) => set((st) => ({ toasts: st.toasts.filter((t) => t.id !== id) }))
}))
