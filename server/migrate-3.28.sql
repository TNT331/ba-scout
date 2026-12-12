-- BA Scout 3.28 server update. Run once:  npm run db:update   (then npm run deploy)
-- 3.28: accounts used on one install (main / smurf)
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

-- 3.28: panel members (moderators with personal keys)
CREATE TABLE IF NOT EXISTS admins (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'mod',
  key_hash TEXT NOT NULL UNIQUE,
  created_at INTEGER NOT NULL,
  last_used INTEGER,
  revoked_at INTEGER
);
