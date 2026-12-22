-- Course content written by AI adds new kinds of records, so the fixed list of kinds goes.
CREATE TABLE records_new (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (length(kind) BETWEEN 1 AND 20),
  id TEXT NOT NULL CHECK (length(id) BETWEEN 1 AND 400),
  data TEXT NOT NULL,
  rev INTEGER NOT NULL,
  base INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, kind, id)
) WITHOUT ROWID;
INSERT INTO records_new SELECT user_id, kind, id, data, rev, base FROM records;
DROP TABLE records;
ALTER TABLE records_new RENAME TO records;
CREATE INDEX records_rev ON records(user_id, rev);

CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE ai_log (
  id INTEGER PRIMARY KEY, at INTEGER NOT NULL, user_id TEXT NOT NULL, mode TEXT NOT NULL, model TEXT NOT NULL,
  ok INTEGER NOT NULL, note TEXT NOT NULL DEFAULT '', tokens_in INTEGER NOT NULL DEFAULT 0, tokens_out INTEGER NOT NULL DEFAULT 0, ms INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX ai_log_at ON ai_log(at);
-- Models that ran into a limit rest until this time.
CREATE TABLE ai_rest (model TEXT PRIMARY KEY, until INTEGER NOT NULL, note TEXT NOT NULL);
ALTER TABLE ai_usage ADD COLUMN writes INTEGER NOT NULL DEFAULT 0;
-- NULL means: use the general limit.
ALTER TABLE users ADD COLUMN checks_limit INTEGER;
ALTER TABLE users ADD COLUMN writes_limit INTEGER;
ALTER TABLE users ADD COLUMN storage_mb INTEGER;
ALTER TABLE users ADD COLUMN blocked INTEGER NOT NULL DEFAULT 0;
