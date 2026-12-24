// BA Scout global cheater list
import adminHtml from './admin.html'

const CONTACT = 'TNT331'
const adminName = (env) => clip(env.ADMIN_NAME, 64) || CONTACT
/** "Kestrel, MakoBA" from a GROUP_CONCAT of reporter names (unknown names left out) */
const names = (v) => [...new Set(String(v || '').split('\u0001').map((x) => x.trim()).filter(Boolean))]
/** Distinct installs that must report an account before it shows as Suspected (env SUSPECT_MIN_REPORTERS) */
const minReporters = (env) => Math.max(1, Number(env.SUSPECT_MIN_REPORTERS) || 1)
const LIMITS = { perInstallHour: 8, perIpHour: 20, accountsPerInstallHour: 20, accountsPerIpHour: 60, pendingTotal: 3000, reason: 1000, describe: 300, note: 500, name: 64, url: 500, when: 100 }
const isReplay = (v) => /^[A-Za-z0-9_-]{3,64}$/.test(v)

/** Is this reporter verified? By BA Scout install (PC) only: the player id the app sends isn't proof */
async function isTrusted(env, install) {
  if (!install) return false
  const r = await env.DB.prepare('SELECT id FROM trusted WHERE install IS NOT NULL AND install = ? LIMIT 1')
    .bind(install)
    .first()
  return !!r
}

const json = (data, status = 200, headers = {}) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', ...headers }
  })
const fail = (status, error) => json({ error }, status)
const now = () => Date.now()
const isPid = (v) => typeof v === 'string' && /^\d{1,24}$/.test(v)
const clip = (v, n) => String(v ?? '').trim().slice(0, n)
const isUrl = (v) => {
  try {
    const u = new URL(v)
    return u.protocol === 'https:' || u.protocol === 'http:'
  } catch {
    return false
  }
}

async function sha256(text) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

/** Constant-time compare (both sides hashed first, so lengths match) */
async function sameSecret(a, b) {
  const [x, y] = await Promise.all([sha256('k:' + a), sha256('k:' + b)])
  let d = 0
  for (let i = 0; i < x.length; i++) d |= x.charCodeAt(i) ^ y.charCodeAt(i)
  return d === 0
}

const MEMBER_PREFIX = 'bsk_'
const memberHash = (key) => sha256('member:' + key)

/** Who is calling the admin API: the owner (ADMIN_KEY) or a member (personal key); null if neither */
async function adminOf(req, env) {
  const key = env.ADMIN_KEY
  if (!key || key.length < 24) return null // refuse to run the admin side with a weak or missing key
  const m = /^Bearer\s+(.+)$/i.exec(req.headers.get('authorization') || '')
  if (!m) return null
  const token = m[1].trim()
  if (await sameSecret(token, key)) return { id: 0, name: adminName(env), role: 'owner' }
  if (!token.startsWith(MEMBER_PREFIX) || token.length > 100) return null
  const row = await env.DB.prepare('SELECT id, name, role, last_used FROM admins WHERE key_hash = ? AND revoked_at IS NULL').bind(await memberHash(token)).first()
  if (!row) return null
  if (!row.last_used || now() - row.last_used > 5 * 60e3) await env.DB.prepare('UPDATE admins SET last_used = ? WHERE id = ?').bind(now(), row.id).run()
  // mod: reviews reports; admin: also edits the cheater list (marks straight from BA Scout)
  return { id: row.id, name: row.name, role: row.role === 'owner' ? 'owner' : row.role === 'admin' ? 'admin' : 'mod' }
}

/** Salted hash of the caller's IP, only for rate limits and blocks */
const ipHashOf = (req, env) => sha256((env.IP_SALT || env.ADMIN_KEY || 'salt') + '|' + (req.headers.get('cf-connecting-ip') || ''))

async function bumpVersion(env) {
  await env.DB.prepare("UPDATE meta SET v = CAST(CAST(v AS INTEGER) + 1 AS TEXT) WHERE k = 'list_version'").run()
}
async function listVersion(env) {
  const r = await env.DB.prepare("SELECT v FROM meta WHERE k = 'list_version'").first()
  return r ? String(r.v) : '1'
}
async function audit(env, who, action, pid, detail) {
  const d = { ...(detail || {}), by: who?.name || null }
  await env.DB.prepare('INSERT INTO audit (at, action, pid, detail) VALUES (?, ?, ?, ?)').bind(now(), action, pid ?? null, JSON.stringify(d)).run()
}
async function readBody(req, max = 8192) {
  const text = await req.text()
  if (text.length > max) throw Object.assign(new Error('Request too large'), { status: 413 })
  try {
    return JSON.parse(text || '{}')
  } catch {
    throw Object.assign(new Error('Not valid JSON'), { status: 400 })
  }
}

// players

/** Note that this install is running (for the usage counts). At most one write per install every 10 minutes */
async function noteInstall(req, env) {
  const install = req.headers.get('x-ba-install') || ''
  if (!/^[A-Za-z0-9-]{8,64}$/.test(install)) return
  const version = clip(req.headers.get('x-ba-version') || '', 20) || null
  const now = Date.now()
  try {
    await env.DB.prepare(
      `INSERT INTO installs (install, version, first_seen, last_seen) VALUES (?, ?, ?, ?)
       ON CONFLICT(install) DO UPDATE SET version = excluded.version, last_seen = excluded.last_seen
       WHERE excluded.last_seen - installs.last_seen > 600000 OR IFNULL(installs.version, '') <> IFNULL(excluded.version, '')`
    ).bind(install, version, now, now).run()
  } catch {
    /* table not created yet (run Update server) */
  }
}

async function getGlobal(req, env) {
  await noteInstall(req, env)
  const version = await listVersion(env)
  const etag = `"v${version}"`
  if (req.headers.get('if-none-match') === etag) return new Response(null, { status: 304, headers: { etag } })
  const [{ results }, sus, links] = await Promise.all([
    env.DB.prepare(
      `SELECT m.pid, m.name, m.note, m.at, m.updated_at, m.report_id, m.approved_by,
         (SELECT GROUP_CONCAT(x.reporter_name, char(1)) FROM reports x WHERE x.pid = m.pid AND x.type = 'mark' AND x.status = 'approved' AND x.reporter_name IS NOT NULL) AS reported_by
       FROM marks m ORDER BY m.updated_at DESC`
    ).all(),
    env.DB.prepare(
      `SELECT pid, MAX(name) AS name, COUNT(DISTINCT install) AS reporters, MIN(created_at) AS since FROM reports
       WHERE type = 'mark' AND status = 'pending' AND trusted = 1 AND pid NOT IN (SELECT pid FROM marks)
       GROUP BY pid HAVING COUNT(DISTINCT install) >= ? ORDER BY since DESC`
    )
      .bind(minReporters(env))
      .all(),
    env.DB.prepare('SELECT install, pid, name, role, updated_at FROM account_links WHERE public = 1 ORDER BY install, role').all()
  ])
  // Linked accounts the players chose to show (one group per install, 2+ accounts), once the owner approved them
  const approved = new Set((await env.DB.prepare("SELECT install, group_hash FROM account_link_approvals WHERE status = 'approved'").all()).results.map((r) => r.install + '|' + r.group_hash))
  const linked = (await publicGroups(links.results)).filter((g) => approved.has(g.install + '|' + g.hash)).map((g) => g.accounts.map(({ pid, name, role }) => ({ pid, name, role })))
  return json(
    {
      version: Number(version),
      contact: CONTACT,
      // reportedBy: reporters' in-game names (Cheaters only); approvedBy: the admin; manual: added by hand (no report)
      cheaters: results.map((r) => ({
        pid: r.pid,
        name: r.name || '',
        note: r.note || '',
        since: r.at,
        updatedAt: r.updated_at,
        reportedBy: names(r.reported_by),
        approvedBy: r.approved_by || adminName(env),
        manual: !r.report_id
      })),
      // Reasons, evidence and reporters' names stay private: only the count of reporters
      suspected: sus.results.map((r) => ({ pid: r.pid, name: r.name || '', reports: r.reporters, since: r.since, auto: true })),
      linked
    },
    200,
    { etag, 'cache-control': 'public, max-age=60' }
  )
}

async function postReport(req, env) {
  const b = await readBody(req)
  const type = b.type === 'unmark' ? 'unmark' : b.type === 'mark' ? 'mark' : null
  const pid = String(b.pid ?? '')
  const install = clip(b.install, 64)
  const reason = clip(b.reason, b.type === 'mark' ? LIMITS.describe : LIMITS.reason)
  const evidence = clip(b.evidence, LIMITS.url)
  const discord = !!b.discord
  const replay = clip(b.replay ?? b.fid, 64)
  const when = clip(b.when, LIMITS.when)

  if (!type) return fail(400, "type must be 'mark' or 'unmark'.")
  if (!isPid(pid)) return fail(400, 'That player id is not valid.')
  if (!/^[A-Za-z0-9-]{8,64}$/.test(install)) return fail(400, 'Missing install id.')
  if (evidence && !isUrl(evidence)) return fail(400, 'The evidence link must start with https://')
  if (!replay) return fail(400, 'Add the replay / match ID.')
  if (!isReplay(replay)) return fail(400, 'That replay ID looks wrong: letters and numbers only.')
  if (type === 'mark' && !when) return fail(400, 'Add when in the match it happened (for example 12:40).')

  const ipHash = await ipHashOf(req, env)
  const reporterPid = isPid(String(b.reporter?.pid ?? '')) ? String(b.reporter.pid) : null
  const blocked = await env.DB.prepare('SELECT id FROM blocks WHERE install = ? OR ip_hash = ? OR (reporter_pid IS NOT NULL AND reporter_pid = ?) LIMIT 1')
    .bind(install, ipHash, reporterPid ?? '')
    .first()
  if (blocked) return fail(403, `You can't send reports. If you think this is a mistake, contact ${CONTACT} on Discord.`)
  // Accounts on the cheater list can't report anyone; the one thing they can send is an appeal (unmark) for their own account
  if (reporterPid && !(type === 'unmark' && pid === reporterPid)) {
    const listed = await env.DB.prepare('SELECT pid FROM marks WHERE pid = ?').bind(reporterPid).first()
    if (listed) return fail(403, "Accounts on the cheater list can't send reports. You can still ask to unmark your own account.")
  }
  const hourAgo = now() - 3600e3
  const [byInstall, byIp, pending, dup, current, open] = await Promise.all([
    env.DB.prepare('SELECT COUNT(*) AS n FROM reports WHERE install = ? AND created_at > ?').bind(install, hourAgo).first(),
    env.DB.prepare('SELECT COUNT(*) AS n FROM reports WHERE ip_hash = ? AND created_at > ?').bind(ipHash, hourAgo).first(),
    env.DB.prepare("SELECT COUNT(*) AS n FROM reports WHERE status = 'pending'").first(),
    env.DB.prepare("SELECT id FROM reports WHERE install = ? AND pid = ? AND type = ? AND status = 'pending'").bind(install, pid, type).first(),
    env.DB.prepare('SELECT pid FROM marks WHERE pid = ?').bind(pid).first(),
    env.DB.prepare("SELECT COUNT(*) AS n FROM reports WHERE pid = ? AND type = 'mark' AND status = 'pending'").bind(pid).first()
  ])
  if (byInstall.n >= LIMITS.perInstallHour || byIp.n >= LIMITS.perIpHour) return fail(429, 'Too many reports in the last hour. Try again later.')
  if (pending.n >= LIMITS.pendingTotal) return fail(503, 'The review queue is full right now. Try again later.')
  const trusted = await isTrusted(env, install)
  if (dup) return json({ id: dup.id, status: 'pending', duplicate: true, trusted })
  if (type === 'unmark' && !current && !open.n) return fail(400, "That player isn't on the global list.")
  if (type === 'mark' && current) return fail(400, 'That player is already on the global list as a cheater.')
  if (type === 'mark' && String(b.reporter?.pid ?? '') === pid) return fail(400, "You can't report yourself.")

  const r = await env.DB.prepare(
    `INSERT INTO reports (type, pid, name, kind, reason, replay, at_time, trusted, evidence, discord, fid, install, reporter_pid, reporter_name, ip_hash, app_version, status, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?) RETURNING id`
  )
    .bind(type, pid, clip(b.name, LIMITS.name), type === 'mark' ? 'cheater' : null, reason, replay || null, when || null, trusted ? 1 : 0, evidence || null, discord ? 1 : 0, /^\d{1,24}$/.test(String(b.fid ?? '')) ? String(b.fid) : null, install, reporterPid, clip(b.reporter?.name, LIMITS.name) || null, ipHash, clip(b.appVersion, 16), now())
    .first()
  if (type === 'mark' && trusted) await bumpVersion(env) // verified reporter: they show as Suspected now
  return json({ id: r.id, status: 'pending', trusted }, 201)
}

const MAX_ACCOUNTS = 8
const linkRole = (r) => (r === 'main' || r === 'smurf' ? r : null)

/** One install's linked-account group, as a hash of its account ids + roles (names left out: they may change) */
const groupHash = (accounts) =>
  sha256('links:' + JSON.stringify(accounts.map((a) => [String(a.pid), linkRole(a.role)]).sort((x, y) => (x[0] < y[0] ? -1 : x[0] > y[0] ? 1 : 0))))

/** Public account_links rows -> one group per install with 2+ accounts, with its hash */
async function publicGroups(rows) {
  const by = new Map()
  for (const l of rows) {
    if (!by.has(l.install)) by.set(l.install, [])
    by.get(l.install).push({ pid: l.pid, name: l.name || '', role: linkRole(l.role), at: l.updated_at })
  }
  const out = []
  for (const [install, accounts] of by) if (accounts.length >= 2) out.push({ install, accounts, hash: await groupHash(accounts) })
  return out
}

/** The accounts used on one install, with main / smurf; replaces what was there.
 *  A public group shows in the global list only after the owner approves it (review: pending | approved | rejected). */
async function postAccounts(req, env) {
  const b = await readBody(req)
  const install = clip(b.install, 64)
  if (!/^[A-Za-z0-9-]{8,64}$/.test(install)) return fail(400, 'Missing install id.')
  const t = now()
  const hourAgo = t - 3600e3
  const ipHash = await ipHashOf(req, env)
  const [byInstall, byIp] = await Promise.all([
    env.DB.prepare('SELECT COUNT(*) AS n FROM account_calls WHERE install = ? AND at > ?').bind(install, hourAgo).first(),
    env.DB.prepare('SELECT COUNT(*) AS n FROM account_calls WHERE ip_hash = ? AND at > ?').bind(ipHash, hourAgo).first()
  ])
  if (byInstall.n >= LIMITS.accountsPerInstallHour || byIp.n >= LIMITS.accountsPerIpHour) return fail(429, 'Too many account updates in the last hour. Try again later.')
  const list = (Array.isArray(b.accounts) ? b.accounts : [])
    .filter((a) => isPid(String(a?.pid ?? '')))
    .slice(0, MAX_ACCOUNTS)
    .map((a) => ({ pid: String(a.pid), name: clip(a.name, LIMITS.name), role: linkRole(a.role) }))
  const pub = b.public ? 1 : 0
  const [before, decided] = await Promise.all([
    env.DB.prepare('SELECT pid, name, role, public FROM account_links WHERE install = ? ORDER BY pid').bind(install).all(),
    env.DB.prepare('SELECT group_hash, status FROM account_link_approvals WHERE install = ?').bind(install).all()
  ])
  await env.DB.batch([
    env.DB.prepare('DELETE FROM account_calls WHERE at <= ?').bind(hourAgo),
    env.DB.prepare('INSERT INTO account_calls (install, ip_hash, at) VALUES (?, ?, ?)').bind(install, ipHash, t),
    env.DB.prepare('DELETE FROM account_links WHERE install = ?').bind(install),
    ...list.map((a) =>
      env.DB.prepare('INSERT INTO account_links (install, pid, name, role, public, updated_at) VALUES (?, ?, ?, ?, ?, ?)').bind(install, a.pid, a.name || null, a.role, pub, t)
    )
  ])
  // The global list only changes when what it shows for this install did (public, 2+ accounts, approved)
  const status = new Map(decided.results.map((r) => [r.group_hash, r.status]))
  const review = async (rows) => {
    const pubRows = rows.filter((r) => r.public)
    return pubRows.length >= 2 ? status.get(await groupHash(pubRows)) || 'pending' : null
  }
  const shown = async (rows) =>
    (await review(rows)) === 'approved' ? JSON.stringify(rows.filter((r) => r.public).map((r) => [r.pid, r.name || '', linkRole(r.role)]).sort()) : ''
  const after = list.map((a) => ({ ...a, public: pub }))
  if ((await shown(before.results)) !== (await shown(after))) await bumpVersion(env)
  const trusted = await isTrusted(env, install)
  return json({ ok: true, accounts: list.length, trusted, review: await review(after) })
}

async function myReports(req, url, env) {
  const install = clip(url.searchParams.get('install'), 64)
  if (!/^[A-Za-z0-9-]{8,64}$/.test(install)) return fail(400, 'Missing install id.')
  const { results } = await env.DB.prepare(
    'SELECT id, type, pid, name, kind, status, decision_note, decided_at, created_at FROM reports WHERE install = ? ORDER BY created_at DESC LIMIT 100'
  )
    .bind(install)
    .all()
  const pid = url.searchParams.get('pid')
  const reporterPid = isPid(pid || '') ? pid : null
  const ipHash = await sha256((env.IP_SALT || env.ADMIN_KEY || 'salt') + '|' + (req.headers.get('cf-connecting-ip') || ''))
  const [trusted, blocked] = await Promise.all([
    isTrusted(env, install),
    env.DB.prepare('SELECT id FROM blocks WHERE install = ? OR ip_hash = ? OR (reporter_pid IS NOT NULL AND reporter_pid = ?) LIMIT 1').bind(install, ipHash, reporterPid ?? '').first()
  ])
  return json({
    reports: results.map((r) => ({ id: r.id, type: r.type, pid: r.pid, name: r.name || '', kind: r.kind, status: r.status, note: r.decision_note || '', decidedAt: r.decided_at, at: r.created_at })),
    reporter: { trusted, blocked: !!blocked }
  })
}

// admin

async function adminReports(url, env) {
  const status = url.searchParams.get('status') || 'pending'
  const where = ['pending', 'approved', 'rejected'].includes(status) ? 'WHERE r.status = ?' : ''
  const stmt = env.DB.prepare(
    `SELECT r.*, m.pid AS current_pid, m.note AS current_note,
       (SELECT COUNT(*) FROM reports x WHERE x.pid = r.pid AND x.type = 'mark' AND x.status = 'pending') AS open_reports,
       (SELECT COUNT(*) FROM reports x WHERE x.pid = r.pid AND x.type = 'mark' AND x.status = 'pending' AND x.trusted = 1) AS open_trusted,
       (SELECT COUNT(*) FROM trusted t WHERE t.install IS NOT NULL AND t.install = r.install) AS reporter_trusted,
       (SELECT COUNT(*) FROM reports x WHERE x.pid = r.pid AND x.type = 'mark') AS mark_reports,
       (SELECT COUNT(DISTINCT x.install) FROM reports x WHERE x.pid = r.pid AND x.type = 'mark') AS reporters,
       (SELECT GROUP_CONCAT(COALESCE(l.name, l.pid) || char(2) || COALESCE(l.role, ''), char(1)) FROM account_links l WHERE l.install = r.install AND l.pid IS NOT COALESCE(r.reporter_pid, '')) AS other_accounts
     FROM reports r LEFT JOIN marks m ON m.pid = r.pid ${where}
     ORDER BY r.created_at ${status === 'pending' ? 'ASC' : 'DESC'} LIMIT 300`
  )
  const { results } = await (where ? stmt.bind(status) : stmt).all()
  return json({
    reports: results.map((r) => ({
      id: r.id,
      type: r.type,
      pid: r.pid,
      name: r.name || '',
      kind: r.kind,
      reason: r.reason,
      evidence: r.evidence,
      discord: !!r.discord,
      fid: r.fid,
      install: r.install ? r.install.slice(0, 8) : '',
      reporter: r.reporter_pid || r.reporter_name ? { pid: r.reporter_pid || '', name: r.reporter_name || '' } : null,
      appVersion: r.app_version,
      status: r.status,
      note: r.decision_note || '',
      decidedAt: r.decided_at,
      at: r.created_at,
      // suspected = shown to everyone (a verified reporter's report is open); reported = open but hidden
      current: r.current_pid ? 'cheater' : r.open_trusted > 0 ? 'suspected' : r.open_reports > 0 ? 'reported' : null,
      replay: r.replay || r.fid || null,
      when: r.at_time || '',
      trusted: !!r.trusted,
      reporterTrusted: r.reporter_trusted > 0,
      currentNote: r.current_note || '',
      openReports: r.open_reports,
      markReports: r.mark_reports,
      reporters: r.reporters,
      // Other accounts the reporter uses on the same install (main / smurf), as their app reported them
      otherAccounts: r.other_accounts ? String(r.other_accounts).split(String.fromCharCode(1)).map((x) => { const [name, role] = x.split(String.fromCharCode(2)); return { name, role: role || null } }) : []
    }))
  })
}

async function decide(id, action, req, env, who) {
  const b = await readBody(req)
  const r = await env.DB.prepare('SELECT * FROM reports WHERE id = ?').bind(id).first()
  if (!r) return fail(404, 'No such report.')
  if (r.status !== 'pending') return fail(409, `Report #${id} was already ${r.status}.`)
  const note = clip(b.note, LIMITS.note)
  const t = now()
  if (action === 'reject') {
    // all: every open report of this type on the player (clears a Suspected allegation in one go)
    const q = b.all
      ? env.DB.prepare("UPDATE reports SET status = 'rejected', decision_note = ?, decided_at = ? WHERE pid = ? AND type = ? AND status = 'pending'").bind(note || null, t, r.pid, r.type)
      : env.DB.prepare("UPDATE reports SET status = 'rejected', decision_note = ?, decided_at = ? WHERE id = ?").bind(note || null, t, id)
    await q.run()
    await bumpVersion(env)
    await audit(env, who, b.all ? 'reject-all' : 'reject', r.pid, { report: id, type: r.type, note, name: r.name })
    return json({ ok: true })
  }
  if (r.type === 'mark') {
    const kind = 'cheater'
    const prev = await env.DB.prepare('SELECT at FROM marks WHERE pid = ?').bind(r.pid).first()
    await env.DB.batch([
      env.DB.prepare('INSERT OR REPLACE INTO marks (pid, name, kind, note, at, updated_at, report_id, approved_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').bind(r.pid, r.name || '', kind, note, prev?.at ?? t, t, id, who.name),
      env.DB.prepare("UPDATE reports SET status = 'approved', decision_note = ?, decided_at = ? WHERE id = ?").bind(note || null, t, id),
      // Other pending mark reports on the same player are settled by this decision
      env.DB.prepare("UPDATE reports SET status = 'approved', decision_note = ?, decided_at = ? WHERE pid = ? AND type = 'mark' AND status = 'pending' AND id <> ?").bind(note || null, t, r.pid, id)
    ])
    await bumpVersion(env)
    await audit(env, who, 'approve-mark', r.pid, { report: id, note, name: r.name })
  } else {
    await env.DB.batch([
      env.DB.prepare('DELETE FROM marks WHERE pid = ?').bind(r.pid),
      env.DB.prepare("UPDATE reports SET status = 'approved', decision_note = ?, decided_at = ? WHERE id = ?").bind(note || null, t, id),
      env.DB.prepare("UPDATE reports SET status = 'approved', decision_note = ?, decided_at = ? WHERE pid = ? AND type = 'unmark' AND status = 'pending' AND id <> ?").bind(note || null, t, r.pid, id),
      // Cleared: open cheating reports on them are closed too, so they stop showing as Suspected
      env.DB.prepare("UPDATE reports SET status = 'rejected', decision_note = ?, decided_at = ? WHERE pid = ? AND type = 'mark' AND status = 'pending'").bind('Cleared after an unmark request', t, r.pid)
    ])
    await bumpVersion(env)
    await audit(env, who, 'approve-unmark', r.pid, { report: id, note, name: r.name })
  }
  return json({ ok: true })
}

/** Block whoever sent report :id (their install, signed-in account and IP hash) */
async function blockReporter(id, req, env, who) {
  const b = await readBody(req)
  const r = await env.DB.prepare('SELECT * FROM reports WHERE id = ?').bind(id).first()
  if (!r) return fail(404, 'No such report.')
  const t = now()
  await env.DB.prepare('INSERT INTO blocks (install, reporter_pid, reporter_name, ip_hash, reason, report_id, at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .bind(r.install, r.reporter_pid, r.reporter_name, r.ip_hash, clip(b.reason, LIMITS.note) || null, id, t)
    .run()
  let rejected = 0
  if (b.rejectOpen !== false) {
    // Their open reports are dropped too (clears any Suspected they caused)
    const res = await env.DB.prepare(
      "UPDATE reports SET status = 'rejected', decision_note = 'Reporter blocked', decided_at = ? WHERE status = 'pending' AND (install = ? OR ip_hash = ? OR (reporter_pid IS NOT NULL AND reporter_pid = ?))"
    )
      .bind(t, r.install, r.ip_hash, r.reporter_pid ?? '')
      .run()
    rejected = res.meta?.changes || 0
    await bumpVersion(env)
  }
  await audit(env, who, 'block', r.reporter_pid, { report: id, name: r.reporter_name, note: clip(b.reason, LIMITS.note), rejected })
  return json({ ok: true, rejected })
}

/** Verify the BA Scout install (PC) that sent report :id: its open and future cheating reports show as Suspected right away */
async function trustReporter(id, req, env, who) {
  const b = await readBody(req)
  const r = await env.DB.prepare('SELECT * FROM reports WHERE id = ?').bind(id).first()
  if (!r) return fail(404, 'No such report.')
  if (await isTrusted(env, r.install)) return json({ ok: true, already: true })
  await env.DB.prepare('INSERT INTO trusted (reporter_pid, reporter_name, install, note, report_id, at) VALUES (?, ?, ?, ?, ?, ?)')
    .bind(r.reporter_pid, r.reporter_name, r.install, clip(b.note, LIMITS.note) || null, id, now())
    .run()
  const res = await env.DB.prepare(
    "UPDATE reports SET trusted = 1 WHERE status = 'pending' AND type = 'mark' AND install = ?"
  )
    .bind(r.install)
    .run()
  await bumpVersion(env)
  await audit(env, who, 'trust', r.reporter_pid, { report: id, name: r.reporter_name, open: res.meta?.changes || 0 })
  return json({ ok: true, open: res.meta?.changes || 0 })
}

async function adminTrusted(env) {
  const { results } = await env.DB.prepare(
    `SELECT t.*,
       (SELECT COUNT(*) FROM reports x WHERE x.type = 'mark' AND ((t.reporter_pid IS NOT NULL AND x.reporter_pid = t.reporter_pid) OR x.install = t.install)) AS reports,
       (SELECT COUNT(*) FROM reports x WHERE x.type = 'mark' AND x.status = 'approved' AND ((t.reporter_pid IS NOT NULL AND x.reporter_pid = t.reporter_pid) OR x.install = t.install)) AS approved,
       (SELECT COUNT(*) FROM reports x WHERE x.type = 'mark' AND x.status = 'rejected' AND ((t.reporter_pid IS NOT NULL AND x.reporter_pid = t.reporter_pid) OR x.install = t.install)) AS rejected
     FROM trusted t ORDER BY t.at DESC`
  ).all()
  return json({
    trusted: results.map((r) => ({ id: r.id, reporter: { pid: r.reporter_pid || '', name: r.reporter_name || '' }, install: (r.install || '').slice(0, 8), note: r.note || '', at: r.at, reports: r.reports, approved: r.approved, rejected: r.rejected }))
  })
}

async function untrust(id, env, who) {
  const t = await env.DB.prepare('SELECT * FROM trusted WHERE id = ?').bind(id).first()
  if (!t) return fail(404, 'No such verified reporter.')
  await env.DB.prepare('DELETE FROM trusted WHERE id = ?').bind(id).run()
  // That install's open reports stop counting toward Suspected (unless the install is still verified by another entry)
  if (t.install && !(await isTrusted(env, t.install))) {
    await env.DB.prepare("UPDATE reports SET trusted = 0 WHERE status = 'pending' AND install = ?")
      .bind(t.install)
      .run()
  }
  await bumpVersion(env)
  await audit(env, who, 'untrust', t.reporter_pid, { name: t.reporter_name })
  return json({ ok: true })
}

async function adminBlocks(env) {
  const { results } = await env.DB.prepare(
    `SELECT b.*, (SELECT COUNT(*) FROM reports x WHERE x.install = b.install OR x.ip_hash = b.ip_hash OR (b.reporter_pid IS NOT NULL AND x.reporter_pid = b.reporter_pid)) AS reports
     FROM blocks b ORDER BY b.at DESC`
  ).all()
  return json({
    blocks: results.map((r) => ({ id: r.id, install: (r.install || '').slice(0, 8), reporter: { pid: r.reporter_pid || '', name: r.reporter_name || '' }, reason: r.reason || '', reportId: r.report_id, reports: r.reports, at: r.at }))
  })
}

async function unblock(id, env, who) {
  const r = await env.DB.prepare('SELECT * FROM blocks WHERE id = ?').bind(id).first()
  if (!r) return fail(404, 'No such block.')
  await env.DB.prepare('DELETE FROM blocks WHERE id = ?').bind(id).run()
  await audit(env, who, 'unblock', r.reporter_pid, { name: r.reporter_name, report: r.report_id })
  return json({ ok: true })
}

async function adminMarks(env) {
  const { results } = await env.DB.prepare('SELECT * FROM marks ORDER BY updated_at DESC').all()
  return json({ marks: results.map((r) => ({ pid: r.pid, name: r.name || '', note: r.note || '', at: r.at, updatedAt: r.updated_at, reportId: r.report_id })), minReporters: minReporters(env) })
}

async function putMark(pid, req, env, who) {
  if (!isPid(pid)) return fail(400, 'That player id is not valid.')
  const b = await readBody(req)
  const t = now()
  const prev = await env.DB.prepare('SELECT at, report_id, approved_by FROM marks WHERE pid = ?').bind(pid).first()
  const note = clip(b.note, LIMITS.note)
  // Editing a listed cheater keeps where it came from; a new one by hand has no report
  await env.DB.prepare('INSERT OR REPLACE INTO marks (pid, name, kind, note, at, updated_at, report_id, approved_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .bind(pid, clip(b.name, LIMITS.name), 'cheater', note, prev?.at ?? t, t, prev?.report_id ?? null, prev?.approved_by || who.name)
    .run()
  // Open cheating reports on them are settled by this
  await env.DB.prepare("UPDATE reports SET status = 'approved', decision_note = ?, decided_at = ? WHERE pid = ? AND type = 'mark' AND status = 'pending'").bind(note || null, t, pid).run()
  await bumpVersion(env)
  await audit(env, who, prev ? 'edit-mark' : 'add-mark', pid, { note, name: clip(b.name, LIMITS.name) })
  return json({ ok: true })
}

async function deleteMark(pid, env, who) {
  if (!isPid(pid)) return fail(400, 'That player id is not valid.')
  const r = await env.DB.prepare('DELETE FROM marks WHERE pid = ?').bind(pid).run()
  if (!r.meta?.changes) return fail(404, "That player isn't on the global list.")
  await bumpVersion(env)
  await audit(env, who, 'remove-mark', pid, null)
  return json({ ok: true })
}

/** Downloads per release from GitHub (cached 10 minutes). zip = real downloads, checks = update.json fetches */
async function releaseDownloads(env) {
  const repo = env.RELEASES_REPO || 'TNT331/ba-scout-releases'
  try {
    // GitHub limits anonymous calls per IP and Cloudflare's IPs are shared: a GITHUB_TOKEN secret (any read-only token) avoids that
    const r = await fetch(`https://api.github.com/repos/${repo}/releases?per_page=100`, {
      headers: { 'user-agent': 'ba-scout-server', accept: 'application/vnd.github+json', ...(env.GITHUB_TOKEN ? { authorization: 'Bearer ' + env.GITHUB_TOKEN } : {}) },
      cf: { cacheTtl: 600, cacheEverything: true }
    })
    if (!r.ok) throw new Error('GitHub answered ' + r.status)
    const rels = await r.json()
    const list = rels
      .filter((x) => !x.draft)
      .map((x) => ({
        tag: x.tag_name,
        published: Date.parse(x.published_at) || null,
        zip: (x.assets || []).filter((a) => /\.zip$/i.test(a.name)).reduce((s, a) => s + (a.download_count || 0), 0),
        checks: (x.assets || []).filter((a) => a.name === 'update.json').reduce((s, a) => s + (a.download_count || 0), 0)
      }))
    // Keep the last good answer for when GitHub says no
    await env.DB.prepare("INSERT INTO meta (k, v) VALUES ('downloads', ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v")
      .bind(JSON.stringify({ at: Date.now(), list }))
      .run()
      .catch(() => {})
    return { list, at: Date.now(), stale: false }
  } catch (e) {
    const row = await env.DB.prepare("SELECT v FROM meta WHERE k = 'downloads'").first().catch(() => null)
    if (row?.v) {
      const saved = JSON.parse(row.v)
      return { list: saved.list, at: saved.at, stale: true }
    }
    throw e
  }
}

/** Public badge for the releases page (shields.io endpoint format): zip downloads of every release, update checks left out */
async function downloadsBadge(env) {
  let message = '?'
  try {
    const n = (await releaseDownloads(env)).list.reduce((s, d) => s + d.zip, 0)
    message = n >= 10000 ? (n / 1000).toFixed(n >= 100000 ? 0 : 1) + 'k' : String(n)
  } catch {
    /* GitHub unreachable: show ? */
  }
  return new Response(JSON.stringify({ schemaVersion: 1, label: 'downloads', message, color: '4f9cf0', cacheSeconds: 600 }), {
    headers: { 'content-type': 'application/json', 'cache-control': 'public, max-age=600', 'access-control-allow-origin': '*' }
  })
}

/** Usage for the owner: active installs (from the list checks) and release downloads (from GitHub) */
async function adminUsage(env) {
  const now = Date.now()
  const DAY = 86400000
  const out = { installs: null, versions: [], downloads: [], downloadsError: null }
  try {
    const count = (sql, ...a) => env.DB.prepare(sql).bind(...a).first().then((r) => r?.n ?? 0)
    const [day, week, month, total, newWeek, versions] = await Promise.all([
      count('SELECT COUNT(*) AS n FROM installs WHERE last_seen > ?', now - DAY),
      count('SELECT COUNT(*) AS n FROM installs WHERE last_seen > ?', now - 7 * DAY),
      count('SELECT COUNT(*) AS n FROM installs WHERE last_seen > ?', now - 30 * DAY),
      count('SELECT COUNT(*) AS n FROM installs'),
      count('SELECT COUNT(*) AS n FROM installs WHERE first_seen > ?', now - 7 * DAY),
      env.DB.prepare('SELECT version, COUNT(*) AS n FROM installs WHERE last_seen > ? GROUP BY version ORDER BY n DESC').bind(now - 7 * DAY).all()
    ])
    out.installs = { day, week, month, total, newWeek }
    out.versions = versions.results.map((r) => ({ version: r.version || '?', n: r.n }))
  } catch {
    out.installs = null
  }
  try {
    const d = await releaseDownloads(env)
    out.downloads = d.list
    if (d.stale) out.downloadsError = 'GitHub is not answering right now; these numbers are from ' + new Date(d.at).toISOString().slice(0, 16).replace('T', ' ') + ' UTC'
  } catch (e) {
    out.downloadsError = String(e.message || e)
  }
  return json(out)
}

async function adminAudit(env) {
  const { results } = await env.DB.prepare('SELECT * FROM audit ORDER BY id DESC LIMIT 200').all()
  return json({ audit: results.map((r) => ({ id: r.id, at: r.at, action: r.action, pid: r.pid, detail: r.detail ? JSON.parse(r.detail) : null })) })
}

// public linked-account groups (owner only)

/** Public groups the owner hasn't decided on yet (oldest first), and the approved ones shown now (newest first) */
async function adminLinks(env) {
  const [links, decided] = await Promise.all([
    env.DB.prepare('SELECT install, pid, name, role, updated_at FROM account_links WHERE public = 1 ORDER BY install, role, pid').all(),
    env.DB.prepare('SELECT install, group_hash, status, decided_by, decided_at FROM account_link_approvals').all()
  ])
  const done = new Map(decided.results.map((r) => [r.install + '|' + r.group_hash, r]))
  const groups = (await publicGroups(links.results)).map((g) => ({
    install: g.install,
    hash: g.hash,
    since: Math.max(...g.accounts.map((a) => a.at || 0)),
    accounts: g.accounts.map(({ pid, name, role }) => ({ pid, name, role })),
    decision: done.get(g.install + '|' + g.hash) || null
  }))
  const pending = groups.filter((g) => !g.decision).map(({ decision, ...g }) => g).sort((a, b) => a.since - b.since)
  const approved = groups
    .filter((g) => g.decision?.status === 'approved')
    .map(({ decision, ...g }) => ({ ...g, approvedBy: decision.decided_by || null, approvedAt: decision.decided_at }))
    .sort((a, b) => b.approvedAt - a.approvedAt)
  return json({ pending, approved })
}

/** Take back an approval: the group is hidden again (stays 'rejected' until the player changes it) */
async function revokeLinks(req, env, who) {
  const b = await readBody(req)
  const install = clip(b.install, 64)
  const hash = clip(b.hash, 64)
  const r = await env.DB.prepare("SELECT pids FROM account_link_approvals WHERE install = ? AND group_hash = ? AND status = 'approved'").bind(install, hash).first()
  if (!r) return fail(404, "That group isn't approved (any more). Refresh.")
  await env.DB.prepare("UPDATE account_link_approvals SET status = 'rejected', decided_by = ?, decided_at = ? WHERE install = ? AND group_hash = ?").bind(who.name, now(), install, hash).run()
  await bumpVersion(env)
  const rows = (await env.DB.prepare('SELECT install, pid, name, role, updated_at FROM account_links WHERE install = ? AND public = 1').bind(install).all()).results
  const [g] = await publicGroups(rows)
  const names = g && g.hash === hash ? g.accounts.map((a) => (a.name || a.pid) + (a.role ? ' (' + a.role + ')' : '')).join(', ') : r.pids
  await audit(env, who, 'revoke-links', null, { name: names, install: install.slice(0, 8) })
  return json({ ok: true, status: 'rejected' })
}

/** Approve or reject one install's public group, exactly as the owner saw it (install + hash) */
async function decideLinks(action, req, env, who) {
  const b = await readBody(req)
  const install = clip(b.install, 64)
  const hash = clip(b.hash, 64)
  const rows = (await env.DB.prepare('SELECT install, pid, name, role, updated_at FROM account_links WHERE install = ? AND public = 1').bind(install).all()).results
  const [g] = await publicGroups(rows)
  if (!g || g.hash !== hash) return fail(409, 'The player changed or hid these accounts since you loaded the page. Refresh.')
  const status = action === 'approve' ? 'approved' : 'rejected'
  const pids = g.accounts.map((a) => a.pid).join(',')
  await env.DB.batch([
    // One approved group per install: an older approved group can't come back without a new OK
    ...(status === 'approved' ? [env.DB.prepare("DELETE FROM account_link_approvals WHERE install = ? AND status = 'approved'").bind(install)] : []),
    env.DB.prepare('INSERT OR REPLACE INTO account_link_approvals (install, group_hash, status, pids, decided_by, decided_at) VALUES (?, ?, ?, ?, ?, ?)').bind(install, hash, status, pids, who.name, now())
  ])
  if (status === 'approved') await bumpVersion(env)
  const names = g.accounts.map((a) => (a.name || a.pid) + (a.role ? ' (' + a.role + ')' : '')).join(', ')
  await audit(env, who, status === 'approved' ? 'approve-links' : 'reject-links', null, { name: names, install: install.slice(0, 8) })
  return json({ ok: true, status })
}

// panel members (owner only)

async function adminMembers(env) {
  const { results } = await env.DB.prepare('SELECT id, name, role, created_at, last_used FROM admins WHERE revoked_at IS NULL ORDER BY created_at').all()
  return json({ members: results.map((r) => ({ id: r.id, name: r.name, role: r.role, createdAt: r.created_at, lastUsed: r.last_used })) })
}

/** Add a moderator or admin: returns their personal key once (only its hash is kept) */
async function addMember(req, env, who) {
  const b = await readBody(req)
  const name = clip(b.name, 64)
  if (!name) return fail(400, 'Give them a name (shown as "Approved by").')
  const dup = await env.DB.prepare('SELECT id FROM admins WHERE revoked_at IS NULL AND lower(name) = lower(?)').bind(name).first()
  if (dup || name.toLowerCase() === adminName(env).toLowerCase()) return fail(400, 'Someone on the panel already has that name.')
  const bytes = crypto.getRandomValues(new Uint8Array(24))
  const key = MEMBER_PREFIX + btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
  const role = b.role === 'admin' ? 'admin' : 'mod'
  const r = await env.DB.prepare('INSERT INTO admins (name, role, key_hash, created_at) VALUES (?, ?, ?, ?) RETURNING id').bind(name, role, await memberHash(key), now()).first()
  await audit(env, who, 'add-member', null, { name, member: r.id, role })
  return json({ id: r.id, name, role, key }, 201)
}

/** Moderator (reviews reports) or admin (also edits the cheater list) */
async function setMemberRole(id, req, env, who) {
  const b = await readBody(req)
  const role = b.role === 'admin' ? 'admin' : b.role === 'mod' ? 'mod' : null
  if (!role) return fail(400, 'Role must be admin or mod.')
  const r = await env.DB.prepare('SELECT name, role FROM admins WHERE id = ? AND revoked_at IS NULL').bind(id).first()
  if (!r) return fail(404, 'No such member.')
  if (r.role === 'owner') return fail(400, "The owner's role can't change.")
  await env.DB.prepare('UPDATE admins SET role = ? WHERE id = ?').bind(role, id).run()
  await audit(env, who, 'member-role', null, { name: r.name, member: id, role })
  return json({ ok: true, role })
}

async function removeMember(id, env, who) {
  const r = await env.DB.prepare('SELECT name FROM admins WHERE id = ? AND revoked_at IS NULL').bind(id).first()
  if (!r) return fail(404, 'No such member.')
  await env.DB.prepare('UPDATE admins SET revoked_at = ? WHERE id = ?').bind(now(), id).run()
  await audit(env, who, 'remove-member', null, { name: r.name, member: id })
  return json({ ok: true })
}

// router

const ADMIN_HEADERS = {
  'content-type': 'text/html; charset=utf-8',
  'cache-control': 'no-store',
  // Everything the page shows comes from reports (untrusted): no inline handlers, no outside scripts
  'content-security-policy': "default-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; img-src 'self' data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  'referrer-policy': 'no-referrer',
  'x-content-type-options': 'nosniff'
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url)
    const p = url.pathname.replace(/\/+$/, '') || '/'
    const m = req.method
    try {
      if (m === 'GET' && (p === '/admin' || p === '/')) return new Response(adminHtml, { headers: ADMIN_HEADERS })
      if (m === 'GET' && p === '/favicon.ico') return new Response(null, { status: 204 })
      if (m === 'GET' && p === '/v1/global') return await getGlobal(req, env)
      if (m === 'GET' && p === '/v1/badge/downloads') return await downloadsBadge(env)
      if (m === 'POST' && p === '/v1/reports') return await postReport(req, env)
      if (m === 'GET' && p === '/v1/reports/mine') return await myReports(req, url, env)
      if (m === 'POST' && p === '/v1/accounts') return await postAccounts(req, env)

      if (p.startsWith('/v1/admin/')) {
        const who = await adminOf(req, env)
        if (!who) {
          await new Promise((r) => setTimeout(r, 400)) // slow down key guessing
          return fail(401, env.ADMIN_KEY && env.ADMIN_KEY.length >= 24 ? 'Wrong key.' : 'ADMIN_KEY is not set on the server (needs 24+ characters).')
        }
        let mm
        // Moderators: read reports, approve, reject
        if (m === 'GET' && p === '/v1/admin/ping') return json({ ok: true })
        if (m === 'GET' && p === '/v1/admin/me') return json({ name: who.name, role: who.role })
        if (m === 'GET' && p === '/v1/admin/reports') return await adminReports(url, env)
        if (m === 'POST' && (mm = /^\/v1\/admin\/reports\/(\d+)\/(approve|reject)$/.exec(p))) return await decide(Number(mm[1]), mm[2], req, env, who)
        // Admins (and the owner): edit the cheater list
        if (who.role === 'admin' || who.role === 'owner') {
          if (m === 'GET' && p === '/v1/admin/marks') return await adminMarks(env)
          if (m === 'PUT' && (mm = /^\/v1\/admin\/marks\/(\d+)$/.exec(p))) return await putMark(mm[1], req, env, who)
          if (m === 'DELETE' && (mm = /^\/v1\/admin\/marks\/(\d+)$/.exec(p))) return await deleteMark(mm[1], env, who)
        }
        // Everything else: owner only
        if (who.role !== 'owner') return fail(403, 'Only the owner can do that.')
        if (m === 'POST' && (mm = /^\/v1\/admin\/reports\/(\d+)\/block$/.exec(p))) return await blockReporter(Number(mm[1]), req, env, who)
        if (m === 'GET' && p === '/v1/admin/blocks') return await adminBlocks(env)
        if (m === 'POST' && (mm = /^\/v1\/admin\/reports\/(\d+)\/trust$/.exec(p))) return await trustReporter(Number(mm[1]), req, env, who)
        if (m === 'GET' && p === '/v1/admin/trusted') return await adminTrusted(env)
        if (m === 'DELETE' && (mm = /^\/v1\/admin\/trusted\/(\d+)$/.exec(p))) return await untrust(Number(mm[1]), env, who)
        if (m === 'DELETE' && (mm = /^\/v1\/admin\/blocks\/(\d+)$/.exec(p))) return await unblock(Number(mm[1]), env, who)
        if (m === 'GET' && p === '/v1/admin/marks') return await adminMarks(env)
        if (m === 'PUT' && (mm = /^\/v1\/admin\/marks\/(\d+)$/.exec(p))) return await putMark(mm[1], req, env, who)
        if (m === 'DELETE' && (mm = /^\/v1\/admin\/marks\/(\d+)$/.exec(p))) return await deleteMark(mm[1], env, who)
        if (m === 'GET' && p === '/v1/admin/audit') return await adminAudit(env)
        if (m === 'GET' && p === '/v1/admin/usage') return await adminUsage(env)
        if (m === 'GET' && p === '/v1/admin/members') return await adminMembers(env)
        if (m === 'GET' && p === '/v1/admin/links') return await adminLinks(env)
        if (m === 'POST' && (mm = /^\/v1\/admin\/links\/(approve|reject)$/.exec(p))) return await decideLinks(mm[1], req, env, who)
        if (m === 'POST' && p === '/v1/admin/links/revoke') return await revokeLinks(req, env, who)
        if (m === 'POST' && p === '/v1/admin/members') return await addMember(req, env, who)
        if (m === 'DELETE' && (mm = /^\/v1\/admin\/members\/(\d+)$/.exec(p))) return await removeMember(Number(mm[1]), env, who)
        if (m === 'PUT' && (mm = /^\/v1\/admin\/members\/(\d+)\/role$/.exec(p))) return await setMemberRole(Number(mm[1]), req, env, who)
      }
      return fail(404, 'Not found')
    } catch (e) {
      return fail(e.status || 500, e.status ? e.message : 'Server error')
    }
  }
}
