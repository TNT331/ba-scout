-- Only if you ran `npm run db:init` with BA Scout 3.19.0 (before verified reporters existed).
-- Run once:  npm run db:migrate   (then `npm run db:init` adds the new table)
ALTER TABLE reports ADD COLUMN replay TEXT;
ALTER TABLE reports ADD COLUMN at_time TEXT;
ALTER TABLE reports ADD COLUMN trusted INTEGER NOT NULL DEFAULT 0;
ALTER TABLE marks ADD COLUMN approved_by TEXT;
