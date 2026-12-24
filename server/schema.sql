-- BA Scout global cheater list (Cloudflare D1)
-- Apply with:  npx wrangler d1 execute ba-scout-global --remote --file=schema.sql

-- What players send in: "mark this account" or "unmark this account"
CREATE TABLE IF NOT EXISTS reports (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  type TEXT NOT NULL,                 -- 'mark' | 'unmark'
  pid TEXT NOT NULL,                  -- BATRACE account id of the reported player
  name TEXT,                          -- their name when reported
  kind TEXT,                          -- 'cheater' on mark reports
  reason TEXT NOT NULL,                -- short description of what happened
  replay TEXT,                        -- replay / match id
  at_time TEXT,                       -- when in the match, as the reporter wrote it (e.g. 12:40)
  trusted INTEGER NOT NULL DEFAULT 0, -- 1 = from a verified install: counts toward Suspected right away
  evidence TEXT,                      -- http(s) link, or NULL when sent on Discord
  discord INTEGER NOT NULL DEFAULT 0, -- 1 = evidence comes by Discord DM
  fid TEXT,                           -- match id, when reported from a match
  install TEXT NOT NULL,              -- random id of the reporter's BA Scout install
  reporter_pid TEXT,                  -- who reported, if BA Scout knew who was signed in (sent by the
  reporter_name TEXT,                 --   app, not verified: treat as a lead, not proof)
  ip_hash TEXT,                       -- salted hash, only for rate limits
  app_version TEXT,
  status TEXT NOT NULL DEFAULT 'pending', -- 'pending' | 'approved' | 'rejected'
  decision_note TEXT,                 -- shown to the reporter
  decided_at INTEGER,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_reports_status ON reports (status, created_at);
CREATE INDEX IF NOT EXISTS ix_reports_pid ON reports (pid);
CREATE INDEX IF NOT EXISTS ix_reports_install ON reports (install, created_at);
CREATE INDEX IF NOT EXISTS ix_reports_ip ON reports (ip_hash, created_at);

-- The global list everyone downloads
CREATE TABLE IF NOT EXISTS marks (
  pid TEXT PRIMARY KEY,
  name TEXT,
  kind TEXT NOT NULL DEFAULT 'cheater', -- always 'cheater' (Suspected comes from open reports)
  note TEXT,                          -- public note, written by the admin
  at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  report_id INTEGER,
  approved_by TEXT                    -- admin name (ADMIN_NAME) who approved or added it
);

-- Every admin action, newest first in the panel
CREATE TABLE IF NOT EXISTS audit (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at INTEGER NOT NULL,
  action TEXT NOT NULL,
  pid TEXT,
  detail TEXT
);

-- list_version goes up on every change to the global list (clients use it as an ETag)
CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT);
INSERT OR IGNORE INTO meta (k, v) VALUES ('list_version', '1');

-- Reporters you blocked. A report is refused if its install, signed-in account or IP hash matches.
CREATE TABLE IF NOT EXISTS blocks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  install TEXT,
  reporter_pid TEXT,
  reporter_name TEXT,
  ip_hash TEXT,
  reason TEXT,
  report_id INTEGER,
  at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_blocks_install ON blocks (install);
CREATE INDEX IF NOT EXISTS ix_blocks_pid ON blocks (reporter_pid);
CREATE INDEX IF NOT EXISTS ix_blocks_ip ON blocks (ip_hash);

-- Verified reporters: open cheating reports from their install show the account as Suspected to
-- everyone right away. Trust goes by install (PC) only; reporter_pid / reporter_name are kept for
-- the admin's information and never grant trust. Reports from anyone else stay hidden until reviewed.
CREATE TABLE IF NOT EXISTS trusted (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  reporter_pid TEXT,
  reporter_name TEXT,
  install TEXT,
  note TEXT,
  report_id INTEGER,
  at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_trusted_pid ON trusted (reporter_pid);
CREATE INDEX IF NOT EXISTS ix_trusted_install ON trusted (install);

-- Accounts used on one BA Scout install (main / smurf), sent by the app. Public = the player chose to
-- show the link to other BA Scout users (shown only after the owner approves it, see below);
-- otherwise only the admin sees it.
CREATE TABLE IF NOT EXISTS account_links (
  install TEXT NOT NULL,
  pid TEXT NOT NULL,
  name TEXT,
  role TEXT,
  public INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (install, pid)
);
CREATE INDEX IF NOT EXISTS ix_links_pid ON account_links (pid);

-- The owner's decisions on public linked-account groups. A public group (2+ accounts) shows in the
-- global list only when its install + group_hash is 'approved'. group_hash covers the account ids and
-- roles, so any change to them is a new group that waits for the owner again (names may change).
-- No row = waiting for review. Safe to run again (new table instead of ALTER on account_links).
CREATE TABLE IF NOT EXISTS account_link_approvals (
  install TEXT NOT NULL,
  group_hash TEXT NOT NULL,
  status TEXT NOT NULL,               -- 'approved' | 'rejected' (a revoked approval becomes 'rejected')
  pids TEXT,                          -- the account ids at decision time, for the audit log
  decided_by TEXT,
  decided_at INTEGER NOT NULL,
  PRIMARY KEY (install, group_hash)
);

-- Calls to /v1/accounts in the last hour, per install and per IP hash (rate limits; older rows are deleted)
CREATE TABLE IF NOT EXISTS account_calls (
  install TEXT NOT NULL,
  ip_hash TEXT NOT NULL,
  at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_account_calls ON account_calls (install, at);
CREATE INDEX IF NOT EXISTS ix_account_calls_ip ON account_calls (ip_hash, at);
CREATE INDEX IF NOT EXISTS ix_account_calls_at ON account_calls (at);

-- People the owner added to the admin panel. Each signs in with a personal key (only its hash is
-- stored). Moderators can approve and reject reports; everything else is the owner's (ADMIN_KEY).
CREATE TABLE IF NOT EXISTS admins (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'mod', -- 'mod' reviews reports; 'admin' also edits the cheater list
  key_hash TEXT NOT NULL UNIQUE,
  created_at INTEGER NOT NULL,
  last_used INTEGER,
  revoked_at INTEGER
);

-- Trust is per PC (install): pending reports that were public only through a verified player ID sent
-- from another PC go back to hidden until reviewed. Safe to run on every update.
UPDATE reports SET trusted = 0
WHERE status = 'pending' AND trusted = 1
  AND (install IS NULL OR install NOT IN (SELECT install FROM trusted WHERE install IS NOT NULL));

-- BA Scout installs that checked the global list (every 15 min while open), for the owner's usage counts.
-- Only the random install id, the app version and when it was first and last seen: no IP, no account.
CREATE TABLE IF NOT EXISTS installs (
  install TEXT PRIMARY KEY,
  version TEXT,
  first_seen INTEGER NOT NULL,
  last_seen INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_installs_seen ON installs (last_seen);
