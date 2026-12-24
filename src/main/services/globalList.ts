// Global cheater list (shared by every BA Scout)
import type { AdminState, GlobalReportInput, GlobalState, GlobalStatus, LinkedAccount, MyReport, MyReports } from '@shared/ipc'
import { GLOBAL_CONTACT } from '@shared/globalServer'
import { log } from '../logger'
import type { Db } from './db'
import { MEMBER_PREFIX, type KeyStore } from './adminKey'

const POLL_MS = 15 * 60 * 1000
const TIMEOUT_MS = 10_000

interface Saved {
  etag: string | null
  checkedAt: number | null
  list: GlobalStatus[]
  linked?: LinkedAccount[][]
}

export type HttpFetch = (url: string, init?: { method?: string; headers?: Record<string, string>; body?: string; signal?: AbortSignal }) => Promise<Response>

export class GlobalList {
  private map = new Map<string, GlobalStatus>()
  /** Public account groups, by each member's id */
  private linked = new Map<string, LinkedAccount[]>()
  private groups: LinkedAccount[][] = []
  /** Last account links sent (skip repeats) */
  private sentAccounts = ''
  private etag: string | null = null
  private checkedAt: number | null = null
  private error: string | null = null
  private timer: NodeJS.Timeout | null = null
  private inflight: Promise<void> | null = null
  /** Who the saved admin key belongs to (checked once per run) */
  private admin: AdminState | null = null

  constructor(
    private db: Db,
    private opts: {
      server: () => string
      installId: () => string
      appVersion: string
      /** Who is signed in to this BA Scout (sent with reports, so the admin knows who reported) */
      reporter: () => { pid: string | null; name: string | null }
      /** Called with the ids whose status changed */
      onChange: (changed: string[]) => void
      fetch?: HttpFetch
      /** Your personal admin key, if you saved one */
      adminKey?: KeyStore
    }
  ) {
    try {
      const s = JSON.parse(db.meta('globalList') || 'null') as Saved | null
      if (s?.list) {
        this.etag = s.etag
        this.checkedAt = s.checkedAt
        for (const g of s.list) this.map.set(g.pid, g)
        this.setGroups(s.linked || [])
      }
    } catch {
      /* start empty */
    }
  }

  private base(): string {
    return (this.opts.server() || '').trim().replace(/\/+$/, '')
  }
  private http(): HttpFetch {
    return this.opts.fetch || ((u, i) => fetch(u, i))
  }

  start(): void {
    this.stop()
    void this.refresh()
    this.timer = setInterval(() => void this.refresh(), POLL_MS)
  }
  stop(): void {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
  }

  private setGroups(groups: LinkedAccount[][]): void {
    this.groups = groups
    this.linked = new Map()
    for (const g of groups) for (const a of g) this.linked.set(a.pid, g)
  }

  /** Accounts this player chose to show as linked, or null */
  linkedOf(pid: string): LinkedAccount[] | null {
    return this.linked.get(String(pid)) || null
  }

  /** Your accounts on this PC (2+), so the admin sees them and they count as one reporter. Returns whether this PC is verified. */
  async syncAccounts(accounts: LinkedAccount[], pub: boolean): Promise<boolean | null> {
    if (!this.base()) return null
    const body = JSON.stringify({ install: this.opts.installId(), accounts, public: pub })
    if (body === this.sentAccounts) return null
    try {
      const r = await this.http()(this.base() + '/v1/accounts', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-client': 'ba-scout' },
        body,
        signal: AbortSignal.timeout(TIMEOUT_MS)
      })
      if (!r.ok) throw new Error('HTTP ' + r.status)
      const j = (await r.json().catch(() => ({}))) as { trusted?: boolean }
      this.sentAccounts = body
      log('INFO', 'global', `sent ${accounts.length} linked accounts (${pub ? 'public' : 'private'})`)
      void this.refresh()
      return !!j.trusted
    } catch (e) {
      log('WARN', 'global', 'could not send linked accounts: ' + String((e as Error)?.message || e))
      return null
    }
  }

  get(pid: string): GlobalStatus | null {
    return this.map.get(String(pid)) || null
  }
  list(): GlobalStatus[] {
    return [...this.map.values()]
  }

  state(): GlobalState {
    const l = this.list()
    return {
      enabled: !!this.base(),
      server: this.base(),
      cheaters: l.filter((g) => g.status === 'cheater').length,
      suspected: l.filter((g) => g.status === 'suspected').length,
      checkedAt: this.checkedAt,
      error: this.error,
      contact: GLOBAL_CONTACT
    }
  }

  /** Check for changes (cheap: the server answers 304 when nothing changed) */
  refresh(maxAgeMs = 0): Promise<void> {
    if (!this.base()) return Promise.resolve()
    if (maxAgeMs && this.checkedAt && Date.now() - this.checkedAt < maxAgeMs) return Promise.resolve()
    if (!this.inflight) this.inflight = this.doRefresh().finally(() => (this.inflight = null))
    return this.inflight
  }

  private async doRefresh(): Promise<void> {
    try {
      const r = await this.http()(this.base() + '/v1/global', {
        headers: {
          'x-client': 'ba-scout',
          // For the owner's usage count (active installs): the random install id and the app version, nothing else
          'x-ba-install': this.opts.installId(),
          'x-ba-version': this.opts.appVersion,
          ...(this.etag && this.map.size ? { 'if-none-match': this.etag } : {})
        },
        signal: AbortSignal.timeout(TIMEOUT_MS)
      })
      if (r.status === 304) {
        this.checkedAt = Date.now()
        this.error = null
        this.save()
        return
      }
      if (!r.ok) throw new Error('HTTP ' + r.status)
      const j = (await r.json()) as {
        cheaters?: { pid: string; name: string; note: string; since: number; reportedBy?: string[]; approvedBy?: string; manual?: boolean }[]
        suspected?: { pid: string; name: string; reports: number; since: number; reportedBy?: string[] }[]
        linked?: { pid: string; name: string; role: string | null }[][]
      }
      const groups: LinkedAccount[][] = (Array.isArray(j.linked) ? j.linked : [])
        .map((g) =>
          (Array.isArray(g) ? g : [])
            .filter((a) => /^\d+$/.test(String(a?.pid)))
            .slice(0, 8)
            .map((a) => ({ pid: String(a.pid), name: String(a.name || '').slice(0, 64), role: a.role === 'main' || a.role === 'smurf' ? a.role : null }) as LinkedAccount)
        )
        .filter((g) => g.length >= 2)
      this.setGroups(groups)
      const next = new Map<string, GlobalStatus>()
      for (const c of j.cheaters || []) if (/^\d+$/.test(String(c.pid))) next.set(String(c.pid), {
            pid: String(c.pid),
            name: String(c.name || ''),
            status: 'cheater',
            note: String(c.note || ''),
            since: Number(c.since) || 0,
            reportedBy: (c.reportedBy || []).map(String).slice(0, 10),
            approvedBy: c.approvedBy ? String(c.approvedBy) : null,
            manual: !!c.manual
          })
      for (const s of j.suspected || [])
        if (/^\d+$/.test(String(s.pid)) && !next.has(String(s.pid)))
          next.set(String(s.pid), { pid: String(s.pid), name: String(s.name || ''), status: 'suspected', note: '', since: Number(s.since) || 0, reports: Number(s.reports) || 1, reportedBy: (s.reportedBy || []).map(String).slice(0, 10), auto: true })
      const changed: string[] = []
      for (const [pid, g] of next) {
        const old = this.map.get(pid)
        if (!old || old.status !== g.status || old.note !== g.note || old.reports !== g.reports || String(old.reportedBy) !== String(g.reportedBy) || old.approvedBy !== g.approvedBy) changed.push(pid)
      }
      for (const pid of this.map.keys()) if (!next.has(pid)) changed.push(pid)
      this.map = next
      this.etag = r.headers.get('etag')
      this.checkedAt = Date.now()
      this.error = null
      this.save()
      if (changed.length) log('INFO', 'global', `global list: ${this.state().cheaters} cheaters, ${this.state().suspected} suspected (${changed.length} changed)`)
      this.opts.onChange(changed)
    } catch (e) {
      const raw = String((e as Error)?.message || e)
      const msg = (e as Error)?.name === 'TimeoutError' ? 'The server took too long to answer' : /fetch failed|ENOTFOUND|ECONNREFUSED|network/i.test(raw) ? "Couldn't reach the server (offline?)" : raw
      if (msg !== this.error) log('WARN', 'global', "couldn't check the global list: " + msg)
      this.error = msg
      this.opts.onChange([])
    }
  }

  private save(): void {
    const s: Saved = { etag: this.etag, checkedAt: this.checkedAt, list: this.list(), linked: this.groups }
    this.db.setMeta('globalList', JSON.stringify(s))
  }

  /** Report cheating (type mark) or ask for an unmark */
  async report(input: GlobalReportInput): Promise<{ id: number; duplicate?: boolean; trusted?: boolean } | { error: string }> {
    if (!this.base()) return { error: 'The global list is not set up in this version of BA Scout.' }
    const me = this.opts.reporter()
    try {
      const r = await this.http()(this.base() + '/v1/reports', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-client': 'ba-scout' },
        body: JSON.stringify({
          type: input.type,
          pid: String(input.pid),
          name: input.name,
          reason: input.reason,
          replay: input.replay || input.fid || '',
          when: input.when || '',
          evidence: input.evidence || '',
          discord: !!input.discord,
          fid: input.fid || null,
          install: this.opts.installId(),
          appVersion: this.opts.appVersion,
          reporter: { pid: me.pid, name: me.name }
        }),
        signal: AbortSignal.timeout(TIMEOUT_MS)
      })
      const j = (await r.json().catch(() => ({}))) as { id?: number; duplicate?: boolean; trusted?: boolean; error?: string }
      if (!r.ok || !j.id) return { error: j.error || 'The server answered ' + r.status + '.' }
      log('INFO', 'global', `sent ${input.type} report #${j.id} on ${input.pid}${j.trusted ? ' (verified reporter)' : ''}`)
      // From a verified reporter it shows as Suspected right away: pick that up now
      if (j.trusted) void this.refresh()
      return { id: j.id, duplicate: j.duplicate, trusted: !!j.trusted }
    } catch (e) {
      return { error: (e as Error)?.name === 'TimeoutError' ? "The server didn't answer. Try again in a bit." : String((e as Error)?.message || e) }
    }
  }

  // ---- Admins: with your personal key, marking goes straight onto the list (no report) ----

  private async adminCall(path: string, key: string, init: { method?: string; body?: unknown } = {}): Promise<{ ok: boolean; status: number; j: Record<string, unknown> }> {
    const r = await this.http()(this.base() + path, {
      method: init.method || 'GET',
      headers: { authorization: 'Bearer ' + key, 'x-client': 'ba-scout', ...(init.body ? { 'content-type': 'application/json' } : {}) },
      body: init.body ? JSON.stringify(init.body) : undefined,
      signal: AbortSignal.timeout(TIMEOUT_MS)
    })
    const j = (await r.json().catch(() => ({}))) as Record<string, unknown>
    return { ok: r.ok, status: r.status, j }
  }
  private errOf(e: unknown): string {
    return (e as Error)?.name === 'TimeoutError' ? "The server didn't answer. Try again in a bit." : String((e as Error)?.message || e)
  }

  /** Your admin status: null = no key saved (or it no longer works) */
  async adminState(): Promise<AdminState | null> {
    if (this.admin) return this.admin
    const key = this.opts.adminKey?.get()
    if (!key || !this.base()) return null
    try {
      const r = await this.adminCall('/v1/admin/me', key)
      if (r.status === 401) {
        log('WARN', 'global', 'the saved admin key was refused (revoked?)')
        return { name: '', role: 'mod', error: 'Your admin key no longer works. Make a new one in the admin panel.' }
      }
      if (!r.ok) return null
      this.admin = { name: String(r.j.name || ''), role: r.j.role === 'owner' ? 'owner' : r.j.role === 'admin' ? 'admin' : 'mod' }
      return this.admin
    } catch {
      return null
    }
  }

  /** Save your personal key after the server confirms it */
  async adminSetKey(raw: string): Promise<AdminState | { error: string }> {
    const key = String(raw || '').trim()
    if (!this.base()) return { error: 'The global list is not set up in this version of BA Scout.' }
    if (!key.startsWith(MEMBER_PREFIX) || key.length > 100) return { error: 'Paste a personal key from the admin panel (Members). It starts with ' + MEMBER_PREFIX + '. The owner key is never kept in the app.' }
    if (!this.opts.adminKey) return { error: "Keys can't be saved here." }
    try {
      const r = await this.adminCall('/v1/admin/me', key)
      if (r.status === 401) return { error: "The server doesn't know this key (revoked or mistyped)." }
      if (!r.ok) return { error: String(r.j.error || 'The server answered ' + r.status + '.') }
      if (!this.opts.adminKey.set(key)) return { error: "Windows can't encrypt the key on this PC, so it isn't saved." }
      this.admin = { name: String(r.j.name || ''), role: r.j.role === 'owner' ? 'owner' : r.j.role === 'admin' ? 'admin' : 'mod' }
      log('INFO', 'global', 'admin key saved for ' + this.admin.name)
      return this.admin
    } catch (e) {
      return { error: this.errOf(e) }
    }
  }

  adminClear(): void {
    this.opts.adminKey?.clear()
    this.admin = null
    log('INFO', 'global', 'admin key removed')
  }

  /** Put a player on the list as a cheater (or edit their note), or take them off */
  async adminMark(input: { pid: string; name: string; note: string; remove?: boolean }): Promise<{ ok: true } | { error: string }> {
    const key = this.opts.adminKey?.get()
    if (!key || !this.base()) return { error: 'No admin key saved (Settings).' }
    const pid = String(input.pid)
    if (!/^\d{1,24}$/.test(pid)) return { error: 'That player id is not valid.' }
    try {
      const r = input.remove
        ? await this.adminCall('/v1/admin/marks/' + pid, key, { method: 'DELETE' })
        : await this.adminCall('/v1/admin/marks/' + pid, key, { method: 'PUT', body: { name: String(input.name || '').slice(0, 64), note: String(input.note || '').trim().slice(0, 500) } })
      if (r.status === 401) {
        this.admin = null
        return { error: 'Your admin key no longer works. Make a new one in the admin panel.' }
      }
      if (r.status === 403) return { error: 'Your key can only review reports. In the admin panel (Members), the owner can make you an admin.' }
      if (!r.ok) return { error: String(r.j.error || 'The server answered ' + r.status + '.') }
      log('INFO', 'global', `${input.remove ? 'removed' : 'listed'} ${pid} as admin`)
      await this.refresh()
      return { ok: true }
    } catch (e) {
      return { error: this.errOf(e) }
    }
  }

  /** Reports sent from this install, with their status */
  async mine(): Promise<MyReports | { error: string }> {
    if (!this.base()) return { reports: [], trusted: false, blocked: false }
    try {
      const me = this.opts.reporter()
      const q = 'install=' + encodeURIComponent(this.opts.installId()) + (me.pid ? '&pid=' + encodeURIComponent(me.pid) : '')
      const r = await this.http()(this.base() + '/v1/reports/mine?' + q, {
        headers: { 'x-client': 'ba-scout' },
        signal: AbortSignal.timeout(TIMEOUT_MS)
      })
      const j = (await r.json().catch(() => ({}))) as { reports?: MyReport[]; reporter?: { trusted?: boolean; blocked?: boolean }; error?: string }
      if (!r.ok) return { error: j.error || 'HTTP ' + r.status }
      return { reports: j.reports || [], trusted: !!j.reporter?.trusted, blocked: !!j.reporter?.blocked }
    } catch (e) {
      return { error: String((e as Error)?.message || e) }
    }
  }
}
